import {afterAll,beforeAll,beforeEach,describe,expect,it} from "vitest";
import {PGlite} from "@electric-sql/pglite";
import {readFileSync} from "node:fs";
const A="aaaaaaaa-0000-4000-8000-000000000001",B="bbbbbbbb-0000-4000-8000-000000000002",P="11111111-0000-4000-8000-000000000001",Q="22222222-0000-4000-8000-000000000002";
describe("native SQL project goal integrity in isolated PGlite",()=>{
 let db:PGlite;
 const set=(rev:unknown=null,owner=A,project=P,label="Customer conversations",target=20)=>db.query<{r:any}>("select public.mutate_owned_project_goal($1,$2,$3,'set','Useful product',$4,$5,null) r",[owner,project,rev,label,target]).then(r=>r.rows[0].r);
 const delta=(rev:unknown,change=1,owner=A,project=P)=>db.query<{r:any}>("select public.mutate_owned_project_goal($1,$2,$3,'delta',null,null,null,$4) r",[owner,project,rev,change]).then(r=>r.rows[0].r);
 beforeAll(async()=>{
  db=new PGlite();
  await db.exec("create role anon;create role authenticated;create role service_role;create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;create table public.projects(id uuid primary key,user_id uuid not null);alter default privileges in schema public grant execute on functions to anon,authenticated,service_role;");
  await db.exec(readFileSync("supabase/migrations/20261030010000_project_goals.sql","utf8"));
  const migration=readFileSync("supabase/migrations/20270101031200_project_goal_integrity.sql","utf8");await db.exec(migration);await db.exec(migration);
 },30000);
 afterAll(async()=>await db.close());
 beforeEach(async()=>{await db.exec("truncate auth.users,public.projects,public.project_goals cascade");await db.query("insert into auth.users values($1),($2)",[A,B]);await db.query("insert into public.projects values($1,$3),($2,$4)",[P,Q,A,B]);});
 it("holds another owner's project and duplicate creation; authorizes only service execution",async()=>{
  expect(await set(null,B,P)).toEqual({status:"not_found"});const a=await set();expect(a.status).toBe("saved");expect(await set()).toEqual({status:"stale"});expect(await delta(a.data.updated_at,1,B,P)).toEqual({status:"not_found"});
  const q=await db.query("select has_function_privilege('anon','public.mutate_owned_project_goal(uuid,uuid,timestamptz,text,text,text,integer,integer)','execute') a,has_function_privilege('authenticated','public.mutate_owned_project_goal(uuid,uuid,timestamptz,text,text,text,integer,integer)','execute') b,has_function_privilege('service_role','public.mutate_owned_project_goal(uuid,uuid,timestamptz,text,text,text,integer,integer)','execute') c");expect(q.rows[0]).toEqual({a:false,b:false,c:true});
 });
 it("increment once, stale network replay never double counts, subsequent deliberate progress applies",async()=>{
  const a=await set();const b=await delta(a.data.updated_at);expect(b.status).toBe("saved");expect(b.data.goal_current).toBe(1);expect(b.data.updated_at).not.toBe(a.data.updated_at);
  expect(await delta(a.data.updated_at)).toEqual({status:"stale"});const c=await delta(b.data.updated_at);expect(c.data.goal_current).toBe(2);expect((await delta(c.data.updated_at,-1)).data.goal_current).toBe(1);
 });
 it("preserves reported progress and deadline when goal edits are valid; old edits fail closed",async()=>{
  const a=await set();const b=await delta(a.data.updated_at);
  expect(await set(a.data.updated_at,A,P,"Edited goal")).toEqual({status:"stale"});
  const c=await set(b.data.updated_at,A,P,"Edited goal",25);expect(c.data).toMatchObject({goal_label:"Edited goal",goal_target:25,goal_current:1,ends_at:a.data.ends_at});
 });
 it("doesn't reveal or repair an inconsistent legacy owner row",async()=>{
  await db.query("insert into public.project_goals(project_id,user_id,goal_label,goal_target) values($1,$2,'Other owner data',20)",[P,B]);
  expect(await set()).toEqual({status:"conflict"});const q=await db.query("select user_id,goal_label from public.project_goals");expect(q.rows).toEqual([{user_id:B,goal_label:"Other owner data"}]);
 });
});
