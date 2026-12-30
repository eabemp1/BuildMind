#!/usr/bin/env python3
"""Disposable native PostgreSQL starter PK concurrency qualification.
The starter uses a deterministic UUID derived server-side from exact owner,
project, normalized input and template version. Existing Work PK is the
atomic arbiter; no migration or new unique index is needed."""
import os,pathlib,shutil,subprocess,tempfile,time,select
ROOT=pathlib.Path(__file__).resolve().parents[1]
U="aaaaaaaa-0000-4000-8000-000000000000"
P="aaaaaaaa-1111-4111-8111-111111111111"
W="aaaaaaaa-bbbb-8ccc-8ddd-eeeeeeeeeeee"
env={k:v for k,v in os.environ.items() if not k.startswith("PG")}
assert all(shutil.which(x) for x in ("initdb","pg_ctl","psql")), "Native PostgreSQL unavailable"
with tempfile.TemporaryDirectory(prefix="bm-interview-starter-") as tmp:
    p=pathlib.Path(tmp);data=p/"data";sock=p/"socket";sock.mkdir()
    def run(*args,**kw):return subprocess.run(args,text=True,env=env,timeout=25,check=True,**kw)
    run("initdb","-D",str(data),"-U","qa_owner","-A","trust","--no-locale",stdout=subprocess.DEVNULL)
    base=["psql","-X","-qAt","-v","ON_ERROR_STOP=1","-v","VERBOSITY=verbose","-h",str(sock),"-U","qa_owner","-d","postgres"]
    try:
        run("pg_ctl","-D",str(data),"-l",str(p/"pg.log"),"-o",f"-c listen_addresses='' -k {sock}","-w","-t","10","start",stdout=subprocess.DEVNULL)
        def sql(s):return run(*base,"-c",s,capture_output=True).stdout.strip()
        def eq(label,x,y):assert x==y,(label,x,y);print("PASS",label,flush=True)
        sql("""create role authenticated;create schema auth;create table auth.users(id uuid primary key);
          create function auth.uid() returns uuid language sql stable as $$select null::uuid$$;
          create table projects(id uuid primary key,user_id uuid);""")
        run(*base,"-f",str(ROOT/"supabase/migrations/20261101010000_work_items.sql"),stdout=subprocess.DEVNULL)
        sql(f"insert into auth.users values('{U}');insert into projects values('{P}','{U}')")
        insert=f"""insert into work_items(id,user_id,project_id,kind,title,inputs,payload,status) values('{W}','{U}','{P}','survey','Customer interview guide','{{"audience":"Founders","learn":"Workflow"}}','{{"title":"Customer interview guide"}}','draft') returning id"""
        first=subprocess.Popen(base,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,env=env,bufsize=1)
        second=None
        try:
            first.stdin.write("begin;"+insert+";\n");first.stdin.flush()
            eq("initial row responds before timeout",bool(select.select([first.stdout],[],[],10)[0]),True)
            eq("initial guide insert",first.stdout.readline().strip(),W)
            second=subprocess.Popen(base+["-c",insert],stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,env={**env,"PGAPPNAME":"interview_duplicate"})
            deadline=time.monotonic()+8;waiting=False
            while time.monotonic()<deadline:
                if sql("select count(*) from pg_stat_activity where application_name='interview_duplicate' and wait_event_type='Lock'")=="1":waiting=True;break
                if second.poll() is not None:break
                time.sleep(.05)
            eq("duplicate waits on uncommitted primary key",waiting,True)
            first.stdin.write("commit;\n\\q\n");first.stdin.flush();first.wait(timeout=10)
            out,err=second.communicate(timeout=10);eq("duplicate returns unique violation",second.returncode!=0 and "23505" in err,True)
        finally:
            for proc in (first,second):
                if proc and proc.poll() is None:proc.kill();proc.wait()
        eq("one saved row, no evidence or note",sql(f"select count(*) from work_items where id='{W}' and user_id='{U}' and project_id='{P}' and kind='survey' and status='draft' and note is null"),"1")
        eq("exact private guide inputs",sql(f"select (inputs->>'audience')||'|'||(inputs->>'learn') from work_items where id='{W}'"),"Founders|Workflow")
        eq("no duplicate anywhere",sql("select count(*) from work_items"),"1")
    finally:
        subprocess.run(["pg_ctl","-D",str(data),"-m","immediate","-w","stop"],env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=20)
