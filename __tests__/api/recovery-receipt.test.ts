import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "../helpers/fakeAdmin";
const f=vi.hoisted(()=>({db:null as unknown as FakeDb,user:"owner" as string|null,rpc:vi.fn(),generate:vi.fn(),gate:vi.fn()}));
vi.mock("@/lib/supabase/server",()=>({createClient:async()=>({auth:{getUser:async()=>({data:{user:f.user?{id:f.user}:null},error:null})}})}));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:()=>({from:f.db.from.bind(f.db),rpc:f.rpc})}));
vi.mock("@/lib/server/plan",()=>({getEffectivePlan:async()=>"builder"}));
vi.mock("@/app/api/ai/_usageGate",()=>({gateAIUsage:f.gate}));
vi.mock("@/lib/recoveryMode",()=>({generateResetMission:f.generate,getRecoveryModeMessage:()=>"Recovery"}));
import { GET,POST,PATCH } from "@/app/api/recovery-mode/route";
const P="aaaaaaaa-1111-4111-8111-111111111111",Q="bbbbbbbb-1111-4111-8111-111111111111",R="aaaaaaaa-2222-4222-8222-222222222222";
const mission={task:"Write one sentence",rationale:"Start small",estimatedMinutes:5};
const req=(method:string,body?:unknown,projectId=P)=>new Request("https://fixture.invalid/api/recovery-mode?projectId="+projectId,{method,...(body?{body:JSON.stringify(body),headers:{"Content-Type":"application/json"}}:{})});
beforeEach(()=>{
 f.user="owner";
 f.db=new FakeDb({projects:[{id:P,user_id:"owner",name:"Fixture",description:"Interview buyers"},{id:Q,user_id:"other"}],
 founder_context:[{user_id:"owner",days_inactive:4,momentum_score:40,last_active:"2026-12-20",recovery_mode_active:true}],
 recovery_mission_receipts:[],reflexion_learning_log:[]});
 f.generate.mockReset().mockResolvedValue(mission); f.gate.mockReset().mockResolvedValue(null);
 f.rpc.mockReset().mockResolvedValue({data:{id:R,project_id:P,trigger:"inactivity",mission},error:null});
});
describe("recovery receipt API",()=>{
 it("activation only creates a bound mission, never an outcome or score",async()=>{
   const res=await POST(req("POST",{projectId:P}));
   expect(res.status).toBe(200);expect(await res.json()).toMatchObject({missionId:R,projectId:P,resetMission:mission});
   expect(f.rpc).toHaveBeenCalledTimes(1);expect(f.rpc).toHaveBeenCalledWith("begin_recovery_mission",expect.objectContaining({p_user_id:"owner",p_project_id:P,p_mission:mission}));
   expect(f.db.rows("reflexion_learning_log")).toEqual([]);
   expect(f.db.rows("founder_context")[0].momentum_score).toBe(40);
   expect(f.generate).toHaveBeenCalledWith(expect.objectContaining({startupSummary:"Fixture: Interview buyers"}));
 });
 it("reads the same issued mission across devices and does not charge again",async()=>{
   f.db.rows("recovery_mission_receipts").push({id:R,user_id:"owner",project_id:P,trigger:"inactivity",mission,status:"active"});
   expect(await (await GET(req("GET"))).json()).toMatchObject({missionId:R,projectId:P,resetMission:mission});
   expect(await (await POST(req("POST",{projectId:P}))).json()).toMatchObject({missionId:R,resetMission:mission});
   expect(f.generate).not.toHaveBeenCalled();expect(f.rpc).not.toHaveBeenCalled();expect(f.gate).not.toHaveBeenCalled();
 });
 it("preserves active account recovery without leaking it to another owned project",async()=>{
   f.db.rows("projects")[1].user_id="owner";
   f.db.rows("recovery_mission_receipts").push({id:R,user_id:"owner",project_id:P,trigger:"inactivity",mission,status:"active"});
   expect(await (await GET(req("GET",undefined,Q))).json()).toMatchObject({recoveryActive:false,offerInactivityRecovery:false});
   expect((await POST(req("POST",{projectId:Q}))).status).toBe(409);
   expect(f.generate).not.toHaveBeenCalled();expect(f.rpc).not.toHaveBeenCalled();
 });
 it("risk activation uses recent owned evidence without an AI call or completed learning",async()=>{
   const t=new Date(Date.now()-60000).toISOString();
   f.db.rows("project_risk_signals").push(
     {id:"one",user_id:"owner",project_id:P,severity:"critical",signal_type:"support_ticket",created_at:t},
     {id:"two",user_id:"owner",project_id:P,severity:"critical",signal_type:"customer_message",created_at:t});
   f.rpc.mockResolvedValue({data:{id:R,project_id:P,trigger:"risk",mission:{title:"Fixture mission"}},error:null});
   const res=await POST(req("POST",{projectId:P,trigger:"risk"}));
   expect(res.status).toBe(200);expect(await res.json()).toMatchObject({projectId:P,missionId:R,trigger:"risk"});
   expect(f.rpc).toHaveBeenCalledWith("begin_recovery_mission",expect.objectContaining({p_activation_key:t,p_project_id:P,p_trigger:"risk"}));
   expect(f.generate).not.toHaveBeenCalled();expect(f.gate).not.toHaveBeenCalled();
   expect(f.db.rows("reflexion_learning_log")).toEqual([]);
 });
 it("legacy flag offers explicit opt-in but never fabricates an active receipt",async()=>{
   expect(await (await GET(req("GET"))).json()).toMatchObject({recoveryActive:false,offerInactivityRecovery:true});
   expect(f.rpc).not.toHaveBeenCalled();
 });
 it("denies foreign project and unauthenticated access",async()=>{
   expect((await GET(req("GET",undefined,Q))).status).toBe(404);
   expect((await POST(req("POST",{projectId:Q}))).status).toBe(404);
   f.user=null;expect((await PATCH(req("PATCH",{projectId:P,missionId:R,outcome:"completed",evidence:"Done"}))).status).toBe(401);
   expect(f.rpc).not.toHaveBeenCalled();
 });
 it.each([{projectId:P,action:"complete"},{projectId:P,missionId:R,outcome:"completed",evidence:"  "},{projectId:P,missionId:R,outcome:"paid",evidence:"yes"}])("rejects invalid or unconfirmed outcome %#",async body=>{
   expect((await PATCH(req("PATCH",body))).status).toBe(400);expect(f.rpc).not.toHaveBeenCalled();
 });
 it.each(["completed","partial","blocked","dismissed"] as const)("passes %s only to the atomic receipt function",async outcome=>{
   f.rpc.mockResolvedValue({data:{id:R,project_id:P,status:outcome,momentum_score:outcome==="completed"?44:40,momentum_delta:outcome==="completed"?4:0,replayed:true},error:null});
   const res=await PATCH(req("PATCH",{projectId:P,missionId:R,outcome,evidence:"One line of work"}));
   expect(res.status).toBe(200);expect(await res.json()).toMatchObject({outcome,momentumDelta:outcome==="completed"?4:0,replayed:true});
   expect(f.rpc).toHaveBeenCalledTimes(1);expect(f.rpc).toHaveBeenCalledWith("finish_recovery_mission",{p_user_id:"owner",p_project_id:P,p_mission_id:R,p_status:outcome,p_evidence:"One line of work"});
 });
 it("does not confirm failed or mismatched receipts",async()=>{
   f.rpc.mockResolvedValueOnce({data:null,error:{code:"22023",message:"mismatch"}}).mockResolvedValueOnce({data:null,error:{message:"timeout"}});
   const body={projectId:P,missionId:R,outcome:"completed",evidence:"Work"};
   expect((await PATCH(req("PATCH",body))).status).toBe(409);
   expect((await PATCH(req("PATCH",body))).status).toBe(503);
 });
 it("fails closed when receipts are unavailable",async()=>{
   f.db.failTables.add("recovery_mission_receipts");
   expect((await GET(req("GET"))).status).toBe(503);
   expect((await POST(req("POST",{projectId:P}))).status).toBe(503);
   expect(f.rpc).not.toHaveBeenCalled();
 });
});
