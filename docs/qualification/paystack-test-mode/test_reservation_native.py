#!/usr/bin/env python3
"""Isolated native test; requires psql, initdb and pg_ctl on PATH."""
import os, pathlib, selectors, shutil, subprocess, sys, tempfile, time

u = "00000000-0000-4000-8000-000000000011"
r = "bm-qa-paystack-00000000-0000-4000-8000-000000000012"
fu = "00000000-0000-4000-8000-000000000099"
ar = "bm-qa-paystack-00000000-0000-4000-8000-000000000013"
if len(sys.argv) != 2:
    raise SystemExit("Usage: python3 test_reservation_native.py reservation.fixture.sql")
missing = [tool for tool in ("initdb", "pg_ctl", "psql") if shutil.which(tool) is None]
if missing:
    raise SystemExit("Native PostgreSQL tools not found on PATH: " + ", ".join(missing)
                     + ". Add the PostgreSQL server binary directory and retry here only.")
migration = pathlib.Path(sys.argv[1]).read_text()
if "p_reference is distinct from '"+r+"'" not in migration:
    raise SystemExit("Expected the committed fictional reservation fixture.")
env = {k:v for k,v in os.environ.items() if not k.startswith("PG")}
with tempfile.TemporaryDirectory(prefix="bm-paystack-local-") as path:
    p = pathlib.Path(path); d = p/"data"; socket = p/"socket"; socket.mkdir()
    def cmd(*args, **kw):
        return subprocess.run(args, text=True, env=env, timeout=20, check=True, **kw)
    cmd("initdb","-D",str(d),"-U","qa_owner","-A","trust","--no-locale",stdout=subprocess.DEVNULL)
    base=["psql","-X","-qAt","-v","ON_ERROR_STOP=1","-h",str(socket),"-U","qa_owner","-d","postgres"]
    children=[]
    try:
        cmd("pg_ctl","-D",str(d),"-l",str(p/"postgres.log"),"-o",
            f"-c listen_addresses='' -k {socket}","-w","-t","10","start",stdout=subprocess.DEVNULL)
        def sql(s):
            return cmd(*base,"-c",s,capture_output=True).stdout.strip()
        def same(name,a,b):
            if a!=b: raise RuntimeError(f"{name}: wanted {b!r}, got {a!r}")
            print("PASS",name,flush=True)
        def call(user=u, ref=r):
            return f"select public.paystack_qa_hourly_reserve_once_dec21('{user}', '{ref}')"
        as_service="set role service_role; "
        sql("""
        create role anon; create role authenticated; create role service_role bypassrls;
        create schema auth;
        create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
        create table public.subscriptions(user_id uuid primary key,plan text,provider text,provider_reference text);
        create table public.processed_webhooks(provider text,event_key text,primary key(provider,event_key));
        create function public.paystack_qa_hourly_commit(uuid,text,text,text,timestamptz,timestamptz) returns int language sql as 'select 1';
        """)
        sql(f"""insert into auth.users values ('{u}','fixture@example.invalid',now()),
        ('{fu}','foreign@example.invalid',now());
        insert into public.subscriptions values ('{fu}','builder','stripe','untouched');""")
        cmd(*base,input=migration,capture_output=True)
        print(sql("select version()"),flush=True)
        table="public.paystack_qa_hourly_init_attempt_dec21"
        same("RLS on",sql(f"select relrowsecurity from pg_class where oid='{table}'::regclass"),"t")
        for role in ("anon","authenticated","service_role"):
            same(role+" no table CRUD",sql(f"select has_table_privilege('{role}','{table}','select,insert,update,delete')"),"f")
        for role in ("anon","authenticated"):
            x=subprocess.run(base+["-c",f"set role {role}; "+call()],text=True,env=env,capture_output=True,timeout=10)
            same(role+" cannot execute",x.returncode!=0 and "permission denied for function" in x.stderr,True)
        same("alternate reference rejected even before first call",sql(as_service+call(ref=ar)),"f")
        same("foreign user rejected",sql(as_service+call(user=fu)),"f")
        same("existing pending/paid record refused",sql(f"insert into public.subscriptions values ('{u}','pending',null,null); "+as_service+call()),"f")
        sql(f"delete from public.subscriptions where user_id='{u}'")
        same("prior exact receipt refused",sql(f"insert into public.processed_webhooks values ('paystack','qa-hourly-charge.success:{r}'); "+as_service+call()),"f")
        sql("truncate table public.processed_webhooks")
        sql(f"insert into public.subscriptions values ('{u}','free',null,null)")
        def start(name):
            child=subprocess.Popen(base,text=True,env={**env,"PGAPPNAME":name},stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,bufsize=1)
            children.append(child); return child
        def send(child,command):
            child.stdin.write(command+"\n"); child.stdin.flush()
        def line(child):
            with selectors.DefaultSelector() as select:
                select.register(child.stdout,selectors.EVENT_READ)
                if not select.select(5): raise RuntimeError("psql output timeout")
                return child.stdout.readline().strip()
        for finish,want in (("commit","f"),("rollback","t")):
            sql(f"truncate table {table}")
            a=start("qa-a"); b=start("qa-b")
            send(a,"begin; "+as_service+call()+";")
            same("A claims under free-only subscription ("+finish+")",line(a),"t")
            send(b,as_service+call()+";")
            blocked=False
            for _ in range(80):
                if sql("select exists(select 1 from pg_stat_activity where application_name='qa-b' and cardinality(pg_blocking_pids(pid))>0)")=="t":
                    blocked=True; break
                time.sleep(.05)
            same("B verifiably waited for lock ("+finish+")",blocked,True)
            send(a,finish+";")
            same("B result after A "+finish,line(b),want)
            for child in (a,b):
                send(child,"\\q"); child.wait(timeout=5); same("session exit",child.returncode,0)
            same("one durable attempt after "+finish,sql(f"select count(*) from {table}"),"1")
            same("new process retry denied (or ambiguous provider timeout)",sql(as_service+call()),"f")
        same("foreign subscription unchanged",sql(f"select plan||':'||provider||':'||provider_reference from public.subscriptions where user_id='{fu}'"),"builder:stripe:untouched")
        same("free fixture unchanged",sql(f"select plan from public.subscriptions where user_id='{u}'"),"free")
        same("no receipt side effects",sql("select count(*) from public.processed_webhooks"),"0")
    finally:
        for c in children:
            if c.poll() is None: c.kill(); c.wait(timeout=5)
        if (d/"postmaster.pid").exists():
            cmd("pg_ctl","-D",str(d),"-m","immediate","-w","-t","10","stop",stdout=subprocess.DEVNULL)
