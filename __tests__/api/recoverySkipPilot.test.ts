import {beforeEach,afterEach,describe,it,expect,vi} from "vitest";
import {FakeDb} from "../helpers/fakeAdmin";
const f=vi.hoisted(()=>({db:null as unknown as FakeDb,rpc:vi.fn(),owner:"owner" as string|null}));
vi.mock("@/app/api/ai/_planCheck",()=>({getRouteUser:async()=>f.owner?{userId:f.owner}:null}));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:()=>({from:f.db.from.bind(f.db),rpc:f.rpc})}));
import {GET,POST} from "@/app/api/recovery-pilot/route";
const P="aaaaaaaa-1111-4111-8111-111111111111",Q="bbbbbbbb-1111-4111-8111-111111111111",R="aaaaaaaa-2222-4222-8222-222222222222",O="aaaaaaaa-3333-4333-8333-333333333333";
const enrollment={user_id:"owner",project_id:P,consent_at:"2026-12-01T00:00:00Z",arm:null,assigned_at:null};
const req=(body?:unknown,id=P)=>new Request("https://fixture.invalid/api/recovery-pilot?projectId="+id,body?{method:"POST",body:JSON.stringify(body),headers:{"Content-Type":"application/json"}}:{});
const skip={kind:"skip",projectId:P,operationId:O,dayKey:new Date().toISOString().slice(0,10),taskTitle:"Exact displayed action",stage:"Idea",recommendationId:R,logRowId:R,reason:"time"};
beforeEach(()=>{vi.stubEnv("RECOVERY_SKIP_PILOT_ENABLED","1");f.owner="owner";f.rpc.mockReset().mockResolvedValue({data:enrollment,error:null});f.db=new FakeDb({projects:[{id:P,user_id:"owner"},{id:Q,user_id:"foreign"}],recovery_skip_pilot_enrollments:[]});});
afterEach(()=>vi.unstubAllEnvs());
describe("pilot API default off, consent and exact skip",()=>{
 it("off means no read or write even with a valid request",async()=>{
   vi.stubEnv("RECOVERY_SKIP_PILOT_ENABLED","");
   expect(await (await GET(req())).json()).toEqual({ok:true,enabled:false});
   expect((await POST(req({kind:"enroll",projectId:P,consent:true}))).status).toBe(404);
   expect(f.rpc).not.toHaveBeenCalled();
 });
 it("explicit consent only, signed-in owned project",async()=>{
   expect((await POST(req({kind:"enroll",projectId:P,consent:false}))).status).toBe(400);
   expect((await POST(req({kind:"enroll",projectId:Q,consent:true}))).status).toBe(404);
   expect((await POST(req({kind:"enroll",projectId:P,consent:true}))).status).toBe(200);
   expect(f.rpc).toHaveBeenCalledWith("enroll_recovery_skip_pilot",{p_user:"owner",p_project:P,p_consent:true});
 });
 it("only an explicit same-ID, current-day, categorized skip reaches atomic verifier",async()=>{
   f.rpc.mockResolvedValueOnce({data:{enrollment,receipt:{operation_id:O},replayed:false},error:null});
   const result=await POST(req(skip));expect(result.status).toBe(200);
   expect(f.rpc).toHaveBeenCalledWith("record_recovery_pilot_skip",expect.objectContaining({p_user:"owner",p_project:P,p_operation:O,p_recommendation:R,p_title:skip.taskTitle,p_reason:"time",p_identity:expect.stringMatching(/^[a-f0-9]{64}$/)}));
   expect((await POST(req({...skip,logRowId:Q}))).status).toBe(409);
   expect((await POST(req({...skip,reason:"diagnosis"}))).status).toBe(400);
   expect(f.rpc).toHaveBeenCalledTimes(1);
 });
 it("holdout never exposes intervention reason and opt-out is explicit, idempotent server choice",async()=>{
   f.db.rows("recovery_skip_pilot_enrollments").push({...enrollment,arm:"holdout",offer_reason:"time",assigned_at:new Date().toISOString()});
   const r=await GET(req());expect(await r.json()).toMatchObject({enrollment:{arm:"holdout",offerReason:null},window:"pending"});
   f.rpc.mockResolvedValue({data:{...enrollment,withdrawn_at:new Date().toISOString()},error:null});
   expect((await POST(req({kind:"withdraw",projectId:P}))).status).toBe(200);
   expect(f.rpc).toHaveBeenCalledWith("set_recovery_skip_pilot_choice",{p_user:"owner",p_project:P,p_choice:"withdraw"});
 });
 it("withdraws original consent even from a different selected project",async()=>{
   f.db.rows("recovery_skip_pilot_enrollments").push(enrollment);
   f.rpc.mockResolvedValue({data:{...enrollment,withdrawn_at:new Date().toISOString()},error:null});
   expect(await (await POST(req({kind:"withdraw",projectId:Q}))).json()).toMatchObject({ok:true,withdrawn:true});
   expect(f.rpc).toHaveBeenCalledWith("set_recovery_skip_pilot_choice",{p_user:"owner",p_project:P,p_choice:"withdraw"});
 });
 it("unavailable/auth failures stay explicit and mature incomplete history remains unknown",async()=>{
   f.owner=null;expect((await GET(req())).status).toBe(401);f.owner="owner";
   f.db.rows("recovery_skip_pilot_enrollments").push({...enrollment,arm:"offer",assigned_at:"2026-12-01T00:00:00Z",offer_reason:"time"});
   const r=await GET(req());expect(await r.json()).toMatchObject({window:"unknown"});
   f.rpc.mockResolvedValue({data:null,error:{code:"22023"}});
   expect((await POST(req(skip))).status).toBe(409);
 });
});
