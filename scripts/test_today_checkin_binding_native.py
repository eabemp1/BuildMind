#!/usr/bin/env python3
"""Native PostgreSQL qualification of the three actual Today receipt migrations.

Runs in a disposable private cluster using fictional rows and a minimal scorer
fixture; does not test the full score formula or hosted Supabase.
"""
import hashlib, json, os, pathlib, selectors, shutil, subprocess, tempfile, time

ROOT = pathlib.Path(__file__).resolve().parents[1]
project_type=os.environ.get("BM_RLL_PROJECT_TYPE","uuid")
assert project_type in ("uuid","text")
MIGRATIONS = [
    "20261210000000_today_checkin_receipts.sql",
    "20261211160000_today_reflection_handoff.sql",
    "20261229000100_today_checkin_binding.sql",
]
A = "aaaaaaaa-0000-4000-8000-000000000000"
B = "bbbbbbbb-0000-4000-8000-000000000000"
P = "aaaaaaaa-1111-4111-8111-111111111111"
Q = "bbbbbbbb-1111-4111-8111-111111111111"
R = "aaaaaaaa-2222-4222-8222-222222222222"
S = "bbbbbbbb-2222-4222-8222-222222222222"
T = "aaaaaaaa-2222-4222-8222-222222222223"
DAY = "2026-12-28"
TITLE = "Same displayed action"
def op(n):
    return f"aaaaaaaa-3333-4333-8333-{n:012d}"
def identity(row):
    return hashlib.sha256(json.dumps([TITLE,"MVP",row,row], separators=(",",":")).encode()).hexdigest()
def cache_value(row, project=P):
    return json.dumps(dict(projectId=project,date=DAY,data=dict(action=TITLE,log_row_id=row,intelligence=dict(recommendation_id=row))))
ROLE = "set role service_role; "
missing = [x for x in ("initdb","pg_ctl","psql") if not shutil.which(x)]
if missing:
    raise SystemExit("Native tools unavailable: " + ", ".join(missing))
env = {k:v for k,v in os.environ.items() if not k.startswith("PG")}
with tempfile.TemporaryDirectory(prefix="bm-today-binding-") as path:
    p=pathlib.Path(path); data=p/"data"; sock=p/"socket"; sock.mkdir()
    def cmd(*args, **kw):
        return subprocess.run(args, text=True, env=env, timeout=25, check=True, **kw)
    cmd("initdb","-D",str(data),"-U","qa_owner","-A","trust","--no-locale",stdout=subprocess.DEVNULL)
    base=["psql","-X","-qAt","-v","ON_ERROR_STOP=1","-h",str(sock),"-U","qa_owner","-d","postgres"]
    children=[]
    try:
        cmd("pg_ctl","-D",str(data),"-l",str(p/"postgres.log"),"-o",
            f"-c listen_addresses='' -k {sock}","-w","-t","10","start",stdout=subprocess.DEVNULL)
        def sql(s):
            return cmd(*base,"-c",s,capture_output=True).stdout.strip()
        def same(name,got,want):
            if got!=want: raise RuntimeError(f"{name}: got {got!r}, wanted {want!r}")
            print("PASS",name,flush=True)
        def denied(name,s,msg):
            x=subprocess.run(base+["-c",s],text=True,env=env,capture_output=True,timeout=10)
            same(name,x.returncode!=0 and msg in x.stderr,True)
        def call(n,row=R,user=A,project=P,hash_=None):
            h=identity(row) if hash_ is None else hash_
            return (f"select replayed::text||':'||coalesce(bound_recommendation_id::text,'null') "
                    f"from complete_today_checkin_with_binding('{user}','{op(n)}','{project}','{DAY}',"
                    f"'completed','{h}',1,1,'MVP','{TITLE}','{row}','MVP')")
        def cache(row,project=P):
            return f"update user_behavior_state set value='{cache_value(row,project)}' where user_id='{A}' and key='today_action_cache'"
        def start(name):
            c=subprocess.Popen(base,text=True,env={**env,"PGAPPNAME":name},stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,bufsize=1)
            children.append(c); return c
        def send(c,s):
            c.stdin.write(s+"\n");c.stdin.flush()
        def line(c):
            with selectors.DefaultSelector() as sel:
                sel.register(c.stdout,selectors.EVENT_READ)
                if not sel.select(10): raise RuntimeError(f"session output timeout (exit={c.poll()})")
                return c.stdout.readline().strip()
        def wait_lock(name):
            for _ in range(100):
                if sql(f"select exists(select 1 from pg_stat_activity where application_name='{name}' and cardinality(pg_blocking_pids(pid))>0)")=="t":
                    return True
                time.sleep(.05)
            return False
        def finish(*sessions):
            for c in sessions:
                send(c,"\\q"); c.wait(timeout=10)
                same("session exit",c.returncode,0)
        sql("""
          create role anon; create role authenticated; create role service_role bypassrls;
          create schema auth; create table auth.users(id uuid primary key);
          create table projects(id uuid primary key,user_id uuid,execution_score numeric);
          create table founder_context(user_id uuid primary key,last_task_date date,momentum_score numeric,streak int,xp int,tasks_completed_total int,tasks_accepted_this_week int);
          create table weekly_goals(user_id uuid,project_id uuid,week_start date,updated_at timestamptz,tasks_done int,current_score numeric,target_score numeric,target_tasks int,status text);
          create table user_behavior_state(user_id uuid,key text,value jsonb,updated_at timestamptz,primary key(user_id,key));
          create table reflexion_learning_log(id uuid primary key,user_id uuid,project_id RLL_PROJECT_TYPE,action_shown text,evidence_match_score numeric);
          grant usage on schema auth to service_role;
          grant select,insert,update on projects,founder_context,weekly_goals,user_behavior_state,reflexion_learning_log to service_role;
          create function complete_task_atomic(p_user uuid,p_project uuid,p_signal numeric,p_days int,p_today date,p_stage text)
          returns table(momentum numeric,streak int,xp int,xp_earned int,consecutive int)
          language sql as $$
            update founder_context f set tasks_completed_total=f.tasks_completed_total+1,last_task_date=p_today
            where user_id=p_user returning f.momentum_score,f.streak,f.xp,0,0
          $$;
          grant execute on function complete_task_atomic(uuid,uuid,numeric,int,date,text) to service_role;
        """.replace("RLL_PROJECT_TYPE",project_type))
        sql(f"""
          insert into auth.users values ('{A}'),('{B}');
          insert into projects values ('{P}','{A}',20),('{Q}','{B}',60);
          insert into founder_context values ('{A}','{DAY}',50,0,0,0,0),('{B}','{DAY}',50,0,0,0,0);
          insert into weekly_goals values ('{A}','{P}','{DAY}',now(),0,20,70,5,'active');
          insert into user_behavior_state values ('{A}','today_action_cache','{cache_value(R)}',now());
          insert into reflexion_learning_log values
            ('{R}','{A}','{P}','{TITLE}',null),('{T}','{A}','{P}','{TITLE}',null),
            ('{S}','{B}','{Q}','{TITLE}',null);
        """)
        cmd(*base,"-f",str(ROOT/"supabase/migrations/20261228233000_founder_receipt_prerequisites.sql"),capture_output=True)
        same("legacy recommendations never marked shown",sql("select count(*) from reflexion_learning_log where recommendation_shown_at is not null"),"0")
        sql("update reflexion_learning_log set recommendation_shown_at=now()")
        for f in MIGRATIONS:
            cmd(*base,input=(ROOT/"supabase"/"migrations"/f).read_text(),capture_output=True)
        cmd(*base,"-f",str(ROOT/"supabase/migrations/20261230111500_recovery_skip_pilot.sql"),capture_output=True)
        if project_type=="text":
            denied("legacy TEXT original RPC mismatch reproduced",ROLE+call(49),"operator does not exist: text = uuid")
            same("legacy failure rolled back original receipt",sql("select count(*) from today_checkin_receipts"),"0")
        cmd(*base,"-f",str(ROOT/"supabase/migrations/20261230131000_founder_receipt_project_id_compat.sql"),capture_output=True)
        same("recommendation column type unchanged",sql("select data_type from information_schema.columns where table_name='reflexion_learning_log' and column_name='project_id'"),project_type)
        plan=sql(f"set enable_seqscan=off; explain select id from reflexion_learning_log where id='{R}' and user_id='{A}' and project_id::text='{P}'::uuid::text")
        same("exact lookup retains recommendation primary-key index", "reflexion_learning_log_pkey" in plan, True)
        sql(f"update reflexion_learning_log set project_id='{Q}' where id='{R}'")
        same("same-owner wrong recommendation project fails closed",sql("begin;"+ROLE+call(48)+";rollback;"),"false:null")
        if project_type=="text":
            sql(f"update reflexion_learning_log set project_id='legacy-non-uuid' where id='{R}'")
            same("malformed legacy project text is unbound not cast error",sql("begin;"+ROLE+call(47)+";rollback;"),"false:null")
        sql(f"update reflexion_learning_log set project_id='{P}' where id='{R}'")
        print(sql("select version()"),flush=True)
        for role in ("anon","authenticated"):
            denied(role+" RPC denial",f"set role {role}; "+call(50),"permission denied for function")
        same("receipt RLS",sql("select relrowsecurity from pg_class where oid='today_checkin_receipts'::regclass"),"t")
        denied("foreign project denial",ROLE+call(51,project=Q),"Unknown check-in project")
        # A same-operation replay must block before reading the binding; prove actual wait on native locks.
        for i,end in ((1,"commit"),(2,"rollback")):
            a=start("binding-a");b=start("binding-b")
            send(a,"begin; "+ROLE+call(i)+";")
            same("first call binds exact ID",line(a),"false:"+R)
            send(b,ROLE+call(i)+";")
            same("same operation waits ("+end+")",wait_lock("binding-b"),True)
            send(a,end+";")
            same("replay or new claimant after "+end,line(b),("true:" if end=="commit" else "false:")+R)
            finish(a,b)
        same("one score per committed op",sql(f"select tasks_completed_total||':'||tasks_accepted_this_week from founder_context where user_id='{A}'"),"2:2")
        same("project score only twice",sql(f"select execution_score from projects where id='{P}'"),"26")
        same("weekly count only twice",sql(f"select tasks_done from weekly_goals where user_id='{A}'"),"2")
        # Cache writer cannot replace the shown recommendation while receipt binding transaction is open.
        a=start("cache-binding-a");b=start("cache-writer-b")
        send(a,"begin; "+ROLE+call(3)+";")
        same("third receipt bound before commit",line(a),"false:"+R)
        send(b,cache(T)+"; select 'updated';")
        same("cache writer waits for receipt binding lock",wait_lock("cache-writer-b"),True)
        send(a,"commit;")
        same("cache changes only after commit",line(b),"updated")
        finish(a,b)
        same("replay stable after cache replacement",sql(ROLE+call(3)),"true:"+R)
        same("new stale same-title receipt unbound",sql(ROLE+call(4)),"false:null")
        sql(cache(R))
        same("rejected receipt cannot acquire later binding",sql(ROLE+call(4)),"true:null")
        sql(cache(S))
        same("foreign row unbound",sql(ROLE+call(5,row=S)),"false:null")
        sql(cache(R,Q))
        same("wrong-project cache unbound",sql(ROLE+call(6)),"false:null")
        sql(cache(R))
        sql(f"update reflexion_learning_log set evidence_match_score=1 where id='{R}'")
        same("scored row unbound",sql(ROLE+call(7)),"false:null")
        sql(f"update reflexion_learning_log set evidence_match_score=null where id='{R}'")
        old=f"select replayed from complete_today_checkin_with_handoff('{A}','{op(8)}','{P}','{DAY}','completed','{identity(R)}',1,1,'MVP','{TITLE}')"
        same("legacy caller remains functional",sql(ROLE+old),"f")
        same("legacy replay cannot backfill",sql(ROLE+call(8)),"true:null")
        denied("mismatched action identity",ROLE+call(1,hash_="different"),"retry does not match")
        same("exact checked/bound receipt shape",sql("select count(*) filter(where binding_checked)||':'||count(recommendation_id)||':'||count(*) from today_checkin_receipts"),"7:3:8")
        before=sql(f"select execution_score from projects where id='{P}'")
        sql("""create function reject_binding() returns trigger language plpgsql as $$ begin
          if new.binding_checked then raise exception 'binding write failed'; end if; return new; end $$;
          create trigger reject_binding before update on today_checkin_receipts for each row execute function reject_binding()""")
        denied("binding failure rolls back whole operation",ROLE+call(9),"binding write failed")
        same("failed receipt not persisted",sql(f"select count(*) from today_checkin_receipts where operation_id='{op(9)}'"),"0")
        same("failed score not persisted",sql(f"select execution_score from projects where id='{P}'"),before)
        same("foreign score untouched",sql(f"select execution_score from projects where id='{Q}'"),"60")
    finally:
        for c in children:
            if c.poll() is None: c.kill();c.wait(timeout=5)
        if (data/"postmaster.pid").exists():
            cmd("pg_ctl","-D",str(data),"-m","immediate","-w","-t","10","stop",stdout=subprocess.DEVNULL)
