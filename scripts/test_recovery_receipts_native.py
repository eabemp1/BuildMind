#!/usr/bin/env python3
"""Actual recovery receipt migration, disposable native PostgreSQL fixture only."""
import json, os, pathlib, selectors, shutil, subprocess, tempfile, time
from datetime import datetime, timezone, timedelta
ROOT=pathlib.Path(__file__).resolve().parents[1]
MIGRATION=ROOT/"supabase/migrations/20261230104500_recovery_mission_receipts.sql"
A="aaaaaaaa-0000-4000-8000-000000000000"
B="bbbbbbbb-0000-4000-8000-000000000000"
P="aaaaaaaa-1111-4111-8111-111111111111"
Q="aaaaaaaa-2222-4222-8222-222222222222"
R="bbbbbbbb-1111-4111-8111-111111111111"
ROLE="SET ROLE service_role; "
origin=datetime.now(timezone.utc)-timedelta(days=2)
def risk_key(n):return (origin+timedelta(seconds=n)).isoformat(timespec="milliseconds").replace("+00:00","Z")
ENV={k:v for k,v in os.environ.items() if not k.startswith("PG")}
assert all(shutil.which(x) for x in ["initdb","pg_ctl","psql"]),"Native PostgreSQL required"
with tempfile.TemporaryDirectory(prefix="bm-recovery-native-") as tmp:
 p=pathlib.Path(tmp); sock=p/"socket";sock.mkdir();data=p/"data"
 def cmd(*args,**kw):return subprocess.run(args,check=True,text=True,env=ENV,timeout=25,**kw)
 cmd("initdb","-D",str(data),"-U","qa_owner","-A","trust","--no-locale",stdout=subprocess.DEVNULL)
 cmd("pg_ctl","-D",str(data),"-l",str(p/"postgres.log"),"-o",f"-c listen_addresses='' -k {sock}","-w","-t","10","start",stdout=subprocess.DEVNULL)
 base=["psql","-X","-qAt","-v","ON_ERROR_STOP=1","-h",str(sock),"-U","qa_owner","-d","postgres"]
 children=[]
 def sql(query):return cmd(*base,"-c",query,capture_output=True).stdout.strip()
 def check(name,got,want):
  assert got==want,f"{name}: {got!r} != {want!r}"
  print("PASS",name,flush=True)
 def deny(name,query,match):
  r=subprocess.run(base+["-c",query],text=True,env=ENV,capture_output=True,timeout=10)
  check(name,r.returncode!=0 and match in r.stderr,True)
 def begin(user=A,project=P,trigger="inactivity",key=None):
  key_sql="NULL" if key is None else "'"+key+"'"
  mission=json.dumps({"task":"Write a sentence"} if trigger=="inactivity" else {"title":"Contact customer"})
  return f"select begin_recovery_mission('{user}','{project}','{trigger}',{key_sql},'{mission}'::jsonb)"
 def finish(i,outcome="completed",evidence="Wrote a sentence",user=A,project=P):
  v="NULL" if evidence is None else "'"+evidence+"'"
  return f"select finish_recovery_mission('{user}','{project}','{i}','{outcome}',{v})"
 def unpack(q):return json.loads(sql(ROLE+q))
 def start(name,query):
  child=subprocess.Popen(base+["-c",query],text=True,env={**ENV,"PGAPPNAME":name},stdout=subprocess.PIPE,stderr=subprocess.PIPE)
  children.append(child);return child
 def wait_block(name):
  deadline=time.monotonic()+6
  while time.monotonic()<deadline:
   if sql(f"select count(*) from pg_stat_activity where application_name='{name}' and cardinality(pg_blocking_pids(pid))>0")=="1":return True
   time.sleep(.04)
  return False
 def collect(child):
  out,err=child.communicate(timeout=15)
  assert child.returncode==0,err
  return json.loads(out.strip().splitlines()[-1])
 try:
  sql(f"""
  create schema auth;create role anon;create role authenticated;create role service_role bypassrls;
  create table auth.users(id uuid primary key);
  create table public.projects(id uuid primary key,user_id uuid references auth.users(id),momentum_score int not null default 50);
  create table public.founder_context(user_id uuid primary key references auth.users(id),momentum_score int not null default 50,
    momentum_updated_at timestamptz not null default now(),days_inactive int not null default 4,last_active date not null default '2026-12-20',
    updated_at timestamptz default now());
  create table public.reflexion_learning_log(id uuid primary key,recommendation_shown_at text);
  grant usage on schema public to service_role;grant select,update on public.founder_context,public.projects to service_role;
  insert into auth.users values('{A}'),('{B}');
  insert into projects(id,user_id,momentum_score) values('{P}','{A}',40),('{Q}','{A}',40),('{R}','{B}',60);
  insert into founder_context(user_id,momentum_score) values('{A}',40),('{B}',60);
  """)
  prerequisite=ROOT/"supabase/migrations/20261228233000_founder_receipt_prerequisites.sql"
  failed=subprocess.run(base+["-f",str(prerequisite)],text=True,env=ENV,capture_output=True,timeout=20)
  check("wrong legacy type causes atomic migration failure",failed.returncode!=0 and "column type mismatch" in failed.stderr,True)
  check("failed type check rolled back all new recovery fields",sql("select count(*) from information_schema.columns where table_name='founder_context' and column_name='recovery_mode_active'"),"0")
  sql("alter table public.reflexion_learning_log drop column recommendation_shown_at")
  sql(f"insert into reflexion_learning_log(id) values('{A}'),('{B}')")
  cmd(*base,"-f",str(prerequisite),stdout=subprocess.DEVNULL)
  check("old founder score and safe default preserved",sql(f"select momentum_score||':'||recovery_mode_active||':'||reset_mission_complete from founder_context where user_id='{A}'"),"40:false:false")
  check("new booleans are nonnull with false defaults",sql("select count(*) from information_schema.columns where table_name='founder_context' and column_name in ('recovery_mode_active','reset_mission_complete') and is_nullable='NO' and column_default='false'"),"2")
  check("legacy recommendation provenance remains unknown",sql("select count(*) from reflexion_learning_log where recommendation_shown_at is not null"),"0")
  sql(f"update founder_context set recovery_mode_active=true,reset_mission_complete=true,recovery_trigger='risk',recovery_mission=jsonb_build_object('title','Synthetic existing') where user_id='{B}'")
  sql(f"update reflexion_learning_log set recommendation_shown_at='2026-12-28T10:00:00Z' where id='{B}'")
  cmd(*base,"-f",str(prerequisite),stdout=subprocess.DEVNULL)
  check("rerun preserves existing recovery and JSON",sql(f"select recovery_mode_active||':'||reset_mission_complete||':'||recovery_trigger||':'||(recovery_mission->>'title') from founder_context where user_id='{B}'"),"true:true:risk:Synthetic existing")
  check("rerun preserves existing displayed timestamp",sql(f"select recommendation_shown_at='2026-12-28T10:00:00Z'::timestamptz from reflexion_learning_log where id='{B}'"),"t")
  sql(f"update founder_context set recovery_mode_active=false,reset_mission_complete=false,recovery_trigger=null,recovery_mission=null where user_id='{B}'")
  cmd(*base,"-f",str(MIGRATION),stdout=subprocess.DEVNULL)
  deny("foreign activation",ROLE+begin(A,R),"Unknown recovery project")
  first=unpack(begin())
  check("activation has no outcome or score", (first["status"],first["momentum_score"]),("active",None))
  check("activation score unchanged",sql(f"select momentum_score from founder_context where user_id='{A}'"),"40")
  check("same mission returned on reopen",unpack(begin())["id"],first["id"])
  deny("another project cannot displace active mission",ROLE+begin(A,Q),"Another project")
  deny("foreign receipt completion",ROLE+finish(first["id"],user=B,project=R),"Unknown recovery receipt")
  deny("same owner wrong project",ROLE+finish(first["id"],project=Q),"Unknown recovery receipt")
  deny("completed without actual evidence",ROLE+finish(first["id"],evidence="  "),"Invalid recovery outcome")
  # Real independent sessions: hold the score+receipt transaction while another
  # caller attempts the same completion, demonstrate actual blocking before replay.
  writer=subprocess.Popen(base,text=True,env={**ENV,"PGAPPNAME":"recovery-first"},stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,bufsize=1)
  children.append(writer)
  writer.stdin.write("begin; "+ROLE+finish(first["id"])+";\n");writer.stdin.flush()
  with selectors.DefaultSelector() as sel:
   sel.register(writer.stdout,selectors.EVENT_READ)
   assert sel.select(8),"first native completion did not respond"
  first_out=json.loads(writer.stdout.readline().strip())
  check("first confirmed outcome", (first_out["status"],first_out["momentum_delta"],first_out["replayed"]),("completed",4,False))
  racer=start("recovery-racer",ROLE+finish(first["id"]))
  check("independent duplicate waits for transaction",wait_block("recovery-racer"),True)
  writer.stdin.write("commit;\n\\q\n");writer.stdin.flush();writer.communicate(timeout=10)
  replay=collect(racer)
  check("duplicate replay returns committed receipt", (replay["replayed"],replay["momentum_delta"]), (True,4))
  check("single +4 and same-project mirror",sql(f"select f.momentum_score||':'||p.momentum_score||':'||f.days_inactive from founder_context f join projects p on p.id='{P}' where f.user_id='{A}'"),"44:44:0")
  check("other project/owner untouched",sql(f"select momentum_score from projects where id in ('{Q}','{R}') order by id"),"40\n60")
  deny("different evidence cannot mutate receipt",ROLE+finish(first["id"],evidence="Different"),"retry differs")
  deny("inactivity cannot reopen after completion",ROLE+begin(),"inactivity conditions not met")
  # New isolated risk mission, dismiss/partial/blocked do not award credit.
  for n,outcome in enumerate(["partial","blocked","dismissed"],1):
   key=risk_key(n);item=unpack(begin(trigger="risk",key=key))
   out=unpack(finish(item["id"],outcome,evidence=None))
   check(outcome+" is zero-credit", (out["status"],out["momentum_delta"],out["momentum_score"]),(outcome,0,44))
   deny("same risk evidence not reopened",ROLE+begin(trigger="risk",key=key),"New risk evidence")
  deny("older risk cannot be revived after new risk",ROLE+begin(trigger="risk",key=risk_key(1)),"New risk evidence")
  # Rollback proof: a completion transaction that aborts must not leave score/receipt changed.
  rollback=unpack(begin(trigger="risk",key=risk_key(9)))
  sql("begin; "+ROLE+finish(rollback["id"])+"; rollback")
  check("rollback leaves active receipt and score",sql(f"select r.status||':'||f.momentum_score from recovery_mission_receipts r join founder_context f using(user_id) where r.id='{rollback['id']}'"),"active:44")
  check("retry after rollback awards once",unpack(finish(rollback["id"]))["momentum_score"],48)
  deny("anon cannot read", "set role anon; select * from recovery_mission_receipts", "permission denied")
  deny("authenticated cannot invoke", "set role authenticated; "+begin(),"permission denied")
  print("Native PostgreSQL recovery receipt qualification passed",flush=True)
 finally:
  for c in children:
   if c.poll() is None:c.kill();c.wait()
  cmd("pg_ctl","-D",str(data),"-m","immediate","-w","stop",stdout=subprocess.DEVNULL)
