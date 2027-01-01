import {beforeEach,describe,it,expect,vi} from "vitest";
import {GET} from "@/app/api/founder-context/mirror/route";
const mocks=vi.hoisted(()=>({user:vi.fn(),admin:vi.fn(),intelligence:vi.fn(),behavioral:vi.fn()}));
vi.mock("@/lib/supabase/server",()=>({createClient:async()=>({auth:{getUser:mocks.user}})}));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:mocks.admin}));
vi.mock("@/lib/founderIntelligence",()=>({loadFounderIntelligence:mocks.intelligence}));
vi.mock("@/lib/behavioralLayers",()=>({loadBehavioralContext:mocks.behavioral}));
vi.mock("@/lib/founderMirror",()=>({buildFounderMirror:()=>({may_be_wrong_about:[]})}));
vi.mock("@/lib/founderRelationships",()=>({buildStartupRelationshipGraph:()=>({nodes:[],edges:[]}),traceRelationshipChain:()=>({})}));
vi.mock("@/lib/learningLoop",()=>({getFounderIntelligenceAccuracy:async()=>({})}));
const owner="11111111-1111-4111-8111-111111111111",project="22222222-2222-4222-8222-222222222222",peer="33333333-3333-4333-8333-333333333333";
const rows=Array.from({length:8},(_,i)=>({id:`r${i}`,user_id:owner,project_id:project,note:i===7?"[test run] demo":"Recorded report",today_action:"Send a message",created_at:new Date().toISOString(),outcome:i===6?null:"completed"}));
const ok=(data:unknown,count?:number)=>({data,count,error:null as unknown});
type Result=ReturnType<typeof ok>;
function query(result:Result){
  const q={select:vi.fn(),eq:vi.fn(),gte:vi.fn(),lte:vi.fn(),order:vi.fn(),limit:vi.fn(),maybeSingle:vi.fn().mockResolvedValue(result),then:(r:(d:Result)=>unknown,e:(e:unknown)=>unknown)=>Promise.resolve(result).then(r,e),update:vi.fn(),insert:vi.fn()};
  for(const k of ["select","eq","gte","lte","order","limit","update","insert"] as const)q[k].mockReturnValue(q);
  return q;
}
function setup(overrides:Record<string,Result>={}){
 const results={project:ok({id:project,user_id:owner,name:"Product"}),notes:ok(rows,8),recent:ok(rows,8),mode:ok(null),milestones:ok([]),tasks:ok([]),profiles:ok(null),account:ok([]),...overrides};
 const q=Object.fromEntries(Object.entries(results).map(([k,v])=>[k,query(v)]));
 let projects=0,reflections=0;
 const from=vi.fn((table:string)=>table==="projects"?q[projects++?"account":"project"]:table==="reflections"?q[reflections++?"recent":"notes"]:q[table==="user_behavior_state"?"mode":table]);
 mocks.admin.mockReturnValue({from});
 return {q,from};
}
const get=(p=project,o=owner)=>new Request(`https://example.invalid/api/founder-context/mirror?projectId=${p}&expectedOwner=${o}`);
beforeEach(()=>{
 vi.resetAllMocks();
 mocks.user.mockResolvedValue({data:{user:{id:owner}},error:null});
 mocks.intelligence.mockResolvedValue({founder:{pattern_stats:[{label:"outreach",total:6,completed:6}]},execution_state:{momentum:{score:50}},startup:{stalled_milestones:[],active_milestones:[]}});
 mocks.behavioral.mockResolvedValue({execution:{strengths:[{category:"outreach",totalTasks:6,completionRate:1}],avoidanceZones:[]},archetype:null});
});
describe("project-scoped Mirror GET",()=>{
 it("shares exact eligible rows, excludes tagged and unknown evidence, does not write",async()=>{
   const {q}=setup(); const response=await GET(get());
   expect(response.status).toBe(200);expect(response.headers.get("Cache-Control")).toBe("private, no-store");
   const data=await response.json();
   expect(data.data.evidence_comparison).toMatchObject({sampleSize:6,excludedUnknown:1,status:"compared",compared:1,differences:[]});
   const preload=mocks.intelligence.mock.calls[0][3], snapshot=mocks.behavioral.mock.calls[0][5];
   expect(snapshot.rows).toBe(preload.reflections);expect(snapshot.now).toBe(preload.now);
   expect(preload.writeDecisionCache).toBe(false);expect(preload.reflections.map((r:typeof rows[number])=>r.id)).toEqual(rows.slice(0,6).map(r=>r.id));
   for(const key of ["notes","recent","project"])expect(q[key].eq).toHaveBeenCalledWith("user_id",owner);
   for(const key of ["notes","recent"])expect(q[key].eq).toHaveBeenCalledWith("project_id",project);
   for(const query of Object.values(q)){expect(query.update).not.toHaveBeenCalled();expect(query.insert).not.toHaveBeenCalled();}
 });
 it("rejects foreign project and expected owner before broader evidence reads",async()=>{
   const {from}=setup({project:ok(null)}); expect((await GET(get())).status).toBe(404);expect(from.mock.calls).toEqual([["projects"]]);
   from.mockClear();expect((await GET(get(project,peer))).status).toBe(409);expect(from).not.toHaveBeenCalled();
 });
 it.each([{recent:ok(rows,10)},{recent:{data:null,count:0,error:"read failed"}},{recent:ok([{...rows[0],project_id:null}],1)},{notes:ok(rows,1001)}])("returns unavailable instead of false calibration for %j",async(overrides)=>{
   setup(overrides);expect((await GET(get())).status).toBe(503);expect(mocks.intelligence).not.toHaveBeenCalled();
 });
 it("returns real calibration only on confirmed empty evidence",async()=>{setup({recent:ok([],0),notes:ok([],0)});const response=await GET(get());expect(response.status).toBe(200);expect((await response.json()).gate).toMatchObject({gated:true,realCount:0});});
 it("fails closed on unknown mode and excludes simulated account",async()=>{setup({mode:{data:null,error:"unavailable"}});expect((await GET(get())).status).toBe(503);setup({mode:ok({value:{on:true}})});expect((await (await GET(get())).json()).gate.reason).toBe("test_run");});
});
