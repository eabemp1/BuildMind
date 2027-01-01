import {beforeEach,describe,expect,it,vi} from "vitest";
const A="aaaaaaaa-0000-4000-8000-000000000001",B="bbbbbbbb-0000-4000-8000-000000000002",P="11111111-0000-4000-8000-000000000001",Q="22222222-0000-4000-8000-000000000002",M="33333333-0000-4000-8000-000000000001",R="44444444-0000-4000-8000-000000000001";
const h=vi.hoisted(()=>({user:null as string|null,tables:{} as Record<string,Record<string,unknown>[]>,queries:[] as string[],rpc:vi.fn(),badRead:""}));
vi.mock("@/lib/supabase/server",()=>({createClient:async()=>({auth:{getUser:async()=>({data:{user:h.user?{id:h.user}:null},error:null})}})}));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:()=>({rpc:h.rpc,from(table:string){
  h.queries.push(table);let rows=[...(h.tables[table]??[])],limit=Infinity;
  const q:any={select:()=>q,eq:(k:string,v:unknown)=>{rows=rows.filter(r=>r[k]===v);return q;},in:(k:string,v:unknown[])=>{rows=rows.filter(r=>v.includes(r[k]));return q;},limit:(n:number)=>{limit=n;return q;},maybeSingle:async()=>({data:rows[0]??null,error:h.badRead===table?{message:"private"}:null}),then:(resolve:any)=>resolve({data:rows.slice(0,limit),count:rows.length,error:h.badRead===table?{message:"private"}:null})};return q;
}})}));
import {GET,POST} from "@/app/api/monthly-reckoning/route";
const get=(p=P)=>GET(new Request("https://buildmind.test/api/monthly-reckoning?project_id="+p));
const post=(p=P,extra:object={})=>POST(new Request("https://buildmind.test/api/monthly-reckoning",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({project_id:p,reckoning_id:R,action:"revive",...extra})}));
describe("monthly review binds owner, project and the exact viewed decision",()=>{
 beforeEach(()=>{
  h.user=A;h.queries=[];h.badRead="";h.rpc.mockReset();
  const old=new Date(Date.now()-30*864e5).toISOString();
  h.tables={projects:[{id:P,user_id:A,startup_stage:"Launch"},{id:Q,user_id:B,startup_stage:"Idea"}],monthly_reckonings:[],milestones:[{id:M,project_id:P,user_id:A,stage:"Launch",title:"Current goal",status:"pending",is_completed:false,started_at:old,created_at:old,updated_at:old}],tasks:[]};
  h.rpc.mockResolvedValue({data:{status:"created",data:{id:R,project_id:P,user_id:A,status:"pending"}},error:null});
 });
 it("foreign GET/POST and unverified ownership never inspect or mutate child records",async()=>{
  expect((await get(Q)).status).toBe(404);expect((await post(Q)).status).toBe(404);expect(h.queries).toEqual(["projects","projects"]);expect(h.rpc).not.toHaveBeenCalled();
  h.user=null;expect((await get()).status).toBe(401);h.user=A;h.badRead="projects";expect((await get()).status).toBe(503);
 });
 it("only considers an actual active current goal, not future or unstarted placeholders",async()=>{
  const original={...h.tables.milestones[0]};h.tables.milestones=[{...original,stage:"Revenue"},{...original,id:"other",started_at:null}];
  let r=await get();expect(await r.json()).toEqual({ok:true,data:null});expect(h.rpc).not.toHaveBeenCalled();
  h.tables.milestones=[original];r=await get();expect(r.status).toBe(200);expect(h.rpc.mock.calls[0]).toMatchObject(["create_owned_monthly_reckoning",{p_owner:A,p_project:P,p_milestone:M}]);
 });
 it("suppresses a pending review after a more recent completed task or stage change",async()=>{
  const month=new Date().toISOString().slice(0,7)+"-01",detected=new Date(Date.now()-864e5).toISOString();
  h.tables.monthly_reckonings=[{id:R,project_id:P,user_id:A,milestone_id:M,month_start:month,status:"pending",created_at:detected}];
  h.tables.tasks=[{id:"done",milestone_id:M,user_id:A,is_completed:true,completed_at:new Date().toISOString()}];
  expect(await (await get()).json()).toEqual({ok:true,data:null});expect(h.rpc).not.toHaveBeenCalled();
  h.tables.tasks=[];h.tables.projects[0].startup_stage="Growth";
  expect(await (await get()).json()).toEqual({ok:true,data:null});
 });
 it("requires exact review ID and checks atomic response before reporting success",async()=>{
  expect((await post(P,{reckoning_id:null})).status).toBe(400);expect(h.rpc).not.toHaveBeenCalled();
  h.rpc.mockResolvedValue({data:{status:"resolved",data:{id:R,project_id:P,user_id:A,status:"revived"}},error:null});
  expect((await post()).status).toBe(200);expect(h.rpc.mock.calls[0]).toMatchObject(["resolve_owned_monthly_reckoning",{p_owner:A,p_project:P,p_reckoning:R,p_action:"revive"}]);
  h.rpc.mockResolvedValue({data:{status:"resolved",data:{id:R,project_id:Q,user_id:B,status:"revived"}},error:null});expect((await post()).status).toBe(503);
  h.rpc.mockResolvedValue({data:{status:"stale"},error:null});expect((await post()).status).toBe(409);
 });
});
