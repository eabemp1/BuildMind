#!/usr/bin/env python3
"""Disposable PostgreSQL mission lease/idempotency/ACL qualification; no remote database."""
import concurrent.futures as cf, json, os, pathlib, shutil, subprocess, tempfile, uuid
ROOT=pathlib.Path(__file__).resolve().parents[1]
U="aaaaaaaa-0000-4000-8000-000000000000"; V="bbbbbbbb-0000-4000-8000-000000000000"
P="aaaaaaaa-1111-4111-8111-111111111111"; Q="bbbbbbbb-1111-4111-8111-111111111111"; R="aaaaaaaa-2222-4222-8222-222222222222"
env={k:v for k,v in os.environ.items() if not k.startswith("PG")}
assert all(shutil.which(x) for x in ("initdb","pg_ctl","psql"))
req={"goal":"first_customers","channel":"linkedin","testOnly":True,"maxSpendMicros":0,"consent":True}
packet={"goal":"first_customers","channel":"linkedin","testOnly":True,"maxSpendMicros":0,"state":"ready_for_review","candidates":[]}
def ident(): return str(uuid.uuid4())
def j(v): return "'"+json.dumps(v).replace("'","''")+"'::jsonb"
def eq(label,actual,expected):
    assert actual==expected,(label,actual,expected)
    print("PASS",label,flush=True)
with tempfile.TemporaryDirectory(prefix="bm-work-mission-") as tmp:
    p=pathlib.Path(tmp); data=p/"data"; sock=p/"socket"; sock.mkdir()
    def run(*args,**kw): return subprocess.run(args,text=True,env=env,timeout=30,check=True,**kw)
    run("initdb","-D",str(data),"-U","qa_owner","-A","trust","--no-locale",stdout=subprocess.DEVNULL)
    base=["psql","-X","-qAt","-v","ON_ERROR_STOP=1","-h",str(sock),"-U","qa_owner","-d","postgres"]
    try:
        run("pg_ctl","-D",str(data),"-l",str(p/"pg.log"),"-o",f"-c listen_addresses='' -k {sock}","-w","-t","10","start",stdout=subprocess.DEVNULL)
        def sql(s):return run(*base,"-c",s,capture_output=True).stdout.strip()
        def service(s):return sql("set role service_role;"+s)
        def result(s):
            val=service(s)
            return json.loads(val) if val else None
        sql("""create role authenticated;create role anon;create role service_role bypassrls;
        create schema auth; create table auth.users(id uuid primary key);
        create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
        create table projects(id uuid primary key,user_id uuid references auth.users,name text,description text,problem text,target_users text,startup_stage text);
        create table user_behavior_state(user_id uuid,key text,value jsonb,primary key(user_id,key));
        grant usage on schema auth to authenticated,service_role;
        grant select on projects to authenticated;grant all on projects,user_behavior_state to service_role;""")
        run(*base,"-f",str(ROOT/"supabase/migrations/20270101040000_work_missions_test_foundation.sql"),stdout=subprocess.DEVNULL)
        sql(f"""insert into auth.users values('{U}'),('{V}');
         insert into projects values('{P}','{U}','Synthetic P','','Problem P','Audience P','Validation'),('{Q}','{V}','Synthetic Q','','Problem Q','Audience Q','Growth'),('{R}','{U}','Synthetic R','','Problem R','Audience R','Idea');
         insert into user_behavior_state values('{U}','test_mode','{{"on":true}}'),('{V}','test_mode','{{"on":true}}');""")
        def start(u=U,p=P,o=None,r=req):return result(f"select start_work_mission('{u}','{p}','{o or ident()}',{j(r)})")
        def claim(*users):return result("select claim_work_mission(array["+','.join("'"+x+"'" for x in users)+"]::uuid[])")
        def finish(c,p=packet,lease=None,owner=None,project=None):
            return service(f"select finish_work_mission('{owner or c['user_id']}','{project or c['project_id']}','{c['id']}',{c['revision']},'{lease or c['lease_token']}','{p['state']}',{j(p)})")
        def act(c,action,op=None,revision=None,user=None,project=None):
            return result(f"select act_work_mission('{user or c['user_id']}','{project or c['project_id']}','{c['id']}',{c['revision'] if revision is None else revision},'{op or ident()}','{action}')")
        eq("foreign project rejected",start(p=Q)["result"],"scope_unavailable")
        sql(f"update projects set description=repeat(\'x\',20000) where id=\'{R}\'")
        eq("oversized project snapshot fails closed",start(p=R)["result"],"scope_unavailable")
        sql(f"update projects set description=\'\' where id=\'{R}\'")
        eq("nonzero budget rejected",start(r={**req,"maxSpendMicros":1})["result"],"invalid")
        eq("unsupported goal rejected",start(r={**req,"goal":"prepare_raise"})["result"],"invalid")
        eq("no implicit consent",start(r={**req,"consent":False})["result"],"invalid")
        k=ident()
        with cf.ThreadPoolExecutor(max_workers=2) as pool:
            a=pool.submit(start,U,P,k);b=pool.submit(start,U,P,k)
            aa,bb=a.result(),b.result()
        eq("concurrent same operation is exactly one create/replay",sorted([aa["result"],bb["result"]]),["created","replayed"])
        row=aa["mission"];eq("idempotent mission identity",row["id"],bb["mission"]["id"])
        eq("same key contradictory project",start(p=R,o=k)["result"],"conflict")
        eq("second open mission globally for same owner blocked",start(p=R)["result"],"conflict")
        second=start(V,Q)["mission"]
        with cf.ThreadPoolExecutor(max_workers=2) as pool:
            a=pool.submit(claim,U,V);b=pool.submit(claim,U,V)
            claims=[a.result(),b.result()]
        eq("one global live lease on concurrent ticks",sum(v is not None for v in claims),1)
        c=next(v for v in claims if v is not None)
        eq("unapproved worker owner cannot claim",claim("cccccccc-0000-4000-8000-000000000000"),None)
        eq("wrong owner finish rejected",finish(c,owner=V if c["user_id"]==U else U),"stale")
        eq("wrong project finish rejected",finish(c,project=R),"stale")
        eq("wrong fence rejected",finish(c,lease=ident()),"stale")
        sql(f"update work_missions set lease_until=now()-interval '1 second' where id='{c['id']}'")
        newer=claim(c["user_id"]);eq("expired lease resumed same mission",newer["id"],c["id"])
        eq("new revision fences interrupted worker",newer["revision"],c["revision"]+1)
        eq("old worker cannot commit",finish(c),"stale")
        eq("new lease atomically saves packet",finish(newer),"saved")
        eq("same completion safe replay",finish(newer),"replayed")
        eq("wrong token cannot replay",finish(newer,lease=ident()),"stale")
        out=sql(f"select artifact->>'state' from work_missions where id='{c['id']}'")
        eq("one prepared packet",out,"ready_for_review")
        eq("review does not claim customer outcome",act(newer,"review",revision=newer["revision"]+1)["mission"]["state"],"reviewed")
        other=claim(U,V)
        eq("other owner still queued and claims independently",other["user_id"],V if c["user_id"]==U else U)
        op=ident()
        canceled=act(other,"cancel",op)
        eq("cancel running revokes lease",canceled["mission"]["state"],"canceled")
        eq("cancel uses same operation idempotently",act(other,"cancel",op)["result"],"replayed")
        eq("worker cannot finish canceled job",finish(other),"stale")
        eq("no packet written after cancel",sql(f"select artifact is null from work_missions where id='{other['id']}'"),"t")
        fresh=start(U,P)["mission"];fenced=claim(U)
        sql(f"update projects set problem='Changed' where id='{P}'")
        eq("scope changed after claim cannot publish",finish(fenced),"scope_changed")
        eq("scope-change leaves no packet",sql(f"select artifact is null from work_missions where id='{fresh['id']}'"),"t")
        eq("scope change surfaces input needed",sql(f"select state from work_missions where id='{fresh['id']}'"),"needs_input")
        act(fenced,"cancel",revision=fenced["revision"]+1)
        sql(f"update user_behavior_state set value='{{\"on\":false}}' where user_id='{U}'")
        eq("test mode opt out blocks creation",start(U,P)["result"],"scope_unavailable")
        sql(f"update user_behavior_state set value='{{\"on\":true}}' where user_id='{U}'")
        interrupted=start(U,P)["mission"]
        for expected in (1,2,3):
            item=claim(U);eq("bounded retry attempt "+str(expected),item["attempts"],expected)
            sql(f"update work_missions set lease_until=now()-interval '1 second' where id='{item['id']}'")
        eq("retry cap stops abandoned job",claim(U),None)
        eq("retry cap reason",sql(f"select reason from work_missions where id='{interrupted['id']}'"),"interrupted")
        capped=interrupted.copy()
        capped["revision"]=int(sql(f"select revision from work_missions where id='{interrupted['id']}'"))
        act(capped,"cancel")
        expires=start(U,P)["mission"];running=claim(U)
        sql(f"update work_missions set expires_at=now()-interval '1 second' where id='{expires['id']}'")
        eq("hard mission deadline blocks finish",finish(running),"stale")
        sql(f"update work_missions set lease_until=now()-interval '1 second' where id='{expires['id']}'")
        eq("expired mission never claimed again",claim(U),None)
        eq("hard expiry terminal state",sql(f"select state from work_missions where id='{expires['id']}'"),"expired")
        opt=start(U,P)["mission"];running=claim(U)
        sql(f"update user_behavior_state set value={j({'on':False})} where user_id='{U}'")
        eq("test opt-out fences a running worker",finish(running),"scope_changed")
        eq("opt-out no packet",sql(f"select artifact is null from work_missions where id='{opt['id']}'"),"t")
        eq("owner can cancel after opt out",act(running,"cancel",revision=running["revision"]+1)["mission"]["state"],"canceled")
        eq("anonymous no select",sql("select has_table_privilege('anon','work_missions','select')"),"f")
        eq("authenticated no update",sql("select has_table_privilege('authenticated','work_missions','update')"),"f")
        eq("authenticated cannot read lease token",sql("select has_column_privilege('authenticated','work_missions','lease_token','select')"),"f")
        eq("authenticated cannot execute claim",sql("select has_function_privilege('authenticated','claim_work_mission(uuid[])','execute')"),"f")
        eq("anonymous cannot start",sql("select has_function_privilege('anon','start_work_mission(uuid,uuid,uuid,jsonb)','execute')"),"f")
        count=sql(f"set role authenticated;set request.jwt.claim.sub='{U}';select count(*) from work_missions where user_id='{V}'")
        eq("owner read cannot see other owner's mission",count,"0")
        own=sql(f"set role authenticated;set request.jwt.claim.sub='{U}';select count(*) from work_missions where user_id='{U}'")
        assert int(own)>0;print("PASS owner can read own scoped state",flush=True)
    finally:
        subprocess.run(["pg_ctl","-D",str(data),"-m","immediate","-w","stop"],env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=20)
