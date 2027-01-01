import {beforeEach,describe,expect,it,vi} from "vitest";
const A="aaaaaaaa-0000-4000-8000-000000000001",B="bbbbbbbb-0000-4000-8000-000000000002",P="11111111-0000-4000-8000-000000000001",Q="22222222-0000-4000-8000-000000000002";
const ver="2027-01-01T00:00:00.000001+00:00";
const h=vi.hoisted(()=>({user:null as string|null,tables:{} as Record<string,Record<string,unknown>[]>,rpc:vi.fn(),queries:[] as string[],bad:"",goalLayout:"created_at" as "created_at"|"started_at",selects:[] as string[]}));
vi.mock("@/lib/supabase/server",()=>({createClient:async()=>({auth:{getUser:async()=>({data:{user:h.user?{id:h.user}:null},error:null})}})}));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:()=>({rpc:h.rpc,from(table:string){
 h.queries.push(table);let rows=[...(h.tables[table]??[])];let fields="";const q:any={select:(value:string)=>{fields=value;h.selects.push(value);return q;},eq:(k:string,v:unknown)=>{rows=rows.filter(r=>r[k]===v);return q;},maybeSingle:async()=>{
  if(h.bad===table)return {data:null,error:{code:"XX000",message:"private"}};
  if(table==="project_goals"&&fields.split(",").some(k=>["created_at","started_at"].includes(k)&&k!==h.goalLayout))
    return {data:null,error:{code:"42703",message:"column project_goals.created_at does not exist"}};
  return {data:rows[0]?Object.fromEntries(fields.split(",").map(k=>[k,rows[0][k]])):null,error:null};
 }};return q;
}})}));
import {GET,PATCH,PUT} from "@/app/api/project/path/route";
const get=(p=P)=>GET(new Request("https://buildmind.test/api/project/path?project_id="+p));
const request=(body:unknown,method:"PATCH"|"PUT")=>new Request("https://buildmind.test/api/project/path",{method,headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
const row={project_id:P,user_id:A,vision:"Useful product",goal_label:"Customer conversations",goal_target:20,goal_current:4,ends_at:"2027-03-31T00:00:00Z",created_at:"2027-01-01T00:00:00Z",updated_at:ver};
describe("project goals use exact owner and revision",()=>{
 beforeEach(()=>{h.user=A;h.bad="";h.goalLayout="created_at";h.selects=[];h.queries=[];h.rpc.mockReset();h.tables={projects:[{id:P,user_id:A,startup_stage:"Growth"},{id:Q,user_id:B,startup_stage:"Idea"}],project_goals:[row]};h.rpc.mockResolvedValue({data:{status:"saved",data:{...row,goal_current:5}},error:null});});
 it("denies other owner before goal rows or writes, and fails closed on DB uncertainty",async()=>{
  expect((await get(Q)).status).toBe(404);expect((await PATCH(request({project_id:Q,delta:1,expected_revision:ver},"PATCH"))).status).toBe(404);expect(h.queries).toEqual(["projects","projects"]);expect(h.rpc).not.toHaveBeenCalled();
  h.bad="projects";expect((await get()).status).toBe(503);
 });
 it("returns owned progress with precise server revision and project identity",async()=>{
  const b=await (await get()).json();expect(b).toMatchObject({ok:true,projectId:P,goal:{current:4,target:20,revision:ver}});
  h.tables.project_goals=[{...row,user_id:B}];expect(await (await get()).json()).toMatchObject({ok:true,goal:null});
 });
 it("preserves creation age on both modern and production-legacy schemas, including mutation replies",async()=>{
  vi.useFakeTimers();vi.setSystemTime(new Date("2027-01-11T00:00:00Z"));
  try{
   expect((await (await get()).json()).goal).toMatchObject({daysIn:10,current:4});
   expect(h.selects.filter(s=>s.includes("goal_label"))).toHaveLength(1);
   const {created_at,...rest}=row;const legacy={...rest,started_at:created_at};
   h.goalLayout="started_at";h.tables.project_goals=[legacy];h.selects=[];
   expect((await (await get()).json()).goal).toMatchObject({daysIn:10,current:4,revision:ver});
   expect(h.selects.filter(s=>s.includes("goal_label")).map(s=>s.split(",").at(-1))).toEqual(["created_at","started_at"]);
   h.rpc.mockResolvedValue({data:{status:"saved",data:{...legacy,goal_current:5}},error:null});
   expect((await (await PATCH(request({project_id:P,delta:1,expected_revision:ver},"PATCH"))).json()).goal).toMatchObject({daysIn:10,current:5});
   h.tables.project_goals=[{...legacy,started_at:"invalid"}];
   expect((await get()).status).toBe(503);
   h.rpc.mockResolvedValue({data:{status:"saved",data:rest},error:null});
   expect((await PATCH(request({project_id:P,delta:1,expected_revision:ver},"PATCH"))).status).toBe(503);
  }finally{vi.useRealTimers();}
 });
 it("does not retry a generic read failure or query unowned goal rows",async()=>{
  h.bad="project_goals";expect((await get()).status).toBe(503);
  expect(h.selects.filter(s=>s.includes("goal_label"))).toHaveLength(1);
 });
 it("requires a known revision and exactly ±1, and does not treat arbitrary values as progress",async()=>{
  for(const body of [{project_id:P,delta:1},{project_id:P,delta:1,expected_revision:null},{project_id:P,delta:2,expected_revision:ver},{project_id:P,delta:"1",expected_revision:ver}])
    expect((await PATCH(request(body,"PATCH"))).status).toBe(400);
  expect(h.rpc).not.toHaveBeenCalled();
  expect((await PATCH(request({project_id:P,delta:1,expected_revision:ver},"PATCH"))).status).toBe(200);
  expect(h.rpc.mock.calls[0]).toEqual(["mutate_owned_project_goal",{p_owner:A,p_project:P,p_expected_revision:ver,p_mode:"delta",p_delta:1,p_label:null,p_target:null,p_vision:null}]);
 });
 it("only confirms safe mutation response, and stale conflicts require refresh",async()=>{
  h.rpc.mockResolvedValue({data:{status:"stale"},error:null});expect((await PATCH(request({project_id:P,delta:1,expected_revision:ver},"PATCH"))).status).toBe(409);
  h.rpc.mockResolvedValue({data:{status:"saved",data:{...row,project_id:Q,user_id:B}},error:null});expect((await PATCH(request({project_id:P,delta:1,expected_revision:ver},"PATCH"))).status).toBe(503);
  h.rpc.mockResolvedValue({data:{status:"saved",data:row},error:null});
  expect((await PUT(request({project_id:P,expected_revision:ver,label:"Customer conversations",vision:"Goal",target:20},"PUT"))).status).toBe(200);
  expect(h.rpc.mock.calls.at(-1)?.[1]).toMatchObject({p_mode:"set",p_target:20,p_expected_revision:ver});
 });
});
