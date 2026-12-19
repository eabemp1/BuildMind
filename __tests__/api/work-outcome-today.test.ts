import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as json } from "@/app/api/ai/today-action/route";
import { POST as stream } from "@/app/api/ai/today-action/stream/route";
import { workOutcomePrompt } from "@/lib/work/outcomeContract";
const h=vi.hoisted(()=>{
 const user='d43972ac-e6aa-4e3a-b0cd-4f66dd8b6549';
 const ordinary='2e856a6c-449a-4591-8fd4-1006767ad949';
 const p1='d4154706-0254-4ced-b2e6-f151c40266bf',p2='345b59f5-89ea-4bbf-8a0a-49004002002b';
 const s={activeUser:user,activeProject:p1, outcome:'' as string, contexts:[] as string[], rpcs:[] as Record<string,unknown>[], history:true,experiment:false,mode:false,identity:false};
 const project={name:"Harbor Order Intake",title:"Harbor Order Intake",description:"A shared form for independent bakers taking custom orders",problem:"Bakery order details get lost across messages",target_users:"independent bakers",startup_stage:"MVP",created_at:"2026-10-03T10:00:00Z",current_mrr:0};
 const history=[
  {action_shown:"Write down two places where custom order questions arrive.",outcome:"completed",created_at:"2026-12-13T17:00:00Z",session_id:"today_action:history:1",stage:"MVP"},
  {action_shown:"List common cake order details in a notebook.",outcome:"completed",created_at:"2026-12-12T17:00:00Z",session_id:"today_action:history:2",stage:"MVP"},
 ];
 const make=(table:string)=>{
  let cols='', filter:Record<string,unknown>={}, mode='all', insert: Record<string,unknown> | undefined, update=false;
  const out=()=>{
   let data:unknown=mode==='all'?[]:null;
   if(table==='projects') {
    const pr=filter.id===p2?{...project,name:'Harbor Inventory',title:'Harbor Inventory'}:project;
    data=mode==='all'?[pr]:pr;
   }
   if(table==='user_behavior_state'&&filter.key==='test_mode')data={value:{on:s.mode}};
   if(s.experiment && filter.user_id===user && filter.project_id===p1 && table==='milestones') data=[{id:'m',status:'in_progress'}];
   if(s.experiment && filter.user_id===user && filter.project_id===p1 && table==='customer_experiments') data=[{id:'e',project_id:p1,milestone_id:'m',status:'decided',decision:'stop',goal:'PRIVATE EXPERIMENT EMAIL',updated_at:new Date(Date.now()-60_000).toISOString()}];
   if(table==='reflexion_learning_log'&&mode==='all'&&s.history)data=history;
   if(s.identity&&table==='reflexion_learning_log'&&mode==='one'&&insert) {
    data={id:insert.prediction_source==='founder_intelligence'?'predicted-identity':'shown-identity'};
   }
   if(s.identity&&table==='reflexion_learning_log'&&update&&filter.id==='predicted-identity'&&cols==='id')data=[];
   return {data,error:null,count:0};
  };
  let proxy:any;
  proxy=new Proxy({}, {get(_t, prop){
   if(prop==='then')return (resolve:any,reject:any)=>Promise.resolve(out()).then(resolve,reject);
   if(prop==='maybeSingle'||prop==='single')return ()=>{mode='one';return Promise.resolve(out());};
   if(prop==='select')return (a:string)=>{cols=a;return proxy;};
   if(prop==='eq')return (k:string,v:unknown)=>{filter[k]=v;return proxy;};
   if(prop==='insert')return (v:Record<string,unknown>)=>{insert=v;return proxy;};
   if(prop==='update')return ()=>{update=true;return proxy;};
   return ()=>proxy;
  }});
  return proxy;
 };
 const db={from:make,rpc:async (name:string,args:Record<string,unknown>)=>{
  if(name!=='list_work_outcomes_for_today') return {data:[],error:null};
  s.rpcs.push(args);
  return {data:args.p_user===user&&args.p_project===p1&&s.outcome?[{kind:s.outcome,day:'2026-12-15',note:'PRIVATE VOICE DATA',who:'PRIVATE NAME'}]:[],error:null};
 }};
 return {user,ordinary,p1,p2,s,db};
});
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:()=>h.db}));
vi.mock("@/app/api/ai/_planCheck",()=>({getRouteUser:async()=>({userId:h.s.activeUser,plan:"free"})}));
vi.mock("@/app/api/ai/_utils",()=>({hasAdminEnv:()=>true,enforceAndTrackAIUsage:async()=>{}}));
vi.mock("@/lib/promptRegistry",()=>({loadActivePrompts:async()=>{},getPromptForRequest:()=>({version:"local-smoke"})}));
vi.mock("@/lib/founderKnowledgeBase",()=>({searchFounderKnowledgeBase:async()=>[],buildKnowledgeBaseContext:()=>""}));
vi.mock("@/lib/todayGrounding",()=>({groundTargetUsers:async()=>[],wantsGrounding:()=>false,groundingPromptBlock:()=>""}));
vi.mock("@/lib/aiEvaluator",async importOriginal=>({...await importOriginal<typeof import('@/lib/aiEvaluator')>(),evaluateAIOutput:async()=>null}));
vi.mock("@/lib/reflexion", async (original) => ({
 ...await original<typeof import("@/lib/reflexion")>(),
 runReflexionLoop: async (seed: string) => {
   h.s.contexts.push(seed);
   return null;
 },
}));
vi.mock("@/lib/ai-providers",()=>({
 sanitizeModelOutput:(input:string)=>input.trim(), callModel:async()=>{throw Error("Network model disabled");},
 callModelJSON:async(msgs:{content:string}[])=>{
  const p=msgs.map(x=>x.content).join("\n");
  if(!p.includes("Give me today's single most important task"))return {verdict:"pass",reason:"Scoped and concrete.",overall_score:92};
  h.s.contexts.push(p);
  const no=p.includes('No reply yet'),yes=p.includes('They replied');
  const variant=no?"Rewrite one Harbor Order Intake opening question for an independent baker on WhatsApp.":yes?"Ask one responding independent baker on WhatsApp to describe their last custom order for Harbor Order Intake.":"Write down one detail that independent bakers need when accepting a Harbor Order Intake order.";
  const kind=p.match(/"kind": "([a-z_]+)"/)?.[1]??'outreach';
  return {kind,task:variant,first_step:"Open the Harbor Order Intake draft.",done_when:"One concrete question is written down.",minutes:10,rationale:"Because order details get lost across messages.",platform:"WhatsApp",count:1,user_type:"independent baker",draft:"Hi! I'm working on Harbor Order Intake. What details were hardest to keep track of on your last custom order?"};
 },
}));
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
async function run(project:string,user:string, toggle="1") {
 h.s.contexts=[];h.s.rpcs=[];
 h.s.activeUser=user;h.s.activeProject=project;
 vi.stubEnv("WORK_OUTCOME_LINEAGE","1");vi.stubEnv("WORK_OUTCOME_TODAY_CONTEXT",toggle);vi.stubEnv("WORK_OUTCOME_PILOT_USERS",h.user);
 vi.stubGlobal("fetch",vi.fn(async()=>{throw new Error("LOCAL TEST: network blocked");}));
 const res=await stream(new Request("http://localhost/api/ai/today-action/stream",{method:"POST",body:JSON.stringify({userId:user,projectId:project,stage:"MVP",acknowledgeDebt:true,dayKey:"2026-12-15",clientHour:9})}));
 expect(res.headers.get("content-type")).toContain("text/event-stream");
 const raw=await res.text();
 const events=raw.trim().split("\n\n").map(x=>{const l=x.split("\n");return {event:l[0]?.slice(7),payload:JSON.parse(l[1]?.slice(6)||"{}")};});
 const done=events.find(x=>x.event==="done");
 expect(done,JSON.stringify(events).slice(-1800)).toBeDefined();
 expect(done?.payload?.data?.action).toBeTruthy();
 const title=workOutcomePrompt([{day:'2026-12-15',kind:'no_reply'}]).split('\n')[0];
 const occurrences=h.s.contexts[0]?.split(title).length-1||0;
 return {events, occurrences,output:done?.payload?.data,context:h.s.contexts[0]??""};
}
describe("Work-to-Today, actual generation routes with simulated providers",()=>{
 it("returns the shown action ID in both response fields on JSON and stream", async () => {
  h.s.identity=true;h.s.history=true;h.s.outcome="no_reply";
  try {
    const streamed=await run(h.p1,h.user);
    expect(streamed.output?.log_row_id).toBe("shown-identity");
    expect(streamed.output?.intelligence?.recommendation_id).toBe("shown-identity");
    const res=await json(new Request("http://localhost/api/ai/today-action",{
      method:"POST",body:JSON.stringify({userId:h.user,projectId:h.p1,stage:"MVP",acknowledgeDebt:true,dayKey:"2026-12-15",clientHour:9}),
    }));
    expect(res.status).toBe(200);
    const {data}=await res.json();
    expect(data?.log_row_id).toBe("shown-identity");
    expect(data?.intelligence?.recommendation_id).toBe("shown-identity");
  } finally { h.s.identity=false; }
 },20000);
 it("the JSON fallback reaches its model boundary once with first-run Work context", async () => {
  h.s.history=false;
  h.s.outcome="no_reply";
  h.s.contexts=[];
  h.s.rpcs=[];
  h.s.activeUser=h.user;
  vi.stubEnv("WORK_OUTCOME_LINEAGE","1");
  vi.stubEnv("WORK_OUTCOME_TODAY_CONTEXT","1");
  vi.stubEnv("WORK_OUTCOME_PILOT_USERS",h.user);
  vi.stubGlobal("fetch",vi.fn(async()=>{throw Error("Test network disabled");}));
  const r=await json(new Request("http://localhost/api/ai/today-action",{
    method:"POST",body:JSON.stringify({userId:h.user,projectId:h.p1,stage:"MVP",acknowledgeDebt:true,dayKey:"2026-12-15",clientHour:9}),
  }));
  expect(r.status).toBe(200);
  expect((await r.json()).success).toBe(true);
  expect(h.s.rpcs).toHaveLength(1);
  expect(h.s.contexts).toHaveLength(1);
  expect(h.s.contexts[0]).toContain("No reply yet");
  expect(h.s.contexts[0].split(workOutcomePrompt([{day:"2026-12-15",kind:"no_reply"}]).split("\n")[0])).toHaveLength(2);
 });
 it("fresh actions only see confirmed Work outcomes once in the correct authorized project",async()=>{
  h.s.history=true;h.s.outcome='no_reply';
  const shown=await run(h.p1,h.user);
  expect(shown.occurrences).toBe(1);expect(shown.context).toContain("No reply yet");
  expect(shown.context).not.toMatch(/PRIVATE NAME|PRIVATE VOICE DATA/);
  expect(h.s.rpcs).toHaveLength(1);
  h.s.outcome='replied';
  const correction=await run(h.p1,h.user);
  expect(correction.occurrences).toBe(1);expect(correction.context).toContain('They replied');expect(correction.output?.action).not.toBe(shown.output?.action);expect(correction.context).not.toContain("No reply yet");
  const other=await run(h.p2,h.user);
  expect(other.occurrences).toBe(0);
  const denied=await run(h.p1,h.ordinary);
  expect(denied.occurrences).toBe(0);expect(h.s.rpcs).toHaveLength(0);
  h.s.outcome='';
  const withdrawn=await run(h.p1,h.user);
  expect(withdrawn.occurrences).toBe(0);
 },20000);
 it("a first-generation action uses confirmed Work, but no-evidence first-run still uses the bank",async()=>{
  h.s.history=false;h.s.outcome='no_reply';
  const first=await run(h.p1,h.user);
  expect(h.s.rpcs).toHaveLength(1);
  expect(h.s.contexts).toHaveLength(1);
  expect(first.occurrences).toBe(1);
  expect(first.context).toContain("No reply yet");
  h.s.outcome='';
  const withoutEvidence=await run(h.p1,h.user);
  expect(withoutEvidence.occurrences).toBe(0);
  expect(h.s.contexts).toHaveLength(0);
 },10000);
 it("both first-run routes admit a stopped experiment only for the opted-in live project",async()=>{
  h.s.history=false;h.s.outcome='';h.s.experiment=true;
  const stop="Do not restart it";
  try {
    const signedIn=await run(h.p1,h.user);
    expect(signedIn.context).toContain(stop);
    expect(signedIn.context).not.toContain("PRIVATE EXPERIMENT EMAIL");
    expect((await run(h.p1,h.ordinary)).context).not.toContain(stop);
    expect((await run(h.p2,h.user)).context).not.toContain(stop);
    expect((await run(h.p1,h.user,"0")).context).not.toContain(stop);
    h.s.mode=true;
    expect((await run(h.p1,h.user)).context).not.toContain(stop);
    h.s.mode=false;h.s.contexts=[];
    const res=await json(new Request("http://localhost/api/ai/today-action",{
      method:"POST",body:JSON.stringify({userId:h.user,projectId:h.p1,stage:"MVP",acknowledgeDebt:true,dayKey:"2026-12-15",clientHour:9}),
    }));
    expect(res.status).toBe(200);
    expect((await res.json()).success).toBe(true);
    expect(h.s.contexts.join("\n")).toContain(stop);
  } finally { h.s.experiment=false;h.s.mode=false; }
 },15000);
});
