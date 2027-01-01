import {beforeEach,afterEach,describe,it,expect,vi} from "vitest";
import {GET,POST} from "@/app/api/progress/milestones/cue/route";
import {cueStateKey,EVIDENCE_CUE_PREF} from "@/lib/evidenceCue";
const mocks=vi.hoisted(()=>({user:vi.fn(),admin:vi.fn()}));
vi.mock("@/lib/supabase/server",()=>({createClient:async()=>({auth:{getUser:mocks.user}})}));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:mocks.admin}));
const owner="11111111-1111-4111-8111-111111111111",project="22222222-2222-4222-8222-222222222222",foreign="33333333-3333-4333-8333-333333333333",exp="44444444-4444-4444-8444-444444444444",ev="55555555-5555-4555-8555-555555555555",prior="66666666-6666-4666-8666-666666666666";
const now="2026-12-31T12:00:00.000Z",day="2026-12-31",date="2026-12-31T11:00:00.000Z",old="2026-12-28T00:00:00.000Z";
const cookieUser={data:{user:{id:owner,user_metadata:{plan:"free"}}},error:null};
const base="https://example.invalid/api/progress/milestones/cue";
const get=(p=project,d=day)=>new Request(`${base}?projectId=${p}&dayKey=${d}`);
const scopedGet=(p=project,u=owner,d=day)=>new Request(`${base}?projectId=${p}&dayKey=${d}&expectedOwner=${u}`);
const scopedPost=(e=ev,p=project,u=owner)=>new Request(base,{method:"POST",headers:{"Origin":"https://example.invalid","Content-Type":"application/json"},body:JSON.stringify({action:"dismiss",evidenceId:e,projectId:p,dayKey:day,expectedOwner:u})});
const post=(e=ev,p=project,origin="https://example.invalid")=>new Request(base,{method:"POST",headers:{"Origin":origin,"Content-Type":"application/json"},body:JSON.stringify({action:"dismiss",evidenceId:e,projectId:p,dayKey:day})});
type Result={data:unknown;error:unknown;count?:number};
const projectRow={id:project,user_id:owner,name:"Booking app",description:null,problem:null};
const experiment={id:exp,project_id:project,status:"running",decision:null};
const event={id:ev,experiment_id:exp,who:"Private person",detail:"Private note",kind:"interview_completed",created_at:date,synthetic:false,corrects_id:null,work_item_id:null,conversation_person_id:null};
const receipt={user_id:owner,project_id:project,created_at:date,day_key:day};
function query(result:Result){
 const q={select:vi.fn(),eq:vi.fn(),in:vi.fn(),not:vi.fn(),order:vi.fn(),limit:vi.fn(),update:vi.fn(),insert:vi.fn(),maybeSingle:vi.fn().mockResolvedValue(result),then:(r:(d:Result)=>unknown,e:(e:unknown)=>unknown)=>Promise.resolve(result).then(r,e)};
 for(const k of ["select","eq","in","not","order","limit","update","insert"] as const)q[k].mockReturnValue(q);
 return q;
}
const ok=(data:unknown,count?:number):Result=>({data,error:null,count});
function setup(overrides:Partial<Record<string,Result>>={}){
 const values:Record<string,Result>={
  pref:ok({user_id:owner,key:EVIDENCE_CUE_PREF,value:true}),project:ok(projectRow),mode:ok(null),quiet:ok({user_id:owner,quiet_days:[],days_inactive:0}),state:ok(null),
  receipt:ok([receipt]),experiments:ok([experiment],1),events:ok([event],1),write:ok({key:cueStateKey(project)}),...overrides};
 const q=Object.fromEntries(Object.entries(values).map(([k,v])=>[k,query(v)]));
 let behavior=0;
 const from=vi.fn((table:string)=>{
   if(table==="user_behavior_state")return q[["pref","mode","state","write"][behavior++]];
   return q[({projects:"project",founder_context:"quiet",today_checkin_receipts:"receipt",customer_experiments:"experiments",experiment_events:"events"} as Record<string,string>)[table]];
 });
 mocks.admin.mockReturnValue({from});return{q,from};
}
beforeEach(()=>{vi.resetAllMocks();vi.useFakeTimers();vi.setSystemTime(new Date(now));vi.stubEnv("NEXT_PUBLIC_APP_URL","https://example.invalid");mocks.user.mockResolvedValue(cookieUser);});
afterEach(()=>{vi.useRealTimers();vi.unstubAllEnvs();});
describe("opt-in read-only evidence follow-up",()=>{
 it("default off, absent or malformed preference makes no further reads and no writes",async()=>{
   for(const val of [null,{user_id:owner,key:EVIDENCE_CUE_PREF,value:false},{user_id:owner,key:EVIDENCE_CUE_PREF,value:"true"}]){
     const {from,q}=setup({pref:ok(val)});
     expect(await (await GET(get())).json()).toEqual({cue:null});
     expect(from.mock.calls).toEqual([["user_behavior_state"]]);
     expect(q.pref.eq).toHaveBeenCalledWith("key",EVIDENCE_CUE_PREF);
     expect(q.write.insert).not.toHaveBeenCalled();
   }
 });
 it("requires authentication and adjacent canonical local date",async()=>{
   const {from}=setup();mocks.user.mockResolvedValueOnce({data:{user:null},error:null});
   expect((await GET(get())).status).toBe(401);
   expect((await GET(get("bad"))).status).toBe(400);
   expect((await GET(get(project,"2026-12-01"))).status).toBe(400);expect(from).not.toHaveBeenCalled();
 });
 it("free users get fixed cue, exact scope and repeatable refresh without any mutation",async()=>{
   for(let i=0;i<2;i++){
    const {q}=setup();const response=await GET(get());
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await response.json()).toEqual({cue:{evidenceId:ev,experimentId:exp,recordedAt:date}});
    expect(q.project.eq).toHaveBeenCalledWith("user_id",owner);
    expect(q.receipt.eq).toHaveBeenCalledWith("project_id",project);
    expect(q.receipt.not).toHaveBeenCalledWith("score_result","is",null);
    expect(q.experiments.eq).toHaveBeenCalledWith("user_id",owner);
    expect(q.events.eq).toHaveBeenCalledWith("user_id",owner);
    expect(q.write.update).not.toHaveBeenCalled();expect(q.write.insert).not.toHaveBeenCalled();
   }
 });
 it("new scoped clients can see booked guidance before any interview; old cached clients remain interview-only",async()=>{
  let {q}=setup({events:ok([{...event,kind:"booked"}],1)});
  expect(await (await GET(scopedGet())).json()).toEqual({scope:{ownerId:owner,projectId:project,dayKey:day},cue:{kind:"booked",evidenceId:ev,experimentId:exp,recordedAt:date}});
  expect(q.write.insert).not.toHaveBeenCalled();
  ({q}=setup({events:ok([{...event,kind:"booked"}],1)}));
  expect(await (await GET(get())).json()).toEqual({cue:null});
  ({q}=setup({events:ok([{...event,kind:"booked"}],1)}));
  expect((await POST(post())).status).toBe(409);expect(q.write.insert).not.toHaveBeenCalled();
  ({q}=setup({events:ok([{...event,kind:"booked"}],1)}));
  expect(await (await POST(scopedPost())).json()).toEqual({dismissed:true});
  expect(q.write.insert).toHaveBeenCalledTimes(1);
  const {from}=setup();expect((await GET(scopedGet(project,foreign))).status).toBe(409);
  expect((await POST(scopedPost(ev,project,foreign))).status).toBe(409);expect(from).not.toHaveBeenCalled();
 });
 it("a same-contact completion after dismissed prep is new evidence, not a repeated booking",async()=>{
  const bookingDate="2026-12-31T09:00:00.000Z",dismissedAt="2026-12-31T10:00:00.000Z";
  const before={...event,id:prior,kind:"booked",created_at:bookingDate};
  const state=ok({user_id:owner,key:cueStateKey(project),value:{version:1,lastDismissedAt:dismissedAt,dismissed:[prior]},updated_at:dismissedAt});
  setup({state,events:ok([before,event],2)});
  expect((await (await GET(scopedGet())).json()).cue).toMatchObject({kind:"interview_completed",evidenceId:ev});
  setup({state,events:ok([before,{...event,who:"different"}],2)});
  expect((await (await GET(scopedGet())).json()).cue).toBeNull();
 });
 it("quiet, simulation, missing check-in, foreign or failed reads cannot produce a cue",async()=>{
   for(const patch of [
    {quiet:ok({user_id:owner,quiet_days:[day],days_inactive:0})},
    {quiet:ok({user_id:owner,quiet_days:"bad",days_inactive:0})},
    {quiet:ok(null)},{quiet:{data:null,error:"missing column"}},
    {mode:ok({user_id:owner,key:"test_mode",value:{on:true}})},{mode:ok({user_id:owner,key:"test_mode",value:{on:"false"}})},
    {project:ok({...projectRow,description:"synthetic demo"})},{project:ok(null)},
    {project:ok({...projectRow,user_id:foreign})},{receipt:ok([])},
    {receipt:ok([{...receipt,project_id:foreign}])},{events:ok([event],2)},
    {events:ok([{...event,synthetic:true}],1)}
   ]){const {q}=setup(patch);const r=await GET(get());expect((await r.json()).cue??null).toBeNull();expect(q.write.insert).not.toHaveBeenCalled();}
 });
 it("dismissal validates origin and current evidence, then inserts exact namespaced state only on explicit click",async()=>{
   let {from}=setup();expect((await POST(post(ev,project,"https://other.invalid"))).status).toBe(403);expect(from).not.toHaveBeenCalled();
   let {q}=setup();expect((await POST(post(prior))).status).toBe(409);expect(q.write.insert).not.toHaveBeenCalled();
   ({q}=setup());const res=await POST(post());expect(await res.json()).toEqual({dismissed:true});
   expect(q.write.insert).toHaveBeenCalledWith({user_id:owner,key:cueStateKey(project),value:{version:1,lastDismissedAt:now,dismissed:[ev]}});
 });
 it("accepts only configured browser origin across TLS termination and fails closed on missing production config",async()=>{
   vi.stubEnv("NEXT_PUBLIC_APP_URL","https://example.invalid");
   const body={action:"dismiss",evidenceId:ev,projectId:project,dayKey:day};
   const internal=(origin:string)=>new Request("http://127.0.0.1:3000/api/progress/milestones/cue",{method:"POST",headers:{Origin:origin,"Content-Type":"application/json"},body:JSON.stringify(body)});
   let {q}=setup();expect((await POST(internal("http://127.0.0.1:3000"))).status).toBe(403);expect(q.write.insert).not.toHaveBeenCalled();
   ({q}=setup());expect(await (await POST(internal("https://example.invalid"))).json()).toEqual({dismissed:true});
   expect(q.write.insert).toHaveBeenCalledTimes(1);
   vi.stubEnv("NEXT_PUBLIC_APP_URL","");vi.stubEnv("NODE_ENV","production");
   const {from}=setup();expect((await POST(post())).status).toBe(403);expect(from).not.toHaveBeenCalled();
 });
 it("saved dismissal/cooldown hides repeat, and explicit update uses owner/project/updated_at CAS",async()=>{
   const state={version:1,lastDismissedAt:now,dismissed:[ev]};
   let {q}=setup({state:ok({user_id:owner,key:cueStateKey(project),value:state,updated_at:now})});
   expect(await (await GET(get())).json()).toEqual({cue:null});expect(q.write.update).not.toHaveBeenCalled();
   const oldState={version:1,lastDismissedAt:old,dismissed:[prior]};
   ({q}=setup({state:ok({user_id:owner,key:cueStateKey(project),value:oldState,updated_at:old})}));
   expect(await (await POST(post())).json()).toEqual({dismissed:true});
   expect(q.write.eq).toHaveBeenCalledWith("user_id",owner);
   expect(q.write.eq).toHaveBeenCalledWith("key",cueStateKey(project));
   expect(q.write.eq).toHaveBeenCalledWith("updated_at",old);
   expect(q.write.update).toHaveBeenCalledWith({value:{version:1,lastDismissedAt:now,dismissed:[prior,ev]}});
   ({q}=setup({state:ok({user_id:owner,key:cueStateKey(project),value:oldState,updated_at:old}),write:ok(null)}));
   expect((await POST(post())).status).toBe(409);expect(q.write.insert).not.toHaveBeenCalled();
 });
 it("another authenticated owner has an independent preference, project and dismissal key",async()=>{
   mocks.user.mockResolvedValue({data:{user:{id:foreign,user_metadata:{plan:"free"}}},error:null});
   let {q}=setup({pref:ok({user_id:foreign,key:EVIDENCE_CUE_PREF,value:true}),project:ok(null)});
   expect((await GET(get())).status).toBe(404);expect(q.write.insert).not.toHaveBeenCalled();
   ({q}=setup({pref:ok({user_id:foreign,key:EVIDENCE_CUE_PREF,value:true}),project:ok({...projectRow,id:foreign,user_id:foreign}),
    quiet:ok({user_id:foreign,quiet_days:[],days_inactive:0}),receipt:ok([{...receipt,user_id:foreign,project_id:foreign}]),
    experiments:ok([{...experiment,project_id:foreign}],1),write:ok({key:cueStateKey(foreign)})}));
   expect(await (await POST(post(ev,foreign))).json()).toEqual({dismissed:true});
   expect(q.write.insert).toHaveBeenCalledWith({user_id:foreign,key:cueStateKey(foreign),value:{version:1,lastDismissedAt:now,dismissed:[ev]}});
 });
 it("a corrected or newer result cannot be dismissed as an old event; failed durable writes not confirmed",async()=>{
  const retraction={...event,id:prior,kind:"retracted",corrects_id:ev,created_at:now};
  let {q}=setup({events:ok([event,retraction],2)});expect((await POST(post())).status).toBe(409);expect(q.write.insert).not.toHaveBeenCalled();
  ({q}=setup({write:{data:null,error:{code:"23505"}}}));expect((await POST(post())).status).toBe(409);
  setup({write:{data:null,error:{code:"XX000"}}});expect((await POST(post())).status).toBe(503);
 });
});
