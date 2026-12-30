#!/usr/bin/env python3
"""Disposable PG qualification of survey observation projection and receipt."""
import json, os, pathlib, shutil, subprocess, tempfile, time, select
ROOT=pathlib.Path(__file__).resolve().parents[1]
A="aaaaaaaa-0000-4000-8000-000000000000"
B="bbbbbbbb-0000-4000-8000-000000000000"
P="aaaaaaaa-1111-4111-8111-111111111111"
Q="bbbbbbbb-1111-4111-8111-111111111111"
W="aaaaaaaa-2222-4222-8222-222222222222"
E="aaaaaaaa-3333-4333-8333-333333333333"
F="bbbbbbbb-3333-4333-8333-333333333333"
rev="a"*64
payload=json.dumps({"title":"Survey","sections":[{"heading":"Questions","bullets":["What happened?"]}]})
env={k:v for k,v in os.environ.items() if not k.startswith("PG")}
assert all(shutil.which(x) for x in ("initdb","pg_ctl","psql")), "Native PostgreSQL unavailable"
with tempfile.TemporaryDirectory(prefix="bm-survey-receipt-") as tmp:
    p=pathlib.Path(tmp);data=p/"data";sock=p/"socket";sock.mkdir()
    def run(*args,**kw):return subprocess.run(args,text=True,env=env,timeout=25,check=True,**kw)
    run("initdb","-D",str(data),"-U","qa_owner","-A","trust","--no-locale",stdout=subprocess.DEVNULL)
    base=["psql","-X","-qAt","-v","ON_ERROR_STOP=1","-h",str(sock),"-U","qa_owner","-d","postgres"]
    try:
        run("pg_ctl","-D",str(data),"-l",str(p/"pg.log"),"-o",f"-c listen_addresses='' -k {sock}","-w","-t","10","start",stdout=subprocess.DEVNULL)
        def sql(s):return run(*base,"-c",s,capture_output=True).stdout.strip()
        def eq(label,actual,expected):
            assert actual==expected,(label,actual,expected)
            print("PASS",label,flush=True)
        def denied(label,s):
            r=subprocess.run(base+["-c",s],text=True,env=env,capture_output=True,timeout=15)
            eq(label,r.returncode!=0,True)
        def migration(name):run(*base,"-f",str(ROOT/"supabase"/"migrations"/name),stdout=subprocess.DEVNULL)
        sql("""create role anon;create role authenticated;create role service_role bypassrls;
          create schema auth;create table auth.users(id uuid primary key);
          create function auth.uid() returns uuid language sql stable as $$select null::uuid$$;
          grant usage on schema auth to authenticated,anon,service_role;
          create table projects(id uuid primary key,user_id uuid,name text,description text,problem text);
          create table user_behavior_state(user_id uuid,key text,value jsonb,primary key(user_id,key));
        """)
        for name in ("20261101010000_work_items.sql","20261116000000_customer_experiments.sql","20261117000000_experiment_loop.sql","20261230110000_survey_observation_receipts.sql"):
            migration(name)
        sql(f"""insert into auth.users values('{A}'),('{B}');
          insert into projects values('{P}','{A}','Live',null,null),('{Q}','{B}','Other',null,null);
          insert into user_behavior_state values('{A}','test_mode','{{"on":false}}');
          insert into work_items(id,user_id,project_id,kind,title,payload) values('{W}','{A}','{P}','survey','Survey','{payload}');
          insert into customer_experiments(id,user_id,project_id,goal) values('{E}','{A}','{P}','Test'),('{F}','{B}','{Q}','Other')""")
        def op(n):return f"aaaaaaaa-4444-4444-8444-{n:012d}"
        def call(n,kind="workaround_observed",prior=None,experiment=E,confirmed="true",permission="true",draft=payload,user=A,project=P):
            prior_sql=f"'{op(prior)}'" if prior else "null"
            return f"select save_survey_observation('{user}','{project}','{W}','{experiment}','{rev}','{draft}','{op(n)}',{prior_sql},'{kind}',{confirmed},{permission},'[\"Live\",null,null]')"
        service="set role service_role;"
        eq("explicit permission required",sql(service+call(1,permission="false")),"invalid")
        eq("confirmation required",sql(service+call(1,confirmed="false")),"invalid")
        eq("reject payment category",sql(service+call(1,kind="paid")),"invalid")
        eq("foreign experiment denied",sql(service+call(1,experiment=F)),"not_found")
        eq("stale saved draft denied",sql(service+call(1,draft="{}")),"not_found")
        eq("no rows on rejected inputs",sql("select count(*) from experiment_evidence"),"0")
        # Independently connected retry must wait for the first uncommitted
        # receipt instead of creating a second observation.
        first=subprocess.Popen(base,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,env=env,bufsize=1)
        second=None
        try:
            first.stdin.write("begin;"+service+call(1)+";\n");first.stdin.flush()
            eq("initial session responds before timeout",bool(select.select([first.stdout],[],[],10)[0]),True)
            eq("atomic save",first.stdout.readline().strip(),"created")
            second=subprocess.Popen(base+["-c",service+call(1)],stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,
                env={**env,"PGAPPNAME":"survey_duplicate_waiter"})
            deadline=time.monotonic()+8;waiting=False
            while time.monotonic()<deadline:
                if sql("select count(*) from pg_stat_activity where application_name='survey_duplicate_waiter' and wait_event_type='Lock'")=="1":
                    waiting=True;break
                if second.poll() is not None:break
                time.sleep(.05)
            eq("independent duplicate waits on receipt lock",waiting,True)
            first.stdin.write("commit;\n\\q\n");first.stdin.flush()
            first.wait(timeout=10)
            out,err=second.communicate(timeout=10)
            eq("duplicate process status",second.returncode,0)
            eq("concurrent duplicate returns original receipt",out.strip(),"replayed")
        finally:
            for proc in (first,second):
                if proc and proc.poll() is None: proc.kill();proc.wait()

        eq("replay",sql(service+call(1)),"replayed")
        eq("mismatched replay fails",sql(service+call(1,kind="inconclusive")),"conflict")
        eq("second root fails",sql(service+call(2)),"conflict")
        eq("one founder-reported observation",sql("select count(*) from experiment_evidence where kind='observation' and status='founder_report' and not synthetic"),"1")
        eq("correction",sql(service+call(2,kind="problem_not_reported",prior=1)),"created")
        eq("stale correction rejected",sql(service+call(3,kind="inconclusive",prior=1)),"conflict")
        eq("one active projection",sql("select count(*) from experiment_evidence"),"1")
        eq("audit history",sql("select count(*) from survey_observation_receipts"),"2")
        eq("prior evidence reference cleared",sql(f"select count(*) from survey_observation_receipts where operation_id='{op(1)}' and evidence_id is null"),"1")
        sql(f"update user_behavior_state set value='{{\"on\":true}}' where user_id='{A}'")
        eq("test mode holds write",sql(service+call(3,prior=2)),"inactive")
        sql(f"update user_behavior_state set value='{{\"on\":false}}' where user_id='{A}'")
        eq("withdrawal",sql(service+call(3,kind="withdrawn",prior=2)),"created")
        eq("replay after withdrawal",sql(service+call(1)),"replayed")
        eq("no evidence after withdrawal or replay",sql("select count(*) from experiment_evidence"),"0")
        eq("cannot revive withdrawn source",sql(service+call(4,prior=3)),"conflict")
        eq("three receipts retained",sql("select count(*) from survey_observation_receipts"),"3")
        denied("authenticated cannot execute writer","set role authenticated;"+call(5))
        denied("authenticated cannot read private receipt table","set role authenticated;select * from survey_observation_receipts")
        denied("service cannot directly insert receipt","set role service_role;insert into survey_observation_receipts(user_id) values(null)")
    finally:
        subprocess.run(["pg_ctl","-D",str(data),"-m","immediate","-w","stop"],env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=20)
