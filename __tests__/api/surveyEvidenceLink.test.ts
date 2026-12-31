import { describe,it,expect,vi,beforeEach } from "vitest";
import { createHash } from "node:crypto";
import { canonicalSurveyPayload } from "@/lib/work/surveyEvidence";
const h=vi.hoisted(()=>({user:"aaaaaaaa-0000-4000-8000-000000000000",scope:"live",tables:{} as Record<string,any[]>,rpc:vi.fn()}));
vi.mock("@/app/api/ai/_planCheck",()=>({getRouteUser:async()=>({userId:h.user})}));
vi.mock("@/app/api/ai/_utils",()=>({hasAdminEnv:()=>true}));
vi.mock("@/lib/work/outcomePilot",()=>({workOutcomePilotEnabledFor:()=>true}));
vi.mock("@/lib/work/outcomeServer",()=>({checkLiveWorkProject:async()=>({state:h.scope,snapshot:["Live",null,null]})}));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:()=>({rpc:h.rpc,from(table:string){
  let rows=[...(h.tables[table]??[])];let limit=Infinity;
  const q:any={select:()=>q,eq:(k:string,v:unknown)=>{rows=rows.filter(x=>x[k]===v);return q;},order:()=>q,limit:(n:number)=>{limit=n;return q;},
    maybeSingle:async()=>({data:rows[0]??null,error:null}),then:(resolve:any)=>resolve({data:rows.slice(0,limit),error:null,count:rows.length})};return q;
}})}));
const workId="aaaaaaaa-1111-4111-8111-111111111111",projectId="aaaaaaaa-2222-4222-8222-222222222222",experimentId="aaaaaaaa-3333-4333-8333-333333333333",operationId="aaaaaaaa-4444-4444-8444-444444444444";
const payload={title:"Survey",sections:[{heading:"Questions",bullets:["What happened?"]}],variants:[],needs:[]};
const revision=createHash("sha256").update(canonicalSurveyPayload(payload)).digest("hex");
const base={workId,projectId,experimentId,operationId,revision,correctsOperation:null,observation:"workaround_observed",confirmed:true,permissionConfirmed:true};
const req=(body:unknown)=>new Request("https://example.invalid/api/work/survey-evidence",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
const get=()=>new Request("https://example.invalid/api/work/survey-evidence?"+new URLSearchParams({workId,projectId}));
describe("explicit survey observation contract",()=>{
  beforeEach(()=>{
    process.env.WORK_SURVEY_EVIDENCE="1";h.scope="live";h.rpc.mockReset();
    h.tables={work_items:[{id:workId,user_id:h.user,project_id:projectId,kind:"survey",payload}],customer_experiments:[{id:experimentId,user_id:h.user,project_id:projectId,status:"running",goal:"Test workaround"},{id:"foreign",user_id:"other",project_id:projectId,status:"running",goal:"Foreign"}],survey_observation_receipts:[]};
  });
  it("defaults off without reading or writing survey evidence",async()=>{
    delete process.env.WORK_SURVEY_EVIDENCE;
    const {GET,POST}=await import("@/app/api/work/survey-evidence/route");
    expect((await GET(get())).status).toBe(404);
    expect((await POST(req(base))).status).toBe(404);
    expect(h.rpc).not.toHaveBeenCalled();
  });
  it("explicit opt-in reveals persisted draft and owner-scoped experiments",async()=>{
    const {GET}=await import("@/app/api/work/survey-evidence/route");
    const r=await GET(get());expect(r.status).toBe(200);expect(await r.json()).toMatchObject({workId,projectId,revision,receipt:null,experiments:[{id:experimentId,goal:"Test workaround"}]});expect(h.rpc).not.toHaveBeenCalled();
  });
  it("rejects raw answers, missing permission/confirmation, stale draft, foreign artifact and test mode",async()=>{
    const {POST}=await import("@/app/api/work/survey-evidence/route");
    expect((await POST(req({...base,answers:["private"]}))).status).toBe(400);
    expect((await POST(req({...base,permissionConfirmed:false}))).status).toBe(400);
    expect((await POST(req({...base,confirmed:false}))).status).toBe(400);
    expect((await POST(req({...base,revision:"0".repeat(64)}))).status).toBe(409);
    h.tables.work_items[0].user_id="other";expect((await POST(req(base))).status).toBe(404);
    h.tables.work_items[0].user_id=h.user;h.scope="inactive";expect((await POST(req(base))).status).toBe(403);
    expect(h.rpc).not.toHaveBeenCalled();
  });
  it("passes fixed category and actual persisted artifact to atomic RPC, returns scoped receipt",async()=>{
    const {POST}=await import("@/app/api/work/survey-evidence/route");
    h.rpc.mockImplementation(async()=>{h.tables.survey_observation_receipts=[{user_id:h.user,project_id:projectId,work_id:workId,experiment_id:experimentId,operation_id:operationId,revision,observation:"workaround_observed",evidence_id:"ev"}];return {data:"created",error:null};});
    const r=await POST(req(base));expect(r.status).toBe(201);
    expect(h.rpc).toHaveBeenCalledWith("save_survey_observation",expect.objectContaining({p_user:h.user,p_project:projectId,p_work:workId,p_experiment:experimentId,p_payload:payload,p_revision:revision,p_permission:true,p_confirmed:true,p_observation:"workaround_observed"}));
    expect(await r.json()).toMatchObject({ok:true,workId,projectId,operationId,receipt:{operationId,active:true}});
    expect(JSON.stringify(h.rpc.mock.calls)).not.toContain("Recorded response");
  });
  it("does not misrepresent a removed projection on replay",async()=>{
    const {POST}=await import("@/app/api/work/survey-evidence/route");
    h.rpc.mockResolvedValue({data:"replayed",error:null});
    h.tables.survey_observation_receipts=[{user_id:h.user,project_id:projectId,work_id:workId,experiment_id:experimentId,operation_id:operationId,revision,observation:"workaround_observed",evidence_id:null}];
    const r=await POST(req(base));expect(r.status).toBe(200);expect(await r.json()).toMatchObject({receipt:{active:false}});
  });
});
