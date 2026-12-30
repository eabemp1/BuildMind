import {beforeEach,describe,expect,it,vi} from "vitest";
import {FakeDb} from "../helpers/fakeAdmin";
const f=vi.hoisted(()=>({db:null as unknown as FakeDb,rpc:vi.fn(),gate:vi.fn(),model:vi.fn(),owner:"owner"}));
vi.mock("@/app/api/ai/_planCheck",()=>({getRouteUser:async()=>({userId:f.owner})}));
vi.mock("@/app/api/ai/_utils",()=>({hasAdminEnv:()=>true}));
vi.mock("@/app/api/ai/_usageGate",()=>({gateAIUsage:f.gate}));
vi.mock("@/lib/ai-providers",()=>({callModelJSON:f.model}));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:()=>({from:f.db.from.bind(f.db),rpc:f.rpc})}));
vi.mock("@/lib/prep/engine",()=>({loadProject:async()=>({name:"Fixture",description:"Talk to founders",problem:"Problem",targetUsers:"Founders"})}));
import {GET,PATCH} from "@/app/api/conversations/route";
import {POST as draft} from "@/app/api/conversations/message/route";
const P="aaaaaaaa-1111-4111-8111-111111111111",Q="bbbbbbbb-1111-4111-8111-111111111111",C="aaaaaaaa-2222-4222-8222-222222222222";
const request=(method:string,body:unknown)=>new Request("https://fixture.invalid/api/conversations",{method,body:JSON.stringify(body),headers:{"Content-Type":"application/json"}});
beforeEach(()=>{
 f.owner="owner";f.db=new FakeDb({conversation_people:[{id:C,user_id:"owner",project_id:P,name:"Fixture contact"}],
 projects:[{id:P,user_id:"owner",name:"Fixture",description:"Talk to founders",problem:"Problem"}],
 user_behavior_state:[{user_id:"owner",key:"test_mode",value:{on:false}}]});
 f.rpc.mockReset().mockResolvedValue({data:{person:{id:C,user_id:"owner",project_id:P},evidenceState:"recorded",experimentId:"experiment"},error:null});
 f.model.mockReset().mockResolvedValue({text:"Would you be open to discussing your current problem?"});
 f.gate.mockReset().mockResolvedValue(null);
});
describe("actual Work conversation draft and explicit tracker event bridge",()=>{
 it("project-scoped tracker read never returns other project contacts",async()=>{
   f.db.rows("projects").push({id:Q,user_id:"owner",name:"Other project"});
   f.db.rows("conversation_people").push({id:"other",user_id:"owner",project_id:Q,name:"Other project contact"});
   const r=await GET(new Request("https://fixture.invalid/api/conversations?projectId="+P));
   expect(r.status).toBe(200);expect((await r.json()).people).toHaveLength(1);
   expect((await PATCH(request("PATCH",{id:C,projectId:Q,status:"sent"}))).status).toBe(409);
   expect(f.rpc).not.toHaveBeenCalled();
 });
 it("manual draft save passes exact bound scope and no inferred sent event",async()=>{
   const r=await PATCH(request("PATCH",{id:C,message:"One saved draft"}));expect(r.status).toBe(200);
   expect(f.rpc).toHaveBeenCalledTimes(1);expect(f.rpc).toHaveBeenCalledWith("save_tracker_activity",expect.objectContaining({p_user:"owner",p_person:C,p_expected_project:P,p_write_message:true,p_message:"One saved draft",p_status:null,p_mode:{on:false},p_synthetic:false}));
 });
 it.each(["sent","replied","booked","done"] as const)("preserves exact explicit %s status",async status=>{
   expect((await PATCH(request("PATCH",{id:C,status}))).status).toBe(200);
   expect(f.rpc).toHaveBeenCalledWith("save_tracker_activity",expect.objectContaining({p_status:status,p_write_message:false,p_message:null}));
 });
 it("saves generated draft through the same receipt; does not send anything",async()=>{
   const r=await draft(request("POST",{id:C,projectId:P,kind:"first"}));expect(r.status).toBe(200);
   expect(await r.json()).toMatchObject({evidenceState:"recorded",text:"Would you be open to discussing your current problem?"});
   expect(f.rpc).toHaveBeenCalledWith("save_tracker_activity",expect.objectContaining({p_expected_project:P,p_write_message:true,p_status:null}));
   expect(f.model).toHaveBeenCalledTimes(1);
 });
 it("rejects cross-project generation before charging or model call",async()=>{
   expect((await draft(request("POST",{id:C,projectId:Q,kind:"first"}))).status).toBe(409);
   expect(f.gate).not.toHaveBeenCalled();expect(f.model).not.toHaveBeenCalled();expect(f.rpc).not.toHaveBeenCalled();
 });
 it("foreign owner and failed context cannot save evidence",async()=>{
   f.owner="foreign";expect((await PATCH(request("PATCH",{id:C,status:"sent"}))).status).toBe(404);
   f.owner="owner";f.db.failTables.add("user_behavior_state");expect((await PATCH(request("PATCH",{id:C,status:"sent"}))).status).toBe(503);
   expect(f.rpc).not.toHaveBeenCalled();
 });
 it("reports unlinked draft as such and denies failed/mismatched receipt",async()=>{
   f.rpc.mockResolvedValueOnce({data:{person:{id:C,user_id:"owner",project_id:P},evidenceState:"unlinked",experimentId:null},error:null}).mockResolvedValueOnce({data:null,error:{code:"22023"}});
   expect(await (await PATCH(request("PATCH",{id:C,message:"Stored"}))).json()).toMatchObject({ok:true,evidenceState:"unlinked"});
   expect((await PATCH(request("PATCH",{id:C,status:"sent"}))).status).toBe(409);
 });
});
