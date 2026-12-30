#!/usr/bin/env python3
"""Disposable PostgreSQL checks for the additive contact event vocabulary."""
import json, os, pathlib, shutil, subprocess, tempfile
ROOT = pathlib.Path(__file__).resolve().parents[1]
A="aaaaaaaa-0000-4000-8000-000000000000"
B="bbbbbbbb-0000-4000-8000-000000000000"
E="aaaaaaaa-1111-4111-8111-111111111111"
assert all(shutil.which(x) for x in ("initdb","pg_ctl","psql")), "Native PostgreSQL tools unavailable"
env={k:v for k,v in os.environ.items() if not k.startswith("PG")}
with tempfile.TemporaryDirectory(prefix="bm-contact-funnel-") as tmp:
    p=pathlib.Path(tmp); data=p/"data"; sock=p/"socket"; sock.mkdir()
    def run(*args, **kw): return subprocess.run(args,text=True,env=env,timeout=25,check=True,**kw)
    run("initdb","-D",str(data),"-U","qa_owner","-A","trust","--no-locale",stdout=subprocess.DEVNULL)
    base=["psql","-X","-qAt","-v","ON_ERROR_STOP=1","-h",str(sock),"-U","qa_owner","-d","postgres"]
    try:
        run("pg_ctl","-D",str(data),"-l",str(p/"pg.log"),"-o",f"-c listen_addresses='' -k {sock}","-w","-t","10","start",stdout=subprocess.DEVNULL)
        def sql(s): return run(*base,"-c",s,capture_output=True).stdout.strip()
        def equal(label, got, expected):
            assert got == expected, (label,got,expected)
            print("PASS",label,flush=True)
        def denied(label,s,error):
            x=subprocess.run(base+["-c",s],text=True,env=env,capture_output=True,timeout=10)
            equal(label,x.returncode!=0 and error in x.stderr,True)
        def migration(name): run(*base,"-f",str(ROOT/"supabase"/"migrations"/name),stdout=subprocess.DEVNULL)
        sql("""create role anon; create role authenticated; create role service_role bypassrls;
          create schema auth;
          create function auth.uid() returns uuid language sql stable as $$
            select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid
          $$;
          grant usage on schema auth to authenticated,anon,service_role;
        """)
        for name in ("20261116000000_customer_experiments.sql","20261117000000_experiment_loop.sql"):
            migration(name)
        sql(f"insert into customer_experiments(id,user_id,goal) values('{E}','{A}','Synthetic goal')")
        def insert(kind,key,owner=A,extra_cols="",extra_vals=""):
            return f"insert into experiment_events(experiment_id,user_id,who,kind,client_key{extra_cols}) values('{E}','{owner}','Fixture contact','{kind}','{key}'{extra_vals})"
        for kind in ("prepared","sent","replied","paid"):
            sql(insert(kind,kind))
        migration("20261230103000_experiment_contact_funnel.sql")
        migration("20261230103000_experiment_contact_funnel.sql")
        equal("old rows unchanged",sql("select count(*) from experiment_events"),"4")
        for kind in ("booked","interview_completed","refunded"):
            sql(insert(kind,kind))
        equal("new vocabulary",sql("select count(*) from experiment_events"),"7")
        denied("reject unknown outcome",insert("pretend_payment","invalid"),"experiment_events_kind_check")
        denied("duplicate retry key",insert("booked","booked"),"experiment_events_client_key_uq")
        original=sql("select id from experiment_events where client_key='booked'")
        sql(insert("replied","correction",extra_cols=",corrects_id",extra_vals=f",'{original}'"))
        denied("cannot correct one entry twice",insert("retracted","correction2",extra_cols=",corrects_id",extra_vals=f",'{original}'"),"experiment_events_corrects_uq")
        equal("audit history retained",sql("select count(*) from experiment_events"),"8")
        # Preserve the existing 20261117 owner-read and service-write policies.
        # These fixture grants model standard Supabase table privileges.
        sql("grant select,insert on experiment_events to authenticated,anon,service_role")
        equal("authenticated without identity RLS hidden",sql("set role authenticated;select count(*) from experiment_events"),"0")
        equal("authenticated owner RLS read",sql(f"set role authenticated;set request.jwt.claim.sub='{A}';select count(*) from experiment_events"),"8")
        equal("authenticated other owner RLS hidden",sql(f"set role authenticated;set request.jwt.claim.sub='{B}';select count(*) from experiment_events"),"0")
        equal("anon RLS hidden",sql("set role anon;select count(*) from experiment_events"),"0")
        denied("authenticated direct write denied","set role authenticated;"+insert("booked","direct"),"row-level security")
        equal("service role reads",sql("set role service_role;select count(*) from experiment_events"),"8")
        # Actual tracker schema and transactional draft/status bridge (same fixture only).
        P="aaaaaaaa-4444-4444-8444-444444444444"
        Q="bbbbbbbb-4444-4444-8444-444444444444"
        E2="aaaaaaaa-5555-4555-8555-555555555555"
        E="aaaaaaaa-7777-4777-8777-777777777777"
        sql(f"""
          create table auth.users(id uuid primary key);
          insert into auth.users values('{A}'),('{B}');
          create table projects(id uuid primary key,user_id uuid not null,name text,description text,problem text);
          insert into projects values('{P}','{A}','Fixture','Problem interviews','Problem'),('{Q}','{B}','Foreign','Foreign','Foreign');
          create table user_behavior_state(user_id uuid,key text,value jsonb,primary key(user_id,key));
          insert into user_behavior_state values('{A}','test_mode','{{"on":false}}'),('{B}','test_mode','{{"on":false}}');
          insert into customer_experiments(id,user_id,project_id,goal) values('{E}','{A}','{P}','Private contact funnel fixture');
        """)
        migration("20261101010000_work_items.sql")
        migration("20261101020000_conversation_people.sql")
        migration("20261101030000_conversation_insights_free_access.sql")
        migration("20261230130000_work_tracker_owner_write_acl.sql")
        migration("20261230105000_tracker_contact_receipt.sql")
        sql("grant select,update on projects,user_behavior_state,conversation_people,customer_experiments to service_role")
        person=lambda n:f"aaaaaaaa-6666-4666-8666-{n:012d}"
        for n in range(1,8):
            sql(f"insert into conversation_people(id,user_id,project_id,name) values('{person(n)}','{A}','{P}','Fixture {n}')")
        def act(n,kind=None,message=None,user=A,project=P,mode='{"on":false}',synthetic=False):
            status="null" if kind is None else "'"+kind+"'"
            msg="null" if message is None else "'"+message+"'"
            return """select save_tracker_activity('{}','{}','{}','["Fixture","Problem interviews","Problem"]'::jsonb,'{}'::jsonb,{},{},{},{},false,null)""".format(
                user,person(n),project,mode,str(synthetic).lower(),str(message is not None).lower(),msg,status)
        def call(*a,**kw):return json.loads(sql("set role service_role;"+act(*a,**kw)))
        for n in range(1,6):
            equal(f"draft {n} atomically recorded",call(n,message="Prepared text")["evidenceState"],"recorded")
        equal("draft edit same identity",call(1,message="Edited draft")["evidenceState"],"recorded")
        for n in (1,2):call(n,kind="sent")
        call(1,kind="sent");call(1,kind="replied");call(1,kind="booked")
        equal("exact explicit 5/2/1/1/0/0",sql(f"""select string_agg(kind||':'||n,',' order by kind) from (
          select kind,count(distinct conversation_person_id) n from experiment_events
          where experiment_id='{E}' and conversation_person_id is not null group by kind) q"""),"booked:1,prepared:5,replied:1,sent:2")
        equal("draft persisted",sql(f"select message from conversation_people where id='{person(1)}'"),"Edited draft")
        # Stable identity survives contact label change; no new prepared root.
        sql(f"update conversation_people set name='Edited label' where id='{person(1)}'")
        call(1,message="Another edit")
        equal("same stable contact only one draft",sql(f"select count(*) from experiment_events where conversation_person_id='{person(1)}' and kind='prepared'"),"1")
        denied("foreign contact cannot write","set role service_role;"+act(1,kind="booked",user=B),"Tracker project changed")
        denied("direct authenticated function denied","set role authenticated;"+act(1,kind="booked"),"permission denied")
        denied("stale test context fails closed","set role service_role;"+act(6,message="No write",mode='{"on":true}',synthetic=True),"Tracker test context changed")
        equal("stale context rollback",sql(f"select coalesce(message,'') from conversation_people where id='{person(6)}'"),"")
        sql(f"insert into customer_experiments(id,user_id,project_id,goal) values('{E2}','{A}','{P}','Another experiment')")
        equal("ambiguous active experiment unlinked",call(6,message="Saved but unlinked")["evidenceState"],"unlinked")
        equal("unlinked draft retained",sql(f"select message from conversation_people where id='{person(6)}'"),"Saved but unlinked")
        equal("ambiguous evidence never guessed",sql(f"select count(*) from experiment_events where conversation_person_id='{person(6)}'"),"0")
        equal("existing stable experiment unaffected by second",call(1,kind="done")["experimentId"],E)
        equal("talked not interview",sql(f"select count(*) from experiment_events where conversation_person_id='{person(1)}' and kind='interview_completed'"),"0")
        sql(f"update customer_experiments set status='archived' where id='{E2}'")
        # Independent concurrent saves serialize using the same contact advisory lock.
        import time
        env0={**env,"PGAPPNAME":"tracker-writer"}
        writer=subprocess.Popen(base+["-c","begin;set role service_role;"+act(7,message="First saved draft")+";select pg_sleep(2);commit;"],text=True,env=env0,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
        deadline=time.monotonic()+6
        while time.monotonic()<deadline and sql("select count(*) from pg_stat_activity where application_name='tracker-writer' and wait_event='PgSleep'")!="1":time.sleep(.05)
        second=subprocess.Popen(base+["-c","set role service_role;"+act(7,message="Second edit")],text=True,env={**env,"PGAPPNAME":"tracker-racer"},stdout=subprocess.PIPE,stderr=subprocess.PIPE)
        blocked=False; deadline=time.monotonic()+3
        while time.monotonic()<deadline:
            if sql("select count(*) from pg_stat_activity where application_name='tracker-racer' and cardinality(pg_blocking_pids(pid))>0")=="1":blocked=True;break
            time.sleep(.05)
        equal("concurrent tracker save waits",blocked,True)
        for child in (writer,second):
            out,err=child.communicate(timeout=10);equal("concurrent tracker save success",child.returncode,0)
        equal("concurrent edits create one draft receipt",sql(f"select count(*) from experiment_events where conversation_person_id='{person(7)}' and kind='prepared'"),"1")
        equal("last edit persists",sql(f"select message from conversation_people where id='{person(7)}'"),"Second edit")
        root=sql(f"select id from experiment_events where conversation_person_id='{person(7)}' and kind='prepared'")
        sql(f"""insert into experiment_events(experiment_id,user_id,who,kind,detail,client_key,synthetic,corrects_id,conversation_person_id)
          values('{E}','{A}','Fixture 7','retracted','Founder withdrew draft evidence','fixture-withdraw',false,'{root}','{person(7)}')""")
        equal("tracker replay respects prior correction",call(7,message="New edit")["evidenceState"],"reviewed")
        equal("no new root after explicit correction",sql(f"select count(*) from experiment_events where conversation_person_id='{person(7)}' and corrects_id is null"),"1")
    finally:
        subprocess.run(["pg_ctl","-D",str(data),"-m","immediate","-w","stop"],env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=20)
