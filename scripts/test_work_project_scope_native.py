#!/usr/bin/env python3
"""Disposable Postgres verification of Work's conditional-update predicates.
The route supplies owner/project/kind/revision filters via PostgREST. This
executes equivalent SQL against the actual Work table migration; no live DB.
"""
import os, pathlib, shutil, subprocess, tempfile, time, select
ROOT=pathlib.Path(__file__).resolve().parents[1]
U="aaaaaaaa-0000-4000-8000-000000000000"
V="bbbbbbbb-0000-4000-8000-000000000000"
P="aaaaaaaa-1111-4111-8111-111111111111"
Q="bbbbbbbb-1111-4111-8111-111111111111"
R="aaaaaaaa-2222-4222-8222-222222222222"
W="aaaaaaaa-3333-4333-8333-333333333333"
T="2026-12-30T10:00:00Z"
env={k:v for k,v in os.environ.items() if not k.startswith("PG")}
assert all(shutil.which(x) for x in ("initdb","pg_ctl","psql"))
with tempfile.TemporaryDirectory(prefix="bm-work-scope-") as tmp:
    p=pathlib.Path(tmp);data=p/"data";sock=p/"socket";sock.mkdir()
    def run(*args,**kw):return subprocess.run(args,text=True,env=env,timeout=25,check=True,**kw)
    run("initdb","-D",str(data),"-U","qa_owner","-A","trust","--no-locale",stdout=subprocess.DEVNULL)
    base=["psql","-X","-qAt","-v","ON_ERROR_STOP=1","-h",str(sock),"-U","qa_owner","-d","postgres"]
    try:
        run("pg_ctl","-D",str(data),"-l",str(p/"pg.log"),"-o",f"-c listen_addresses='' -k {sock}","-w","-t","10","start",stdout=subprocess.DEVNULL)
        def sql(s):return run(*base,"-c",s,capture_output=True).stdout.strip()
        def eq(label,actual,expected):assert actual==expected,(label,actual,expected);print("PASS",label,flush=True)
        sql("""create role authenticated;create schema auth;create table auth.users(id uuid primary key);
          create function auth.uid() returns uuid language sql stable as $$select null::uuid$$;
          create table projects(id uuid primary key,user_id uuid);
        """)
        run(*base,"-f",str(ROOT/"supabase/migrations/20261101010000_work_items.sql"),stdout=subprocess.DEVNULL)
        sql(f"""insert into auth.users values('{U}'),('{V}');
          insert into projects values('{P}','{U}'),('{Q}','{V}'),('{R}','{U}');
          insert into work_items(id,user_id,project_id,kind,title,updated_at,note) values('{W}','{U}','{P}','survey','original','{T}','preserve note')""")
        def update(owner=U,project=P,kind="survey",stamp=T,title="regenerated"):
            return f"""update work_items set title='{title}',updated_at='2026-12-30T11:00:00Z' where id='{W}' and user_id='{owner}' and project_id='{project}' and kind='{kind}' and updated_at='{stamp}' returning id"""
        for label,stmt in [("foreign owner",update(owner=V)),("foreign project",update(project=Q)),("different owned project",update(project=R)),("wrong kind",update(kind="faq")),("stale row revision",update(stamp="2026-12-30T09:00:00Z"))]:
            eq(label+" no row updated",sql(stmt),"")
        eq("rejections did not mutate saved artifact",sql(f"select title from work_items where id='{W}'"),"original")
        first=subprocess.Popen(base,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,env=env,bufsize=1)
        second=None
        try:
            first.stdin.write("begin;"+update()+";\n");first.stdin.flush()
            eq("valid revision response before timeout",bool(select.select([first.stdout],[],[],10)[0]),True)
            eq("exact valid row updated",first.stdout.readline().strip(),W)
            second=subprocess.Popen(base+["-c",update(title="stale second draft")],stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,env={**env,"PGAPPNAME":"work_stale_update"})
            deadline=time.monotonic()+8;waiting=False
            while time.monotonic()<deadline:
                if sql("select count(*) from pg_stat_activity where application_name='work_stale_update' and wait_event_type='Lock'")=="1":waiting=True;break
                if second.poll() is not None:break
                time.sleep(.05)
            eq("independent stale writer waits for original row",waiting,True)
            first.stdin.write("commit;\n\\q\n");first.stdin.flush();first.wait(timeout=10)
            out,err=second.communicate(timeout=10);eq("stale process status",second.returncode,0);eq("stale concurrent revision updates no row",out.strip(),"")
        finally:
            for proc in (first,second):
                if proc and proc.poll() is None:proc.kill();proc.wait()
        eq("only intended title preserved",sql("select title from work_items"),"regenerated")
        eq("immutable scope and note preserved",sql("select user_id||'|'||project_id||'|'||kind||'|'||note from work_items"),f"{U}|{P}|survey|preserve note")
        eq("no duplicate artifact",sql("select count(*) from work_items"),"1")
    finally:
        subprocess.run(["pg_ctl","-D",str(data),"-m","immediate","-w","stop"],env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=20)
