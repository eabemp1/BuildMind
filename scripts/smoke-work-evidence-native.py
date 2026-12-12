#!/usr/bin/env python3
"""Synthetic Evidence → Work checks on a fresh local PostgreSQL cluster.

Usage:
  PGBIN=/path/to/postgres/bin PGSHARE=/path/to/postgres/share \
    python3 scripts/smoke-work-evidence-native.py [--serial | --tcp]
Defaults to two real connections on a private Unix socket, no TCP.
--tcp uses ephemeral, SCRAM-authenticated loopback instead of a Unix socket.
--serial runs only the DDL/role/data checks in native standalone mode.
"""
import argparse
import json
import os
from pathlib import Path
import re
import secrets
import socket as network_socket
import subprocess
import tempfile
import time

MIG = Path(__file__).resolve().parents[1] / "supabase" / "migrations"
FILES = (
    "20261101010000_work_items.sql",
    "20261116000000_customer_experiments.sql",
    "20261117000000_experiment_loop.sql",
    "20261211120000_work_evidence_atomic.sql",
)
OWNER = "11111111-1111-4111-8111-111111111111"
OTHER = "99999999-9999-4999-8999-999999999999"
PROJECT = "22222222-2222-4222-8222-222222222222"
OTHER_PROJECT = "88888888-8888-4888-8888-888888888888"
EXP = "33333333-3333-4333-8333-333333333333"
EVIDENCE = "44444444-4444-4444-8444-444444444444"
ACTION = "Ask two shops to try a paper queue."
MEASURE = "Record how many agree."
REVIEW = dict(kind="conversation", status="founder_report", note="PRIVATE note", source="PRIVATE source", source_date="2026-12-10")
FN_TYPES = "uuid,uuid,uuid,uuid,uuid,boolean,text,text,text,jsonb"


def literal(value):
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "true" if value else "false"
    return "'" + value.replace("'", "''") + "'"


def wid(n):
    return f"76543210-1111-4111-8111-{n:012d}"


def claim(n, **changes):
    row = dict(owner=OWNER, project=PROJECT, exp=EXP, evidence=EVIDENCE, work=wid(n),
               approved=True, revision="a" * 64, action=ACTION, measure=MEASURE, reviewed=json.dumps(REVIEW))
    row.update(changes)
    return "public.save_work_from_evidence_atomic(" + ",".join(map(literal, row.values())) + ")"


def require(condition, label):
    return f"if ({condition}) is distinct from true then raise exception {literal(label)}; end if;"


def verify(conditions):
    return "do $$ begin " + " ".join(require(*c) for c in conditions) + " end $$;"


def fixture():
    schema = """
create role anon; create role authenticated; create role service_role bypassrls;
create schema auth; create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
create table public.projects(id uuid primary key, user_id uuid not null);
"""
    bootstrap = f"""
grant usage on schema auth to service_role;
grant select, update on projects, customer_experiments, experiment_evidence to service_role;
grant select, insert on work_items to service_role;
insert into auth.users values ('{OWNER}'), ('{OTHER}');
insert into projects values ('{PROJECT}', '{OWNER}'), ('{OTHER_PROJECT}', '{OWNER}');
insert into customer_experiments (id,user_id,project_id,goal) values ('{EXP}','{OWNER}','{PROJECT}','Test an offer');
{insert_source()}
"""
    return [schema, *(MIG.joinpath(f).read_text() for f in FILES), bootstrap]


def insert_source():
    values = [EVIDENCE, EXP, OWNER, REVIEW["kind"], REVIEW["status"], REVIEW["note"], REVIEW["source"], REVIEW["source_date"]]
    return "insert into experiment_evidence (id,experiment_id,user_id,kind,status,note,source,source_date) values (" + ",".join(map(literal, values)) + ");"


def serial_checks():
    fn = literal(f"public.save_work_from_evidence_atomic({FN_TYPES})")
    acl = verify([(f"not has_function_privilege('authenticated',{fn},'EXECUTE')", "authenticated execution denied"),
                  (f"not has_function_privilege('anon',{fn},'EXECUTE')", "anon execution denied"),
                  (f"has_function_privilege('service_role',{fn},'EXECUTE')", "service role execution granted")])
    pre = verify([(f"{claim(1, approved=False)} = 'invalid'", "explicit approval"),
                  (f"{claim(1, owner=OTHER)} = 'not_found'", "owner scoped"),
                  (f"{claim(1, project=OTHER_PROJECT)} = 'not_found'", "project scoped"),
                  (f"{claim(1, reviewed=None)} = 'changed'", "revision required")])
    synthetic = verify([(f"{claim(1)} = 'ineligible'", "synthetic evidence rejected"),
                        ("(select count(*)=0 from work_items)", "rejected attempts did not insert")])
    first = verify([(f"{claim(1)} = 'created'", "one persisted draft"),
                    (f"{claim(1, action=ACTION + ' later')} = 'conflict'", "different action rejected"),
                    (f"{claim(1)} = 'replayed'", "same scope replays"),
                    ("(select count(*)=1 from work_items where status='draft' and kind='evidence_test')", "one draft only"),
                    ("(select bool_and((inputs::text || payload::text) not like '%PRIVATE%') from work_items)", "raw notes/source not stored")])
    replay = verify([(f"{claim(1, reviewed=None)} = 'replayed'", "deleted source replay is read-only"),
                     (f"{claim(2, reviewed=None)} = 'not_found'", "deleted source denies new save"),
                     ("(select count(*)=1 from work_items)", "no duplicate after deletion")])
    return [acl, "set role service_role;", pre, "update experiment_evidence set synthetic=true;", synthetic,
            "update experiment_evidence set synthetic=false;", first, "reset role;", "delete from experiment_evidence;",
            "set role service_role;", replay, "reset role;", "select 'NATIVE SERIAL PASS (17 assertions)' as verification;"]


def run_checked(argv, **kwargs):
    result = subprocess.run([str(x) for x in argv], text=True, capture_output=True, timeout=25, **kwargs)
    if result.returncode or re.search(r"(?m)\b(?:ERROR|FATAL|PANIC):", result.stderr):
        raise RuntimeError(result.stderr.strip() or f"{argv[0]} exited {result.returncode}")
    return result.stdout


def serial(pg, db):
    # postgres -j terminates commands at semicolon followed by two newlines.
    script = "".join(re.sub(r"\n[ \t]*\n+", "\n", c.strip()) + "\n\n" for c in fixture() + serial_checks())
    output = run_checked([pg / "postgres", "--single", "-j", "-D", db, "postgres"], input=script)
    if "NATIVE SERIAL PASS (17 assertions)" not in output:
        raise RuntimeError("Native smoke did not reach its final assertion")
    print("Native PostgreSQL serial: 17 assertions passed")


def concurrent(pg, db, socket, tcp):
    if tcp:
        with network_socket.socket(network_socket.AF_INET, network_socket.SOCK_STREAM) as selection:
            selection.bind(("127.0.0.1", 0))
            port = str(selection.getsockname()[1])
        host = "127.0.0.1"
        options = f"-h {host} -k '' -p {port} -c max_connections=8"
    else:
        host, port = str(socket), "54389"
        options = f"-h '' -k {host} -p {port} -c unix_socket_permissions=0700 -c max_connections=8"
    control = [pg / "pg_ctl", "-D", db]
    # Connect only to the new private local server; no ambient PG* credentials or remote DB is used.
    psql = [str(pg / "psql"), "-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-h", host, "-p", port, "-d", "postgres"]
    workers = []
    try:
        log = db.parent / "server.log"
        try:
            run_checked(control + ["-l", log, "-o", options, "-w", "start"])
        except RuntimeError as error:
            if log.exists():
                raise RuntimeError(log.read_text()[-2500:]) from error
            raise
        run_checked(psql, input="\n".join(fixture()))
        def work(name, first_sql):
            w = subprocess.Popen(psql, text=True, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, bufsize=1)
            workers.append(w)
            w.stdin.write(f"set statement_timeout='10s'; set application_name='{name}';\n" + first_sql + "\n")
            w.stdin.flush()
            return w

        def finish(w, sql=""):
            out, error = w.communicate(sql, timeout=13)
            if w.returncode:
                raise RuntimeError(error)
            return out.strip().splitlines()

        def blocked(waiter, blocker):
            test = f"""select exists(select 1 from pg_stat_activity w join pg_stat_activity b
              on b.pid=any(pg_blocking_pids(w.pid)) where w.application_name='{waiter}' and b.application_name='{blocker}');"""
            deadline = time.monotonic() + 4
            while time.monotonic() < deadline:
                if run_checked(psql + ["-c", test]).strip() == "t":
                    return
                time.sleep(.03)
            raise AssertionError(f"No live lock dependency from {waiter} to {blocker}")

        cases = [
            ("save before delete", "set role service_role; begin; select " + claim(1) + ";",
             "delete from experiment_evidence;", ["created"], [], "select count(*)=1 and bool_and(id='" + wid(1) + "') from work_items;"),
            ("delete before save", "begin; delete from experiment_evidence;",
             "set role service_role; select " + claim(2) + ";", [], ["not_found"], f"select count(*)=0 from work_items where id='{wid(2)}';"),
            ("revision before save", "begin; update experiment_evidence set note='after approval';",
             "set role service_role; select " + claim(3) + ";", [], ["changed"], f"select count(*)=0 from work_items where id='{wid(3)}';"),
            ("same ID concurrent exact retry", "set role service_role; begin; select " + claim(4) + ";",
             "set role service_role; select " + claim(4) + ";", ["created"], ["replayed"], f"select count(*)=1 from work_items where id='{wid(4)}';"),
            ("same ID concurrent changed text", "set role service_role; begin; select " + claim(5) + ";",
             "set role service_role; select " + claim(5, action=ACTION + " Later.") + ";",
             ["created"], ["conflict"], f"select count(*)=1 and bool_and(inputs->>'action'={literal(ACTION)}) from work_items where id='{wid(5)}';"),
        ]
        for name, first, second, expected_a, expected_b, readback in cases:
            run_checked(psql, input="delete from experiment_evidence;" + insert_source())
            a = work("ew_blocker", first + " select 'ready';")
            if a.stdout.readline().strip() != (expected_a + ["ready"])[0]:
                raise AssertionError(f"{name}: blocker did not reach transaction")
            if expected_a and a.stdout.readline().strip() != "ready":
                raise AssertionError(f"{name}: blocker did not reach hold point")
            # End session B naturally after its one request; it remains connected while blocked.
            b = work("ew_waiter", second)
            blocked("ew_waiter", "ew_blocker")
            assert finish(a, "commit;\n") == [], name
            assert finish(b) == expected_b, name
            assert run_checked(psql + ["-c", readback]).strip() == "t", name
            print(f"Native contention pass: {name}")
    finally:
        for w in workers:
            if w.poll() is None:
                w.kill()
                w.wait(timeout=5)
        if (db / "postmaster.pid").exists():
            run_checked(control + ["-m", "immediate", "-w", "stop"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--serial", action="store_true")
    modes.add_argument("--tcp", action="store_true")
    opts = parser.parse_args()
    pg = Path(os.environ["PGBIN"]).resolve(strict=True)
    for name in tuple(os.environ):
        if name.startswith("PG") and name not in {"PGBIN", "PGSHARE"}:
            del os.environ[name]
    with tempfile.TemporaryDirectory(prefix="bm-ew-") as directory:
        base = Path(directory)
        db = base / "db"
        sock = base / "sock"
        sock.mkdir(mode=0o700)
        args = [pg / "initdb", "-D", db, "--locale=C", "-U", os.environ.get("USER", "agent")]
        pwfile = base / "password"
        if opts.tcp:
            password = secrets.token_urlsafe(32)
            fd = os.open(pwfile, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
            with os.fdopen(fd, "w") as stream:
                stream.write(password + "\n")
            args.extend(["--auth-local=scram-sha-256", "--auth-host=scram-sha-256", f"--pwfile={pwfile}"])
            os.environ["PGPASSWORD"] = password
        else:
            args.extend(["-A", "trust"])
        if share := os.environ.get("PGSHARE"):
            args.extend(["-L", Path(share).resolve(strict=True)])
        run_checked(args)
        if opts.tcp:
            pwfile.unlink()
        if opts.serial:
            serial(pg, db)
        else:
            concurrent(pg, db, sock, opts.tcp)


if __name__ == "__main__":
    main()
