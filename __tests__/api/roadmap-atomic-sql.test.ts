import {afterAll,beforeAll,beforeEach,describe,expect,it} from "vitest";
import {readFileSync} from "node:fs";
import {PGlite} from "@electric-sql/pglite";
const A="aaaaaaaa-0000-4000-8000-000000000001",B="bbbbbbbb-0000-4000-8000-000000000002";
const P="11111111-0000-4000-8000-000000000001",Q="22222222-0000-4000-8000-000000000002";
const M="33333333-0000-4000-8000-000000000001",T="44444444-0000-4000-8000-000000000001";
const ver="2027-01-01T00:00:00Z";
const context={title:null,name:null,description:null,target_users:null,problem:null};
const stages=["Idea","Validation","MVP","Launch","Growth","Revenue"];
const plan=()=>stages.map((milestone,i)=>({milestone,tasks:i===3?["Ask one founder","Record result"]:i===4?["Test one channel"]:[],difficulty:3,estimated_days:10,estimate_is_provisional:true}));
describe.each(["timestamp","timestamptz"])("atomic owner-bound roadmap SQL with %s (isolated PGlite)",(timestampType)=>{
  let db:PGlite;
  const call=(owner=A,project=P,stage="Launch",version:string|null=ver,rows:unknown=plan(),snapshot:unknown=context)=>db.query<{result:any}>("select public.fill_project_roadmap($1,$2,$3,$4,$5::jsonb,$6::jsonb) as result",[owner,project,version,stage,JSON.stringify(snapshot),JSON.stringify(rows)]).then(x=>x.rows[0].result);
  const state=async()=>JSON.stringify([(await db.query("select * from public.milestones order by id")).rows,(await db.query("select * from public.tasks order by id")).rows]);
  beforeAll(async()=>{
    db=new PGlite();
    await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin;
      create schema auth; create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid$$;
      grant usage on schema auth to anon,authenticated; grant execute on function auth.uid() to anon,authenticated;
      alter default privileges in schema public grant execute on functions to anon,authenticated,service_role;
      create table public.projects(id uuid primary key,user_id uuid not null,startup_stage text,updated_at ${timestampType},title text,name text,description text,target_users text,problem text);
      create table public.milestones(id uuid primary key default gen_random_uuid(),project_id uuid not null references public.projects(id) on delete cascade,user_id uuid,title text,stage text,order_index int,status text,is_completed boolean,completed_at timestamptz);
      create table public.tasks(id uuid primary key default gen_random_uuid(),milestone_id uuid references public.milestones(id) on delete cascade,user_id uuid,title text,status text,is_completed boolean,notes text,completed_at timestamptz);
      alter table public.projects enable row level security;
      create policy old_projects_own on public.projects for all to authenticated using(auth.uid()=user_id) with check(auth.uid()=user_id);
      create policy old_milestones_own on public.milestones for all to authenticated using(auth.uid()=user_id) with check(auth.uid()=user_id);
      create policy old_tasks_own on public.tasks for all to authenticated using(auth.uid()=user_id) with check(auth.uid()=user_id);
      grant select,insert,update,delete on public.projects,public.milestones,public.tasks to authenticated;`);
    const sql=readFileSync("supabase/migrations/20270101030000_atomic_roadmap_fill.sql","utf8");
    await db.exec(sql);await db.exec(sql); // additive reapply
  },30000);
  afterAll(async()=>{await db.close();});
  beforeEach(async()=>{
    await db.exec("truncate public.projects cascade");
    await db.query("insert into public.projects(id,user_id,startup_stage,updated_at) values($1,$3,'Launch',$5),($2,$4,'Idea',$5)",[P,Q,A,B,ver]);
    await db.query("insert into public.milestones(id,project_id,user_id,title,stage,status,is_completed) values($1,$2,$3,'Founder evidence','Launch','pending',false)",[M,P,A]);
    await db.query("insert into public.tasks(id,milestone_id,user_id,title,status,is_completed,notes,completed_at) values($1,$2,$3,'Actual completed work','completed',true,'Evidence from user',$4)",[T,M,A,ver]);
  });
  it("grants only service role, fails foreign and stale projects with zero writes",async()=>{
    const p=await db.query("select has_function_privilege('anon','public.fill_project_roadmap(uuid,uuid,timestamptz,text,jsonb,jsonb)','execute') a,has_function_privilege('authenticated','public.fill_project_roadmap(uuid,uuid,timestamptz,text,jsonb,jsonb)','execute') b,has_function_privilege('service_role','public.fill_project_roadmap(uuid,uuid,timestamptz,text,jsonb,jsonb)','execute') c");
    expect(p.rows[0]).toEqual({a:false,b:false,c:true});const before=await state();
    expect(await call(B,P)).toEqual({status:"not_found"});expect(await call(A,Q)).toEqual({status:"not_found"});expect(await call(A,P,"Growth")).toEqual({status:"stale"});expect(await call(A,P,"Launch","2026-12-31T00:00:00Z")).toEqual({status:"stale"});expect(await state()).toBe(before);
  });
  it("rejects a changed canonical project context even when legacy updated_at did not bump, including a non-UTC client session",async()=>{
    const before=await state();await db.query("update public.projects set description='Changed founding problem' where id=$1",[P]);
    await db.exec("set timezone='America/New_York'");
    try{expect(await call()).toEqual({status:"stale"});expect(await state()).toBe(before);
      expect(await call(A,P,"Launch",ver,plan(),{...context,description:"Changed founding problem"})).toEqual({status:"filled",milestones_added:5,tasks_added:1});
    }finally{await db.exec("set timezone='UTC'");}
  });
  it("preserves completed work and custom evidence, fills only empty current/next stage, retries idempotently",async()=>{
    expect(await call()).toEqual({status:"filled",milestones_added:5,tasks_added:1});
    const existing=await db.query("select id,title,notes,status,is_completed,completed_at from public.tasks where id=$1",[T]);expect(existing.rows[0]).toMatchObject({id:T,title:"Actual completed work",notes:"Evidence from user",status:"completed",is_completed:true});
    const added=await db.query("select t.title,t.priority,m.stage,m.status from public.tasks t join public.milestones m on m.id=t.milestone_id where t.id<>$1",[T]);expect(added.rows).toEqual([{title:"Test one channel",priority:11,stage:"Growth",status:"pending"}]);
    const before=await state();expect(await call()).toEqual({status:"unchanged",milestones_added:0,tasks_added:0});expect(await state()).toBe(before);
  });
  it("never adds a task to a founder-abandoned or unknown-status milestone",async()=>{
    await db.exec("truncate public.milestones cascade");
    await db.query("insert into public.milestones(id,project_id,user_id,title,stage,status,is_completed) values($1,$2,$3,'Abandoned goal','Launch','abandoned',false)",[M,P,A]);
    await db.query("insert into public.milestones(project_id,user_id,title,stage,status,is_completed) values($1,$2,'Unknown','Growth',null,false)",[P,A]);
    expect(await call()).toEqual({status:"filled",milestones_added:4,tasks_added:0});
    expect((await db.query("select count(*)::int as n from public.tasks")).rows[0]).toEqual({n:0});
  });
  it("starts an empty roadmap once without inventing historical completion or future tasks",async()=>{
    await db.exec("truncate public.milestones cascade");
    expect(await call()).toEqual({status:"filled",milestones_added:6,tasks_added:3});
    const rows=await db.query("select stage,status,is_completed,started_at from public.milestones order by order_index");
    expect(rows.rows.length).toBe(6);expect(rows.rows.every((r:any)=>r.status==="pending"&&r.is_completed===false)).toBe(true);expect(rows.rows.filter((r:any)=>r.started_at!==null).map((r:any)=>r.stage)).toEqual(["Launch"]);
    const tasks=await db.query("select t.priority,m.stage from public.tasks t join public.milestones m on m.id=t.milestone_id order by priority");expect(tasks.rows).toEqual([{priority:1,stage:"Launch"},{priority:2,stage:"Launch"},{priority:11,stage:"Growth"}]);
  });
  it("holds conflicting ownership and ambiguous stages rather than modifying any rows",async()=>{
    await db.query("insert into public.milestones(project_id,user_id,title,stage,status) values($1,$2,'Foreign','Growth','pending')",[P,B]);let before=await state();expect(await call()).toEqual({status:"conflict"});expect(await state()).toBe(before);
    await db.query("delete from public.milestones where user_id=$1",[B]);await db.query("insert into public.milestones(project_id,user_id,title,stage,status) values($1,$2,'Duplicate','launch','pending')",[P,A]);before=await state();expect(await call()).toEqual({status:"conflict"});expect(await state()).toBe(before);
  });
  it("rolls back every new milestone when a later task insert fails",async()=>{
    const before=await state();
    await db.exec("create function public.fail_fixture_task() returns trigger language plpgsql as $$begin raise exception 'intentional fixture failure';end$$; create trigger fail_task before insert on public.tasks for each row execute function public.fail_fixture_task()");
    try{await expect(call()).rejects.toThrow();expect(await state()).toBe(before);}
    finally{await db.exec("drop trigger fail_task on public.tasks; drop function public.fail_fixture_task()");}
    expect(await call()).toEqual({status:"filled",milestones_added:5,tasks_added:1});
  });
  it("restricts direct browser writes to owned parent, retaining standalone owned tasks",async()=>{
    // Emulate an existing permissive RLS policy that only checked row user_id.
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[B]);await db.exec("set role authenticated");
    try {
      expect((await db.query("select id from public.milestones where id=$1",[M])).rows).toEqual([]);
      await expect(db.query("insert into public.milestones(project_id,user_id,title,stage,status) values($1,$2,'Injection','Growth','pending')",[P,B])).rejects.toThrow();
      await expect(db.query("insert into public.tasks(milestone_id,user_id,title,status) values($1,$2,'Injection','pending')",[M,B])).rejects.toThrow();
      const own=await db.query<{id:string}>("insert into public.milestones(project_id,user_id,title,stage,status) values($1,$2,'Own','Idea','pending') returning id",[Q,B]);expect(own.rows.length).toBe(1);
      const task=await db.query<{id:string}>("insert into public.tasks(milestone_id,user_id,title,status) values($1,$2,'Own task','pending') returning id",[own.rows[0].id,B]);expect(task.rows.length).toBe(1);
      await expect(db.query("update public.tasks set milestone_id=$1 where id=$2",[M,task.rows[0].id])).rejects.toThrow();
      const standalone=await db.query("insert into public.tasks(milestone_id,user_id,title,status) values(null,$1,'Standalone','pending') returning id",[B]);expect(standalone.rows.length).toBe(1);
    } finally {await db.exec("reset role");}
  });
  it("rejects malformed payloads and out-of-scope tasks before writing",async()=>{
    const before=await state();
    const bad=plan();bad[0].tasks=["Past stage task"];await expect(call(A,P,"Launch",ver,bad)).rejects.toThrow();
    const duplicate=plan();duplicate[3].tasks=["same","Same"];await expect(call(A,P,"Launch",ver,duplicate)).rejects.toThrow();
    await expect(call(A,P,"Launch",ver,[])).rejects.toThrow();expect(await state()).toBe(before);
  });
});
