import {describe,it,expect,vi,beforeEach} from "vitest";
const H=vi.hoisted(()=>({rpc:vi.fn(),generate:vi.fn(),gate:vi.fn(),plan:vi.fn(),insert:vi.fn(),update:vi.fn(),queries:[] as any[],projects:[] as any[],items:[] as any[],projectError:false,updateConflict:false,updateError:false}));
vi.mock("@/lib/server/jobCost",()=>({withJobCost:(_x:unknown,fn:()=>unknown)=>fn(),setJobUser:()=>{}}));
vi.mock("@/app/api/ai/_planCheck",()=>({getRouteUser:async()=>({userId:"aaaaaaaa-0000-4000-8000-000000000000"})}));
vi.mock("@/app/api/ai/_usageGate",()=>({gateAIUsage:H.gate}));
vi.mock("@/app/api/ai/_utils",()=>({hasAdminEnv:()=>true}));
vi.mock("@/lib/server/plan",()=>({getEffectivePlan:H.plan}));
vi.mock("@/lib/server/voice",()=>({loadVoice:async()=>"",loadFounderName:async()=>""}));
vi.mock("@/lib/work/engine",()=>({generateWork:H.generate}));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:()=>({rpc:H.rpc,from(table:string){
  const filters:any[]=[];let patch:any;let inserted:any;
  const rows=()=> (table==="projects"?H.projects:H.items).filter(row=>filters.every(([k,v])=>row[k]===v));
  const q:any={select:()=>q,eq:(k:string,v:unknown)=>{filters.push([k,v]);H.queries.push([table,k,v]);return q;},
    maybeSingle:async()=>{if(table==="projects"&&H.projectError)return {data:null,error:{message:"unavailable"}};
      if(patch){if(H.updateError)return {data:null,error:{message:"unavailable"}};const prior=H.updateConflict?null:rows()[0];return {data:prior?{...prior,...patch}:null,error:null};}
      return {data:rows()[0]??null,error:null};},
    insert:(row:any)=>{H.insert(row);inserted=row;return q;},update:(row:any)=>{H.update(row);patch=row;return q;},single:async()=>({data:{id:"aaaaaaaa-4444-4444-8444-444444444444",...inserted},error:null})};return q;}})}));
const U="aaaaaaaa-0000-4000-8000-000000000000",V="bbbbbbbb-0000-4000-8000-000000000000",P="aaaaaaaa-1111-4111-8111-111111111111",Q="bbbbbbbb-1111-4111-8111-111111111111",R="aaaaaaaa-2222-4222-8222-222222222222",W="aaaaaaaa-3333-4333-8333-333333333333";
const result={title:"Synthetic survey",summary:"",sections:[],variants:[],needs:[]};
const revision="2026-12-30T10:00:00Z";
const base={kind:"survey",inputs:{learn:"Workflow",audience:"Founders"},projectId:P};
const req=(body:unknown)=>new Request("https://fixture.invalid/api/work/generate",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
const post=async(body:unknown)=>(await import("@/app/api/work/generate/route")).POST(req(body));
const noSideEffects=()=>{expect(H.generate).not.toHaveBeenCalled();expect(H.gate).not.toHaveBeenCalled();expect(H.plan).not.toHaveBeenCalled();expect(H.insert).not.toHaveBeenCalled();expect(H.update).not.toHaveBeenCalled();expect(H.rpc).not.toHaveBeenCalled();};
describe("Work project scope before quota/provider or service write",()=>{
 beforeEach(()=>{H.rpc.mockReset().mockImplementation(async(name,a)=>{
 if(name==="reserve_work_document")return {data:"reserved",error:null};
 if(name==="finish_work_document"){const row={id:a.p_item,user_id:a.p_user,project_id:a.p_project,kind:a.p_kind,inputs:a.p_inputs,payload:a.p_payload,title:a.p_title};H.insert(row);return {data:{status:"saved",item:row},error:null};}
 return {data:true,error:null};
 });H.generate.mockReset().mockResolvedValue(result);H.gate.mockReset().mockResolvedValue(null);H.plan.mockReset().mockResolvedValue("builder");H.insert.mockReset();H.update.mockReset();H.queries=[];H.projectError=false;H.updateConflict=false;H.updateError=false;H.projects=[{id:P,user_id:U,name:"Alpha",description:"Owned",problem:"Workflow",target_users:"Founders",startup_stage:"validation"},{id:Q,user_id:V,name:"Foreign"},{id:R,user_id:U,name:"Other owned"}];H.items=[{id:W,user_id:U,kind:"survey",project_id:P,updated_at:"2026-12-30T10:00:00Z",note:"preserved note"}];});
 it.each([null,"invalid",Q])("denies absent, malformed or foreign caller project %s",async(projectId)=>{expect((await post({...base,projectId})).status).toBe(projectId===Q?404:400);noSideEffects();});
 it("fails closed on owner/project read failure",async()=>{H.projectError=true;expect((await post(base)).status).toBe(503);noSideEffects();});
 it.each([{kind:"faq"},{project_id:R},{user_id:V}])("rejects wrong kind/project/owner regeneration %j",async(patch)=>{H.items[0]={...H.items[0],...patch};expect((await post({...base,regenerateId:W,expectedUpdatedAt:revision})).status).toBe(404);noSideEffects();});
 it("rejects missing and malformed regeneration instead of silently creating another draft",async()=>{expect((await post({...base,regenerateId:"invalid"})).status).toBe(400);H.items=[];expect((await post({...base,regenerateId:W,expectedUpdatedAt:revision})).status).toBe(404);noSideEffects();});
 it("rejects a stale tab or missing caller revision before quota/model",async()=>{
   expect((await post({...base,regenerateId:W})).status).toBe(409);noSideEffects();
   expect((await post({...base,regenerateId:W,expectedUpdatedAt:"2026-12-29T00:00:00Z"})).status).toBe(409);noSideEffects();
 });
 it("normal create uses verified project context and one existing quota/model path",async()=>{const r=await post(base);expect(r.status).toBe(200);expect(H.gate).toHaveBeenCalledTimes(1);expect(H.generate).toHaveBeenCalledWith(expect.any(Object),U,expect.objectContaining({projectId:P,project:{name:"Alpha",description:"Owned",problem:"Workflow",targetUsers:"Founders",stage:"validation"}}));expect(H.insert).toHaveBeenCalledWith(expect.objectContaining({project_id:P,user_id:U,kind:"survey"}));expect((await r.json()).item).toMatchObject({kind:"survey",project_id:P});});
 it("limit before provider or AI quota, release after blocked usage and failed generation",async()=>{
 H.plan.mockResolvedValue("free");H.rpc.mockResolvedValueOnce({data:"limit",error:null});expect((await post(base)).status).toBe(402);expect(H.gate).not.toHaveBeenCalled();expect(H.generate).not.toHaveBeenCalled();
 H.gate.mockResolvedValueOnce(new Response(null,{status:429}));expect((await post(base)).status).toBe(429);expect(H.rpc.mock.calls.some(c=>c[0]==="release_work_document")).toBe(true);
 H.rpc.mockClear();H.generate.mockResolvedValueOnce(null);expect((await post(base)).status).toBe(502);expect(H.rpc.mock.calls.map(c=>c[0])).toEqual(["reserve_work_document","release_work_document"]);
 });
 it("unknown finalization is not reported as unsaved; builder/trial entitlement is server supplied",async()=>{
 H.plan.mockResolvedValue("builder");H.rpc.mockImplementation(async(name)=>name==="reserve_work_document"?{data:"reserved",error:null}:name==="finish_work_document"?{data:null,error:{message:"transport"}}:{data:true,error:null});
 const r=await post(base);expect(r.status).toBe(503);expect(H.rpc.mock.calls[0][1].p_builder).toBe(true);expect(H.rpc.mock.calls.map(c=>c[0])).toEqual(["reserve_work_document","finish_work_document","release_work_document"]);
 });
 it("regeneration conditionally checks exact owner/project/kind/revision and returns actual persisted scope",async()=>{const r=await post({...base,regenerateId:W,expectedUpdatedAt:revision});expect(r.status).toBe(200);expect(H.plan).not.toHaveBeenCalled();expect(H.update).toHaveBeenCalledOnce();expect(H.insert).not.toHaveBeenCalled();expect(H.queries).toContainEqual(["work_items","updated_at","2026-12-30T10:00:00Z"]);expect((await r.json()).item).toMatchObject({id:W,project_id:P,kind:"survey",note:"preserved note",inputs:base.inputs});});
 it.each([false,true])("failed or concurrently changed regeneration never inserts fallback draft (error %s)",async(error)=>{H.updateError=error;H.updateConflict=!error;expect((await post({...base,regenerateId:W,expectedUpdatedAt:revision})).status).toBe(error?503:409);expect(H.insert).not.toHaveBeenCalled();});
});
