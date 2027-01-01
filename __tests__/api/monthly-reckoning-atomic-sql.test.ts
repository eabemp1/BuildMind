import {afterAll,beforeAll,beforeEach,describe,expect,it} from "vitest";
import {PGlite} from "@electric-sql/pglite";
import {readFileSync} from "node:fs";
const A="aaaaaaaa-0000-4000-8000-000000000001",B="bbbbbbbb-0000-4000-8000-000000000002",P="11111111-0000-4000-8000-000000000001",Q="22222222-0000-4000-8000-000000000002",M="33333333-0000-4000-8000-000000000001";
describe.each(["timestamp","timestamptz"])("monthly reckoning isolated SQL with %s",(timestampType)=>{
 let db:PGlite,month:string;
 const detect=(owner=A,project=P,milestone=M)=>db.query<{r:any}>("select public.create_owned_monthly_reckoning($1,$2,$3,$4) r",[owner,project,milestone,month]).then(q=>q.rows[0].r);
 const resolve=(id:string,action="revive",owner=A,project=P)=>db.query<{r:any}>("select public.resolve_owned_monthly_reckoning($1,$2,$3,$4,$5) r",[owner,project,id,month,action]).then(q=>q.rows[0].r);
 const state=async()=>JSON.stringify([(await db.query("select * from public.milestones order by id")).rows,(await db.query("select * from public.monthly_reckonings order by id")).rows]);
 beforeAll(async()=>{
  db=new PGlite();
  await db.exec(`create role anon;create role authenticated;create role service_role;
    create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    alter default privileges in schema public grant execute on functions to anon,authenticated,service_role;
    create table public.projects(id uuid primary key,user_id uuid not null,startup_stage text,updated_at ${timestampType});
    create table public.milestones(id uuid primary key,project_id uuid references public.projects(id),user_id uuid,title text,stage text,status text,is_completed boolean,started_at timestamptz,created_at ${timestampType},updated_at ${timestampType},target_date date);
    create table public.tasks(id uuid primary key default gen_random_uuid(),milestone_id uuid references public.milestones(id),user_id uuid,is_completed boolean,completed_at timestamptz,updated_at ${timestampType});
  `);
  const sql=readFileSync("supabase/migrations/20270101030600_monthly_reckoning_integrity.sql","utf8");await db.exec(sql);await db.exec(sql);
  month=(await db.query<{m:string}>("select to_char(date_trunc('month',now() at time zone 'UTC'),'YYYY-MM-DD') m")).rows[0].m;
 },30000);
 afterAll(async()=>await db.close());
 beforeEach(async()=>{
  await db.exec("truncate auth.users,public.projects,public.milestones,public.tasks,public.monthly_reckonings cascade");
  await db.query("insert into auth.users values($1),($2)",[A,B]);await db.query("insert into public.projects values($1,$3,'Launch',now()),($2,$4,'Idea',now())",[P,Q,A,B]);
  await db.query("insert into public.milestones values($1,$2,$3,'Real goal','Launch','pending',false,now()-interval '30 days',now()-interval '30 days',now()-interval '30 days',current_date-10)",[M,P,A]);
 });
 it("denies foreign and missing rows; repeated detection returns exact same owned row",async()=>{
  const before=await state();expect(await detect(B,P)).toEqual({status:"not_found"});expect(await detect(A,Q)).toEqual({status:"not_found"});expect(await state()).toBe(before);
  const a=await detect();expect(a.status).toBe("created");expect(a.data.days_stale_at_detection).toBeGreaterThanOrEqual(30);const b=await detect();expect(b.status).toBe("existing");expect(b.data.id).toBe(a.data.id);
  const saved=await state();expect(await resolve(a.data.id,"kill",B,P)).toEqual({status:"not_found"});expect(await state()).toBe(saved);
 });
 it("service-only grants and poisoned legacy rows do not disclose another owner's review",async()=>{
  const grants=await db.query("select has_function_privilege('authenticated','public.create_owned_monthly_reckoning(uuid,uuid,uuid,date)','execute') a,has_function_privilege('anon','public.resolve_owned_monthly_reckoning(uuid,uuid,uuid,date,text)','execute') b,has_function_privilege('service_role','public.resolve_owned_monthly_reckoning(uuid,uuid,uuid,date,text)','execute') c,has_table_privilege('authenticated','public.monthly_reckonings','insert') d");
  expect(grants.rows[0]).toEqual({a:false,b:false,c:true,d:false});
  await db.query("insert into public.monthly_reckonings(user_id,project_id,milestone_id,month_start,milestone_title_snapshot,days_stale_at_detection) values($1,$2,$3,$4,'private',30)",[B,P,M,month]);
  const before=await state();expect(await detect()).toEqual({status:"conflict"});expect(await state()).toBe(before);
 });
 it("never flags an unstarted or future milestone, or one with fresh evidence",async()=>{
  await db.query("update public.milestones set started_at=null where id=$1",[M]);expect(await detect()).toEqual({status:"stale"});
  await db.query("update public.milestones set started_at=now()-interval '30 days',stage='Revenue' where id=$1",[M]);expect(await detect()).toEqual({status:"stale"});
  await db.query("update public.milestones set stage='Launch' where id=$1",[M]);await db.query("insert into public.tasks(milestone_id,user_id,is_completed,completed_at) values($1,$2,true,now())",[M,A]);expect(await detect()).toEqual({status:"stale"});
 });
 it("holds a completed task with unknown timestamp; legacy clock semantics stay UTC with a non-UTC session",async()=>{
  await db.query("insert into public.tasks(milestone_id,user_id,is_completed,completed_at,updated_at) values($1,$2,true,null,null)",[M,A]);
  expect(await detect()).toEqual({status:"stale"});await db.exec("delete from public.tasks;set timezone='America/New_York'");
  try{const a=await detect();expect(a.status).toBe("created");expect(a.data.days_stale_at_detection).toBeGreaterThanOrEqual(30);
    await db.query("insert into public.tasks(milestone_id,user_id,is_completed,completed_at,updated_at) values($1,$2,true,null,null)",[M,A]);
    expect(await resolve(a.data.id,"kill")).toEqual({status:"stale"});
  }finally{await db.exec("set timezone='UTC'");}
 });
 it("atomically revives or kills only the displayed row; same action replays and conflict holds",async()=>{
  const a=await detect();const result=await resolve(a.data.id);expect(result.status).toBe("resolved");expect(result.data.status).toBe("revived");
  const m=await db.query("select status,target_date from public.milestones where id=$1",[M]);expect(m.rows[0].status).toBe("in_progress");
  const before=await state();expect((await resolve(a.data.id)).status).toBe("replayed");expect(await resolve(a.data.id,"kill")).toEqual({status:"resolved_other"});expect(await state()).toBe(before);
 });
 it("new evidence or stage change after detection holds the decision",async()=>{
  const a=await detect();await db.query("insert into public.tasks(milestone_id,user_id,is_completed,completed_at) values($1,$2,true,now()+interval '1 second')",[M,A]);
  const before=await state();expect(await resolve(a.data.id,"kill")).toEqual({status:"stale"});expect(await state()).toBe(before);
 });
 it("rolls back the milestone when the review update fails",async()=>{
  const a=await detect();const before=await state();await db.exec("create function public.fail_review() returns trigger language plpgsql as $$begin raise exception 'fixture failure';end$$; create trigger fail_review before update on public.monthly_reckonings for each row execute function public.fail_review()");
  try{await expect(resolve(a.data.id,"kill")).rejects.toThrow();expect(await state()).toBe(before);}
  finally{await db.exec("drop trigger fail_review on public.monthly_reckonings;drop function public.fail_review()");}
  expect((await resolve(a.data.id,"kill")).status).toBe("resolved");
 });
});
