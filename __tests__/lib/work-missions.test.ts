import { describe,expect,it,vi } from "vitest";
import { Claim, MISSION_CAPABILITIES, MissionAction, missionView } from "@/lib/work/missions/contract";
import { planFirstCustomers } from "@/lib/work/missions/planner";
import { pilotUsers,workerAuthorized,allowedMissionOrigin } from "@/lib/work/missions/policy";
import { runMissionTick } from "@/lib/work/missions/runner";

const U="aaaaaaaa-0000-4000-8000-000000000000",V="bbbbbbbb-0000-4000-8000-000000000000",P="aaaaaaaa-1111-4111-8111-111111111111",Q="bbbbbbbb-1111-4111-8111-111111111111",M="aaaaaaaa-2222-4222-8222-222222222222",K="aaaaaaaa-3333-4333-8333-333333333333",L="aaaaaaaa-4444-4444-8444-444444444444";
const request={goal:"first_customers",channel:"linkedin",testOnly:true,maxSpendMicros:0,consent:true};
function claim(){return Claim.parse({id:M,user_id:U,project_id:P,revision:1,attempts:1,lease_token:L,
 lease_until:new Date(Date.now()+90000).toISOString(),expires_at:new Date(Date.now()+3600000).toISOString(),
 test_only:true,max_spend_micros:0,state:"running",request,
 project_snapshot:{name:"Synthetic product",description:"",problem:"Time spent onboarding",targetUsers:"Small team founders",stage:"Validation"}});}
const tracker={id:K,user_id:U,project_id:P,name:"Synthetic contact",link:"https://example.invalid/profile?token=secret#x",where_found:"Founder-saved source",status:"to_contact"};
const lead={id:L,user_id:U,project_id:P,lead_name:"Synthetic saved business",lead_url:"https://another.invalid/company",status:"saved",
 payload:{role:"direct",tier:"ready",source:"page",url:"https://another.invalid/company",evidence:"Original source contains details about small team onboarding."}};
describe("test-only Work mission contract and pure planner",()=>{
 it("reserves five expansion groups but allows only the single zero-cost pilot",()=>{
  expect(Object.values(MISSION_CAPABILITIES).map(x=>x.group)).toEqual(["reach","validate","publish","raise","build"]);
  expect(Object.values(MISSION_CAPABILITIES).filter(x=>x.implemented)).toHaveLength(1);
  for(const goal of Object.keys(MISSION_CAPABILITIES).filter(g=>g!=="first_customers"))
   expect(MissionAction.safeParse({action:"start",projectId:P,operationId:K,request:{...request,goal}}).success).toBe(false);
  for(const bad of [{...request,maxSpendMicros:1},{...request,testOnly:false},{...request,consent:false},{...request,send:true},{...request,toolId:"email_sequence"}])
   expect(MissionAction.safeParse({action:"start",projectId:P,operationId:K,request:bad}).success).toBe(false);
 });
 it("prepares only owned sourced candidates, strips source query/hash, no contact claims or external actions",()=>{
  const c=claim(),packet=planFirstCustomers(c,{tracker:[tracker,{...tracker,id:M,project_id:Q},{...tracker,id:L,user_id:V},{...tracker,id:P,status:"sent"}],leads:[lead,{...lead,id:M,payload:{...lead.payload,source:"snippet"}},{...lead,id:P,payload:{...lead.payload,tier:"referral"}}],truncated:false});
  expect(packet.state).toBe("ready_for_review");expect(packet.candidates.map(x=>x.id)).toEqual([K,L]);
  expect(packet.candidates[0].sourceUrl).toBe("https://example.invalid/profile");expect(packet.channel).toBe("linkedin");
  expect(packet.note).toContain("Nothing is sent");expect(packet.steps.join(" ")).toContain("not a sent message or a customer");
 });
 it("does not invent people, lets missing or bounded evidence remain unknown",()=>{
  const c=claim();expect(planFirstCustomers(c,{tracker:[],leads:[],truncated:true})).toMatchObject({state:"needs_input",sourceState:"bounded_sample",candidates:[]});
  expect(planFirstCustomers(c,{tracker:[{...tracker,link:"javascript:alert(1)"}],leads:[],truncated:false})).toMatchObject({state:"needs_input",sourceState:"loaded",candidates:[]});
  expect(planFirstCustomers({...c,project_snapshot:{...c.project_snapshot,problem:null,description:null}},{tracker:[tracker],leads:[],truncated:false})).toMatchObject({state:"needs_input",sourceState:"missing_context",candidates:[]});
 });
 it("never emits lease, owner or project snapshot in status view",()=>{
  const c=claim(),row={...c,artifact:null,reason:null,created_at:"x",updated_at:"x"};
  expect(missionView(row)).not.toHaveProperty("lease_token");expect(missionView(row)).not.toHaveProperty("user_id");expect(missionView(row)).not.toHaveProperty("project_snapshot");
 });
 it("default off, exact finite allowlist and canonical CSRF/cron secret",()=>{
  expect(pilotUsers({})).toEqual([]);expect(pilotUsers({WORK_MISSIONS_TEST_ONLY:"1",WORK_MISSIONS_TEST_USERS:U+","+U})).toEqual([]);
  expect(pilotUsers({WORK_MISSIONS_TEST_ONLY:"1",WORK_MISSIONS_TEST_USERS:U})).toEqual([U]);
  const r=new Request("http://0.0.0.0:8000/api/work/missions",{headers:{origin:"https://buildmind.live","x-forwarded-host":"evil.invalid"}});
  expect(allowedMissionOrigin(r,{APP_URL:"https://www.buildmind.live",NODE_ENV:"production"})).toBe(true);
  expect(allowedMissionOrigin(r,{APP_URL:"https://evil.invalid",NODE_ENV:"production"})).toBe(false);
  const secret="a".repeat(32);
  expect(workerAuthorized(new Request("https://fixture.invalid",{headers:{authorization:"Bearer "+secret}}),{CRON_SECRET:secret})).toBe(true);
  expect(workerAuthorized(new Request("https://fixture.invalid",{headers:{"x-cron-secret":secret}}),{CRON_SECRET:secret})).toBe(false);
 });
});
describe("durable tick entry point",()=>{
 function dbMock(sourceError=false,claimValue:unknown=claim()){
  const rpc=vi.fn(async(name:string,_args?:unknown)=>name==="claim_work_mission"?{data:claimValue,error:null}:{data:"saved",error:null});
  const from=vi.fn((table:string)=>{const rows=table==="conversation_people"?[tracker]:[lead];
   const q:any={select:vi.fn(()=>q),eq:vi.fn(()=>q),order:vi.fn(()=>q),limit:vi.fn(async()=>({data:rows,count:rows.length,error:sourceError?{message:"unavailable"}:null}))};
   return q;});
  return {db:{rpc,from} as any,rpc,from};
 }
 it("uses one claim and one atomic finish; no other writes",async()=>{
  const m=dbMock();expect(await runMissionTick(m.db,[U])).toBe("saved");
  expect(m.from.mock.calls.map(x=>x[0])).toEqual(["conversation_people","lead_results"]);
  expect(m.rpc.mock.calls.map(x=>x[0])).toEqual(["claim_work_mission","finish_work_mission"]);
  expect(m.rpc.mock.calls[1]?.[1]).toMatchObject({p_user:U,p_project:P,p_id:M,p_revision:1,p_lease:L,p_state:"ready_for_review"});
 });
 it("never calls finish on unavailable source or an unapproved worker identity",async()=>{
  const m=dbMock(true);expect(await runMissionTick(m.db,[U])).toBe("unavailable");expect(m.rpc).toHaveBeenCalledTimes(1);
  const foreign=dbMock(false,{...claim(),user_id:V});expect(await runMissionTick(foreign.db,[U])).toBe("unavailable");expect(foreign.from).not.toHaveBeenCalled();
  const idle=dbMock(false,null);expect(await runMissionTick(idle.db,[U])).toBe("idle");expect(idle.from).not.toHaveBeenCalled();
 });
});
