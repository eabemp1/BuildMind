import { beforeEach,describe,expect,it,vi } from "vitest";
import { NextRequest,NextResponse } from "next/server";
const m=vi.hoisted(()=>({auth:vi.fn(),feature:vi.fn(),usage:vi.fn(),create:vi.fn(),from:vi.fn(),
 project:vi.fn(),context:vi.fn(),insert:vi.fn(),run:vi.fn(),final:vi.fn(),update:vi.fn(),check:vi.fn()}));
vi.mock("@/app/api/ai/_planCheck",()=>({getRouteUser:m.auth}));
vi.mock("@/lib/server/featureGate",()=>({gateFeature:m.feature}));
vi.mock("@/app/api/ai/_usageGate",()=>({gateAIUsage:m.usage}));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:m.create}));
vi.mock("@/lib/agents",()=>({sanitizePromptInput:(s:string,n:number)=>s.trim().slice(0,n)}));
vi.mock("@/lib/agentWorkforce",()=>({AGENT_IDENTITY:{research:{description:"Synthetic research"},validation:{description:"Synthetic validate"},competitor:{description:"Synthetic compete"}},runAgentWorkforce:m.run}));
vi.mock("@/lib/server/claimChecks",()=>({loadClaimChecks:m.check}));
import { POST } from "@/app/api/agents/run/route";

const U="aaaaaaaa-0000-4000-8000-000000000000",V="bbbbbbbb-0000-4000-8000-000000000000";
const P="aaaaaaaa-1111-4111-8111-111111111111",Q="bbbbbbbb-1111-4111-8111-111111111111",M="cccccccc-1111-4111-8111-111111111111",R="aaaaaaaa-2222-4222-8222-222222222222";
const projects=[
 {id:P,user_id:U,name:"First owner project",title:null,description:"First owner context",problem:"First owner problem",target_users:"First customers",startup_stage:"Validation"},
 {id:Q,user_id:V,name:"Other owner private",title:null,description:"Other owner context",problem:"Other owner problem",target_users:"Other people",startup_stage:"Growth"}
];
const req=(body:unknown)=>new NextRequest("https://buildmind.live/api/agents/run",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
const call=(projectId?:string|null,extra:Record<string,unknown>={})=>POST(req({agentType:"research",...(projectId===undefined?{}:{projectId}),...extra}));
const noEffects=()=>{
 expect(m.feature).not.toHaveBeenCalled();expect(m.usage).not.toHaveBeenCalled();expect(m.context).not.toHaveBeenCalled();
 expect(m.insert).not.toHaveBeenCalled();expect(m.run).not.toHaveBeenCalled();expect(m.final).not.toHaveBeenCalled();expect(m.update).not.toHaveBeenCalled();expect(m.check).not.toHaveBeenCalled();
};
beforeEach(()=>{
 vi.resetAllMocks();
 m.auth.mockResolvedValue({userId:U,plan:"builder"});
 m.feature.mockResolvedValue(null);m.usage.mockResolvedValue(null);
 m.project.mockImplementation(async(filters:Record<string,string>)=>({data:projects.find(p=>p.id===filters.id&&p.user_id===filters.user_id)??null,error:null}));
 m.context.mockResolvedValue({data:{startup_summary:"Account context only",current_stage:"Idea"},error:null});
 m.insert.mockReturnValue({select:()=>({single:async()=>({data:{id:R},error:null})})});
 m.run.mockResolvedValue({findings:[]});m.final.mockResolvedValue({data:{id:R,status:"done"},error:null});m.check.mockResolvedValue([{id:"synthetic-check"}]);
 m.from.mockImplementation((table:string)=>{
  const filters:Record<string,string>={};
  const q:any={select:vi.fn(()=>q),eq:vi.fn((k:string,v:string)=>{filters[k]=v;return q;}),maybeSingle:async()=>{
   if(table==="projects")return m.project({...filters});
   if(table==="founder_context")return m.context({...filters});
   if(table==="agent_runs")return m.final({...filters});
   throw Error("Unexpected table");
  },insert:m.insert,update:m.update};
  return q;
 });
 m.create.mockReturnValue({from:m.from});
});
describe("Agent run explicit owner/project boundary",()=>{
 it("keeps unauthorized and Free responses before database or quota lookup",async()=>{
  m.auth.mockResolvedValue(null);expect((await call(Q)).status).toBe(401);
  m.auth.mockResolvedValue({userId:U,plan:"free"});expect((await call(Q)).status).toBe(403);
  expect(m.create).not.toHaveBeenCalled();noEffects();
 });
 it("rejects malformed project ID before quota or DB",async()=>{
  expect((await call("not-a-uuid")).status).toBe(400);expect(m.create).not.toHaveBeenCalled();noEffects();
 });
 it("cannot use foreign or nonexistent project through account or supplied idea fallback",async()=>{
  const foreign=await call(Q,{idea:"An alternative synthetic idea"});
  expect(foreign.status).toBe(404);expect(await foreign.json()).toEqual({ok:false,error:"Project not found."});
  const absent=await call(M);expect(absent.status).toBe(404);
  expect(m.project.mock.calls.map(x=>x[0])).toEqual([{id:Q,user_id:U},{id:M,user_id:U}]);
  noEffects();expect(m.from.mock.calls.map(x=>x[0])).toEqual(["projects","projects"]);
 });
 it("same boundary holds for the second owner",async()=>{
  m.auth.mockResolvedValue({userId:V,plan:"builder"});
  expect((await call(P)).status).toBe(404);expect(m.project).toHaveBeenCalledWith({id:P,user_id:V});noEffects();
 });
 it("fails closed with generic 503 on underlying read error or exception",async()=>{
  m.project.mockResolvedValueOnce({data:projects[0],error:{message:"private db failure"}});
  const first=await call(P);expect(first.status).toBe(503);expect(JSON.stringify(await first.json())).not.toContain("private");
  m.project.mockRejectedValueOnce(new Error("sensitive exception"));const second=await call(P);
  expect(second.status).toBe(503);expect(JSON.stringify(await second.json())).not.toContain("sensitive");
  noEffects();
 });
 it("rejects mismatched returned row even if adapter ignores the query filter",async()=>{
  m.project.mockResolvedValue({data:{...projects[1],id:P},error:null});
  expect((await call(P)).status).toBe(404);noEffects();
 });
 it("does not create work if a legitimate owner's plan quota refuses admission",async()=>{
  m.feature.mockResolvedValueOnce(NextResponse.json({ok:false,error:"Feature cap"},{status:429}));
  expect((await call(P)).status).toBe(429);expect(m.project).toHaveBeenCalledWith({id:P,user_id:U});
  expect(m.usage).not.toHaveBeenCalled();expect(m.context).not.toHaveBeenCalled();expect(m.insert).not.toHaveBeenCalled();expect(m.run).not.toHaveBeenCalled();
  m.usage.mockResolvedValueOnce(NextResponse.json({ok:false,error:"Usage cap"},{status:429}));
  expect((await call(P)).status).toBe(429);expect(m.context).not.toHaveBeenCalled();expect(m.insert).not.toHaveBeenCalled();expect(m.run).not.toHaveBeenCalled();
 });
 it("preserves valid scoped project, canonicalizes UUID, existing feature/usage order and focus",async()=>{
  const res=await call(P.toUpperCase(),{focus:"Check a specific synthetic assertion"});expect(res.status).toBe(200);
  expect(m.project).toHaveBeenCalledWith({id:P,user_id:U});
  expect(m.project.mock.invocationCallOrder[0]).toBeLessThan(m.feature.mock.invocationCallOrder[0]);
  expect(m.feature.mock.invocationCallOrder[0]).toBeLessThan(m.usage.mock.invocationCallOrder[0]);
  expect(m.insert).toHaveBeenCalledWith(expect.objectContaining({user_id:U,project_id:P,max_iterations:2,agent_type:"research"}));
  expect(m.run).toHaveBeenCalledWith(expect.objectContaining({userId:U,projectId:P,startupTitle:"First owner project",startupSummary:"First owner context",problem:"First owner problem",targetUsers:"First customers",stage:"Validation",focus:"Check a specific synthetic assertion"}));
  expect(m.check).toHaveBeenCalledWith(expect.anything(),U,{runId:R});
 });
 it("preserves true no-project account and idea modes with null project identity",async()=>{
  expect((await call(undefined)).status).toBe(200);
  expect(m.project).not.toHaveBeenCalled();expect(m.run).toHaveBeenLastCalledWith(expect.objectContaining({userId:U,projectId:null,startupSummary:"Account context only"}));
  m.context.mockResolvedValueOnce({data:null,error:null});
  expect((await call(null,{idea:"A synthetic idea without saved project"})).status).toBe(200);
  expect(m.insert).toHaveBeenLastCalledWith(expect.objectContaining({user_id:U,project_id:null}));
  expect(m.run).toHaveBeenLastCalledWith(expect.objectContaining({userId:U,projectId:null,problem:"A synthetic idea without saved project"}));
 });
});
