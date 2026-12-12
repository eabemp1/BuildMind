#!/usr/bin/env python3
"""Exact app migration on an isolated native PostgreSQL fixture, never a remote DB."""
import argparse
import importlib.util
import os
from pathlib import Path
import re
import secrets
import socket
import subprocess
import tempfile
import time

S = Path(__file__).with_name("smoke-work-evidence-native.py")
spec = importlib.util.spec_from_file_location("evidence", S)
ew = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ew)
O, PROJECT, OTHER, OTHER_PROJECT = ew.OWNER, ew.PROJECT, ew.OTHER, ew.OTHER_PROJECT
W, W2 = ew.wid(1), ew.wid(2)
OPS = [f"c3e15200-6723-4d2b-a100-{n:012d}" for n in range(5)]
SNAP = "'[\"Shop operations\",null,\"Unreliable order handling\"]'::jsonb"
MIG = ew.MIG
MODE = f"user_id='{O}' and key='test_mode'"


def post(op=OPS[0], w=W, u=O, project=PROJECT, kind="pilot_agreed", subject="Shop A", confirmed=True, snap=SNAP, previous="null"):
    args = [u, project, w, op, kind, subject, confirmed]
    return "public.record_work_outcome(" + ",".join(map(ew.literal, args)) + "," + snap + "," + previous + ")"


def get(op=OPS[0], w=W, project=PROJECT, user=O, snap=SNAP):
    return "public.read_work_outcome_receipt(" + ",".join(map(ew.literal, [user, project, w, op])) + "," + snap + ")"


def pin(op):
    return "(select id from experiment_events where client_key='work-result:" + op + "')"


def today(user=O, project=PROJECT):
    return f"public.list_work_outcomes_for_today('{user}','{project}',{SNAP})"


def fixture():
    return ew.fixture() + [
        (MIG / "20260519000002_user_behavior_state.sql").read_text(),
        "alter table projects add column name text,add column description text,add column problem text;"
        "update projects set name='Shop operations',problem='Unreliable order handling';",
        (MIG / "20261211130000_work_outcome_lineage.sql").read_text(),
        "grant select,insert,update on experiment_events to service_role; grant update on work_items to service_role;"
        "grant select,update on user_behavior_state to service_role;",
        f"set role service_role; select {ew.claim(1)}; select {ew.claim(2)}; reset role;",
    ]


def serial_checks():
    disabled = [(f"{post()}='inactive'", "missing classification denies write"),
                (f"{get()}->>'code'='inactive'", "missing classification denies receipt"),
                (f"(select count(*)=0 from {today()})", "missing classification denies Today")]
    base = [
        (f"{post(confirmed=False)}='invalid'", "unchecked approval denied"),
        (f"{post(kind='note')}='invalid'", "note denied"),
        (f"{post(kind='sent')}='invalid'", "send status denied"),
        (f"{post(snap='null')}='inactive'", "unknown project proof denied"),
        (f"{post(u=OTHER)}='inactive'", "other account denied"),
        (f"{post(project=OTHER_PROJECT)}='not_found'", "other project denied"),
        (f"{get(project=OTHER_PROJECT)}->>'code'='not_found'", "other project cannot recover"),
        (f"{get(op=None)}->>'operationState'='none'", "ordinary fetch no operation"),
        (f"{get()}->>'operationState'='missing'", "unknown operation never writes"),
        (f"(select count(*)=0 from {today()})", "draft not a result"),
        (f"{post()}='created'", "explicit outcome saved"),
        (f"{post()}='replayed'", "exact retry stable"),
        (f"{post(kind='paid')}='conflict'", "changed retry cannot overwrite"),
        (f"{get()}->>'operationState'='active'", "exact receipt recovered"),
        (f"{get(w=W2)}->>'operationState'='missing'", "another work cannot read operation"),
        (f"{get()}->'current'->>'kind'='pilot_agreed'", "current category truthful"),
        (f"({get()})::text not like '%Shop A%'", "receipt omits subject"),
        (f"(select count(*)=1 and bool_and(kind='pilot_agreed') from {today()})", "typed result only"),
        (f"(select count(*)=0 from {today(project=OTHER_PROJECT)})", "project scoped Today"),
        (f"(select bool_and(not (to_jsonb(r) ?| array['who','detail','source','note'])) from {today()} r)", "Today projection has no raw fields"),
    ]
    edits = [
        (f"{post(op=OPS[1],kind='declined',previous=pin(OPS[0]))}='created'", "explicit correction"),
        (f"{get()}->>'operationState'='superseded'", "original receipt shows superseded"),
        (f"{get(op=OPS[1])}->>'operationState'='active'", "new receipt is active"),
        (f"{post(op=OPS[2],kind='retracted',subject='',previous=pin(OPS[1]))}='created'", "withdrawal stored"),
        (f"{get(op=OPS[2])}->>'operationState'='withdrawn'", "withdrawal recognized on retry"),
        (f"{get(op=None)}->'current'='null'::jsonb", "no active result"),
        (f"(select count(*)=0 from {today()})", "withdrawn is not a signal"),
        ("(select count(*)=2 and bool_and(status='draft') from work_items)", "nothing marked complete"),
        ("not has_function_privilege('authenticated','public.record_work_outcome(uuid,uuid,uuid,uuid,text,text,boolean,jsonb,uuid)','execute')", "direct authenticated write denied"),
        ("not has_function_privilege('anon','public.read_work_outcome_receipt(uuid,uuid,uuid,uuid,jsonb)','execute')", "direct anonymous receipt denied"),
    ]
    steps = [
        "set role service_role;", ew.verify(disabled), "reset role;",
        f"""insert into user_behavior_state(user_id,key,value) values ('{O}','test_mode','{{"on":false}}');""",
        "set role service_role;", ew.verify(base), "reset role;",
        f"""update user_behavior_state set value='{{"on":true}}' where {MODE};""",
        "set role service_role;", ew.verify(disabled), "reset role;",
        f"""update user_behavior_state set value='{{"on":false}}' where {MODE};""",
        "set role service_role;", ew.verify(edits), "reset role;",
        "select 'WORK_OUTCOME_NATIVE_PASS' as verification;",
    ]
    return steps, len(disabled)*2 + len(base) + len(edits)


def serial(pg, db, env):
    steps, total = serial_checks()
    script = "".join(re.sub(r"\n[ \t]*\n+", "\n", c.strip()) + "\n\n" for c in fixture() + steps)
    output = ew.run_checked([pg / "postgres", "--single", "-j", "-D", db, "postgres"], input=script, env=env)
    assert "WORK_OUTCOME_NATIVE_PASS" in output
    print(f"Native app outcome: {total} assertions passed")


def concurrent(pg, db, env):
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    ctl = [pg / "pg_ctl", "-D", db]
    psql = list(map(str,[pg / "psql","-X","-qAt","-v","ON_ERROR_STOP=1","-h","127.0.0.1","-p",port,"-d","postgres"]))
    workers = []
    try:
        ew.run_checked(ctl + ["-l", db.parent / "server.log", "-o", f"-h 127.0.0.1 -k '' -p {port}", "-w", "start"], env=env)
        ew.run_checked(psql,input="\n".join(fixture()),env=env)
        off = f"""update user_behavior_state set value='{{"on":false}}' where {MODE};"""
        on = f"""update user_behavior_state set value='{{"on":true}}' where {MODE};"""
        ew.run_checked(psql,input=f"""insert into user_behavior_state(user_id,key,value) values ('{O}','test_mode','{{"on":false}}');""",env=env)

        def worker(name, statement):
            w = subprocess.Popen(psql, env=env, text=True, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            workers.append(w)
            w.stdin.write(f"set statement_timeout='10s'; set application_name='{name}'; {statement}\n")
            w.stdin.flush()
            return w

        def finish(w, sql=""):
            out, err = w.communicate(sql,timeout=13)
            assert not w.returncode,err
            return out.strip().splitlines()

        def pair(label, a, b, at_first, b_expected):
            first = worker("outcome_blocker",a+" select 'ready';")
            if at_first: assert first.stdout.readline().strip() == at_first,label
            assert first.stdout.readline().strip() == "ready",label
            other = worker("outcome_waiter",b)
            locked = """select exists(select 1 from pg_stat_activity w join pg_stat_activity a
              on a.pid=any(pg_blocking_pids(w.pid)) where w.application_name='outcome_waiter'
              and a.application_name='outcome_blocker');"""
            stop = time.monotonic()+4
            while time.monotonic()<stop:
                if ew.run_checked(psql+["-c",locked],env=env).strip()=="t": break
                time.sleep(0.03)
            else: raise AssertionError(label+": no actual blocking")
            assert not finish(first,"commit;\n"),label
            assert finish(other)==b_expected,label
            print("Observed contention pass:",label)

        pair("switch to test mode gets lock first; writer is denied",
             "begin; "+on, "set role service_role; select "+post()+";", "", ["inactive"])
        assert ew.run_checked(psql+["-c","select count(*) from experiment_events;"],env=env).strip()=="0"
        ew.run_checked(psql,input=off,env=env)
        pair("result commits first; mode switch waits, then hides result",
             "set role service_role; begin; select "+post()+";", on, "created", [])
        counts=ew.run_checked(psql+["-c",f"select (select count(*) from experiment_events),(select count(*) from {today()});"],env=env)
        assert counts.strip()=="1|0",counts
        ew.run_checked(psql,input=off,env=env)
        pair("same operation replay remains single after mode is confirmed off",
             "set role service_role; begin; select "+post(op=OPS[1],w=W2)+";",
             "set role service_role; select "+post(op=OPS[1],w=W2)+";", "created", ["replayed"])
        counts=ew.run_checked(psql+["-c",f"select (select count(*) from experiment_events),(select count(*) from {today()});"],env=env)
        assert counts.strip()=="2|2",counts
    finally:
        for p in workers:
            if p.poll() is None:
                p.kill()
                p.wait(timeout=5)
        if (db / "postmaster.pid").exists():
            ew.run_checked(ctl+["-m","fast","-w","stop"],env=env)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tcp",action="store_true",help="add observed concurrent tests on a SCRAM-only loopback server")
    opts=parser.parse_args()
    pg=Path(os.environ["PGBIN"]).resolve(strict=True)
    env={k:v for k,v in os.environ.items() if not k.startswith("PG")}
    with tempfile.TemporaryDirectory(prefix="bm-wo-") as root:
        root=Path(root)
        for label in ("serial","tcp") if opts.tcp else ("serial",):
            home=root/label
            home.mkdir()
            db=home/"db"
            pw=home/"password"
            fd=os.open(pw,os.O_WRONLY | os.O_CREAT | os.O_EXCL,0o600)
            env["PGPASSWORD"]=secrets.token_urlsafe(32)
            with os.fdopen(fd,"w") as f: f.write(env["PGPASSWORD"]+"\n")
            init=[pg/"initdb","-D",db,"--locale=C","-A","scram-sha-256",f"--pwfile={pw}"]
            if share:=os.environ.get("PGSHARE"): init+=["-L",Path(share).resolve(strict=True)]
            ew.run_checked(init,env=env)
            pw.unlink()
            if label=="serial": serial(pg,db,env)
            else: concurrent(pg,db,env)


if __name__ == "__main__":
    main()
