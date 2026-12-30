#!/usr/bin/env python3
"""Native disposable PostgreSQL tests: explicit skip identity, consent/arm/retry/opt-out."""
import json,os,pathlib,shutil,subprocess,tempfile,time
from datetime import date,timedelta
ROOT=pathlib.Path(__file__).resolve().parents[1]
project_type=os.environ.get("BM_RLL_PROJECT_TYPE","uuid")
assert project_type in ("uuid","text")
A="aaaaaaaa-0000-4000-8000-000000000000"
P="aaaaaaaa-1111-4111-8111-111111111111"
Q="bbbbbbbb-1111-4111-8111-111111111111"
assert all(shutil.which(x) for x in ("initdb","pg_ctl","psql"))
env={k:v for k,v in os.environ.items() if not k.startswith("PG")}
with tempfile.TemporaryDirectory(prefix="bm-skip-pilot-") as tmp:
    d=pathlib.Path(tmp);data=d/"data";sock=d/"socket";sock.mkdir()
    def run(*args,**kw):return subprocess.run(args,check=True,text=True,timeout=25,env=env,**kw)
    run("initdb","-D",str(data),"-U","qa_owner","-A","trust","--no-locale",stdout=subprocess.DEVNULL)
    base=["psql","-X","-qAt","-v","ON_ERROR_STOP=1","-h",str(sock),"-U","qa_owner","-d","postgres"]
    children=[]
    try:
        run("pg_ctl","-D",str(data),"-l",str(d/"pg.log"),"-o",f"-c listen_addresses='' -k {sock}","-w","-t","10","start",stdout=subprocess.DEVNULL)
        def sql(s):return run(*base,"-c",s,capture_output=True).stdout.strip()
        role="set role service_role;"
        def actual(s):return json.loads(sql(role+s))
        def equal(name,got,want):
            assert got==want,(name,got,want)
            print("PASS",name,flush=True)
        def denied(name,s,match):
            r=subprocess.run(base+["-c",s],env=env,text=True,capture_output=True,timeout=10)
            equal(name,r.returncode!=0 and match in r.stderr,True)
        def parity(u):return sql(f"select mod(hashtextextended('{u}:recovery-skip-pilot-v1',0),2)=0")=="t"
        B=next(u for u in [f"bbbbbbbb-0000-4000-8000-{n:012d}" for n in range(1,20)] if parity(u)!=parity(A))
        sql(f"""
        create role service_role bypassrls;create role authenticated;create role anon;create schema auth;
        create table auth.users(id uuid primary key);insert into auth.users values('{A}'),('{B}');
        create table projects(id uuid primary key,user_id uuid,momentum_score int default 50);
        insert into projects(id,user_id) values('{P}','{A}'),('{Q}','{B}');
        create table user_behavior_state(user_id uuid,key text,value jsonb,primary key(user_id,key));
        create table reflexion_learning_log(id uuid primary key,user_id uuid,project_id {project_type},action_shown text,evidence_match_score numeric);
        create table founder_context(user_id uuid primary key);
        grant select,update on projects,user_behavior_state,reflexion_learning_log to service_role;
        """)
        run(*base,"-f",str(ROOT/"supabase/migrations/20261228233000_founder_receipt_prerequisites.sql"),stdout=subprocess.DEVNULL)
        for f in ("20261210000000_today_checkin_receipts.sql","20261211160000_today_reflection_handoff.sql","20261229000100_today_checkin_binding.sql","20261230111500_recovery_skip_pilot.sql"):
            run(*base,"-f",str(ROOT/"supabase/migrations"/f),stdout=subprocess.DEVNULL)
        today=date.fromisoformat(sql("select current_date"))
        days=[(today-timedelta(days=1)).isoformat(),today.isoformat()]
        def r(n):return f"aaaaaaaa-7777-4777-8777-{n:012d}"
        def op(n):return f"aaaaaaaa-8888-4888-8888-{n:012d}"
        def cache(user,project,day,rec,title="Exact action"):
            payload=json.dumps({"projectId":project,"date":day,"stage":"Idea","data":{"action":title,"log_row_id":rec,"intelligence":{"recommendation_id":rec}}})
            sql(f"insert into user_behavior_state values('{user}','today_action_cache','{payload}'::jsonb) on conflict(user_id,key) do update set value=excluded.value")
        def seed(user,project,day,rec):
            sql(f"insert into reflexion_learning_log(id,user_id,project_id,action_shown,recommendation_shown_at,evidence_match_score) values('{rec}','{user}','{project}','Exact action',now(),null)")
            cache(user,project,day,rec)
        def enroll(user=A,project=P,consent="true"):return f"select enroll_recovery_skip_pilot('{user}','{project}',{consent})"
        def skip(user,project,day,rec,operation,reason="time",title="Exact action"):
            return f"select record_recovery_pilot_skip('{user}','{project}','{operation}','{day}','{title}','Idea','{rec}','{'a'*64}','{reason}')"
        def choice(user,project,v):return f"select set_recovery_skip_pilot_choice('{user}','{project}','{v}')"
        if project_type=="text":
            actual(enroll());seed(A,P,days[0],r(90))
            denied("legacy TEXT pilot mismatch reproduced",role+skip(A,P,days[0],r(90),op(90)),"operator does not exist: text = uuid")
            equal("legacy pilot failure persisted no receipt",sql("select count(*) from recovery_skip_pilot_receipts"),"0")
            sql(f"delete from recovery_skip_pilot_enrollments where user_id='{A}';delete from reflexion_learning_log where id='{r(90)}'")
        run(*base,"-f",str(ROOT/"supabase/migrations/20261230131000_founder_receipt_project_id_compat.sql"),stdout=subprocess.DEVNULL)
        equal("recommendation column type unchanged",sql("select data_type from information_schema.columns where table_name='reflexion_learning_log' and column_name='project_id'"),project_type)
        denied("consent required",role+enroll(consent="false"),"Explicit consent")
        denied("foreign project enrollment",role+enroll(project=Q),"Unknown project")
        equal("consent makes no assignment",actual(enroll())["arm"],None)
        equal("consent replay same state",actual(enroll())["project_id"],P)
        seed(A,P,days[0],r(1))
        denied("forged display",role+skip(A,P,days[0],r(1),op(1),title="Unshown action"),"Displayed action")
        equal("no receipt after forged display",sql("select count(*) from recovery_skip_pilot_receipts"),"0")
        sql(f"update reflexion_learning_log set project_id='{Q}' where id='{r(1)}'")
        denied("same owner recommendation from wrong project",role+skip(A,P,days[0],r(1),op(1)),"Recommendation is not current")
        if project_type=="text":
            sql(f"update reflexion_learning_log set project_id='legacy-non-uuid' where id='{r(1)}'")
            denied("malformed legacy project text fails closed",role+skip(A,P,days[0],r(1),op(1)),"Recommendation is not current")
        sql(f"update reflexion_learning_log set project_id='{P}' where id='{r(1)}'")
        # Independent sessions must serialize exact skip save/replay.
        first=skip(A,P,days[0],r(1),op(1))
        writer=subprocess.Popen(base+["-c","begin;"+role+first+";select pg_sleep(2);commit;"],text=True,env={**env,"PGAPPNAME":"skip-first"},stdout=subprocess.PIPE,stderr=subprocess.PIPE);children.append(writer)
        end=time.monotonic()+6
        while time.monotonic()<end and sql("select count(*) from pg_stat_activity where application_name='skip-first' and wait_event='PgSleep'")!="1":time.sleep(.04)
        duplicate=subprocess.Popen(base+["-c",role+first],text=True,env={**env,"PGAPPNAME":"skip-second"},stdout=subprocess.PIPE,stderr=subprocess.PIPE);children.append(duplicate)
        blocked=False;end=time.monotonic()+3
        while time.monotonic()<end:
            if sql("select count(*) from pg_stat_activity where application_name='skip-second' and cardinality(pg_blocking_pids(pid))>0")=="1":blocked=True;break
            time.sleep(.04)
        equal("independent duplicate waits",blocked,True)
        for child in (writer,duplicate):
            stdout,stderr=child.communicate(timeout=12);equal("transaction success",child.returncode,0)
            row=json.loads(stdout.strip().splitlines()[0]);equal("first day no allocation",row["enrollment"]["arm"],None)
        equal("one receipt only",sql("select count(*) from recovery_skip_pilot_receipts"),"1")
        equal("cross-device same day replay",actual(skip(A,P,days[0],r(1),op(7)))["replayed"],True)
        denied("reason changed on replay",role+skip(A,P,days[0],r(1),op(8),reason="contacts"),"retry differs")
        cache(A,P,days[1],r(1))
        denied("same recommendation is never repeated across days",role+skip(A,P,days[1],r(1),op(9)),"already has a skip")
        seed(A,P,days[1],r(2))
        sql(f"insert into today_checkin_receipts(user_id,project_id,day_key,outcome,operation_id,action_identity) values('{A}','{P}','{days[1]}','completed','{op(99)}','fixture')")
        denied("no skip after confirmed work",role+skip(A,P,days[1],r(2),op(2)),"already confirmed today")
        sql("delete from today_checkin_receipts")
        armA=actual(skip(A,P,days[1],r(2),op(2),reason="contacts"))["enrollment"]
        equal("second distinct day immutable assignment",armA["arm"],"offer" if parity(A) else "holdout")
        equal("assigned offer reason",armA["offer_reason"],"contacts")
        equal("same exact retry stable arm",actual(skip(A,P,days[1],r(2),op(2),reason="contacts"))["enrollment"]["arm"],armA["arm"])
        denied("never enroll another project",role+enroll(project=Q),"Unknown project")
        actual(enroll(B,Q))
        seed(B,Q,days[0],r(3));actual(skip(B,Q,days[0],r(3),op(3)))
        seed(B,Q,days[1],r(4));armB=actual(skip(B,Q,days[1],r(4),op(4)))["enrollment"]
        equal("deterministic holdout and offer both exercised",set([armA["arm"],armB["arm"]]),{"offer","holdout"})
        offerUser,offerProject=(A,P) if armA["arm"]=="offer" else (B,Q)
        holdUser,holdProject=(B,Q) if armA["arm"]=="offer" else (A,P)
        denied("holdout cannot dismiss nonexistent offer",role+choice(holdUser,holdProject,"dismiss"),"Invalid pilot choice")
        dismiss=actual(choice(offerUser,offerProject,"dismiss"))["dismissed_at"]
        equal("dismissal replay stable",actual(choice(offerUser,offerProject,"dismiss"))["dismissed_at"],dismiss)
        withdrawn=actual(choice(A,P,"withdraw"))["withdrawn_at"]
        equal("withdraw stable",actual(choice(A,P,"withdraw"))["withdrawn_at"],withdrawn)
        denied("opted out cannot record",role+skip(A,P,days[1],r(2),op(2),reason="contacts"),"Consent not active")
        denied("opted out cannot reassign",role+enroll(),"already assigned")
        equal("no core checkin or score changes",sql("select (select count(*) from today_checkin_receipts)||':'||(select sum(momentum_score) from projects)"),"0:100")
        denied("authenticated cannot directly read pilot", "set role authenticated;select * from recovery_skip_pilot_receipts", "permission denied")
        denied("anon cannot invoke pilot","set role anon;"+enroll(),"permission denied")
    finally:
        for c in children:
            if c.poll() is None:c.kill();c.wait()
        subprocess.run(["pg_ctl","-D",str(data),"-m","immediate","-w","stop"],env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=20)
