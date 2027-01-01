import {NextResponse} from "next/server";
import {createClient} from "@/lib/supabase/server";
import {createAdminClient} from "@/lib/supabase/admin";
import {cleanId} from "@/lib/experiments";
import {readCompleteExperimentEvents} from "@/lib/experimentsServer";
import {projectSaysSimulated,TEST_MODE_KEY} from "@/lib/testMode";
import {EVIDENCE_CUE_PREF,cueStateKey,validDay,quietAllowsCue,readCueState,latestEvidenceCue,visibleEvidenceCue,dismissedCueState,type CueState,type EvidenceCue} from "@/lib/evidenceCue";
import {EXPERIMENT_LIMIT,EVENT_LIMIT} from "@/lib/evidenceMilestones";
import {streakDayKey} from "@/lib/streak";

export const runtime="nodejs";
export const dynamic="force-dynamic";
const json=(body:object,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
type Loaded={state:"hidden"|"unavailable"|"not_found"}|{state:"visible";cue:EvidenceCue;stored:CueState|null;updatedAt:string|null};
type DB=ReturnType<typeof createAdminClient>;
async function authenticatedOwner():Promise<string|null>{
  const client=await createClient();
  const {data,error}=await client.auth.getUser();
  return !error&&data.user?.id?data.user.id:null;
}
/** Hostless/portable TLS may terminate before Next sees Request.url. The
 * configured public app origin is the sole production CSRF target; do not
 * infer it from arbitrary Host or forwarded headers. */
function allowedWriteOrigin(request:Request):boolean{
  const origin=request.headers.get("origin");
  if(!origin)return false;
  try{
    const configured=process.env.NEXT_PUBLIC_APP_URL?.trim();
    if(configured){
      const target=new URL(configured);
      return (target.protocol==="https:"||(process.env.NODE_ENV!=="production"&&target.protocol==="http:"))&&!target.username&&!target.password&&origin===target.origin;
    }
    return process.env.NODE_ENV!=="production"&&origin===new URL(request.url).origin;
  }catch{return false;}
}
const dayOK=(day:unknown,now:number):day is string=>validDay(day)&&Math.abs(Date.parse(day)-Date.parse(streakDayKey(new Date(now))))<=86400000;

async function load(db:DB,userId:string,projectId:string,day:string,now:number,allowBooking:boolean):Promise<Loaded>{
  // Check the exact owner-owned opt-in first; no further reads for default off.
  const pref=await db.from("user_behavior_state").select("user_id,key,value").eq("user_id",userId).eq("key",EVIDENCE_CUE_PREF).maybeSingle();
  if(pref.error)return {state:"unavailable"};
  if(pref.data&& (pref.data.user_id!==userId||pref.data.key!==EVIDENCE_CUE_PREF))return {state:"unavailable"};
  if(pref.data?.value!==true)return {state:"hidden"};
  const key=cueStateKey(projectId);
  const [project,mode,quiet,stored]=await Promise.all([
    db.from("projects").select("id,user_id,name,description,problem").eq("id",projectId).eq("user_id",userId).maybeSingle(),
    db.from("user_behavior_state").select("user_id,key,value").eq("user_id",userId).eq("key",TEST_MODE_KEY).maybeSingle(),
    db.from("founder_context").select("user_id,quiet_days,days_inactive").eq("user_id",userId).maybeSingle(),
    db.from("user_behavior_state").select("user_id,key,value,updated_at").eq("user_id",userId).eq("key",key).maybeSingle(),
  ]);
  if(project.error||mode.error||quiet.error||stored.error)return {state:"unavailable"};
  if(!project.data)return {state:"not_found"};
  if(project.data.id!==projectId||project.data.user_id!==userId||quiet.data?.user_id!==userId)return {state:"unavailable"};
  if(mode.data&&(mode.data.user_id!==userId||mode.data.key!==TEST_MODE_KEY))return {state:"unavailable"};
  if(stored.data&&(stored.data.user_id!==userId||stored.data.key!==key))return {state:"unavailable"};
  const fields=[project.data.name,project.data.description,project.data.problem];
  if(!fields.every(v=>v===null||typeof v==="string")||(mode.data&&(!mode.data.value||typeof mode.data.value!=="object"||typeof mode.data.value.on!=="boolean")))return {state:"unavailable"};
  if(mode.data?.value.on===true||projectSaysSimulated(fields.join(" "))||
    !quietAllowsCue(quiet.data.quiet_days,quiet.data.days_inactive,streakDayKey(new Date(now)),day))return {state:"hidden"};
  const state=stored.data?readCueState(stored.data.value,now):null;
  const updatedAt=stored.data?.updated_at??null;
  if(stored.data&&(!state||typeof updatedAt!=="string"||!Number.isFinite(Date.parse(updatedAt))||Date.parse(updatedAt)>now))return {state:"unavailable"};

  // A committed exact-project receipt today is required; client "done" alone
  // is insufficient. Thus the optional cue cannot bury the main task.
  const receipt=await db.from("today_checkin_receipts").select("project_id,user_id,day_key,created_at")
    .eq("user_id",userId).eq("project_id",projectId).eq("day_key",day).not("score_result","is",null)
    .order("created_at",{ascending:false}).limit(1);
  if(receipt.error||!Array.isArray(receipt.data))return {state:"unavailable"};
  const newest=receipt.data[0];
  if(!newest)return {state:"hidden"};
  if(newest.user_id!==userId||newest.project_id!==projectId||newest.day_key!==day||
    !Number.isFinite(Date.parse(newest.created_at))||Date.parse(newest.created_at)>now||now-Date.parse(newest.created_at)>86400000)return {state:"unavailable"};
  const exp=await db.from("customer_experiments").select("id,project_id,status,decision",{count:"exact"})
    .eq("user_id",userId).eq("project_id",projectId).order("updated_at",{ascending:false}).limit(EXPERIMENT_LIMIT+1);
  if(exp.error||!Array.isArray(exp.data)||exp.count!==exp.data.length||exp.data.length>EXPERIMENT_LIMIT||
    exp.data.some(e=>!cleanId(e.id)||e.project_id!==projectId)||new Set(exp.data.map(e=>e.id)).size!==exp.data.length)return {state:"unavailable"};
  const proof=await readCompleteExperimentEvents(db,userId,exp.data.map(e=>e.id),EVENT_LIMIT);
  if(!proof.complete||proof.failed)return {state:"unavailable"};
  const cue=visibleEvidenceCue(latestEvidenceCue(projectId,exp.data,proof.rows,now),state,now);
  return cue&&(allowBooking||cue.kind==="interview_completed")?{state:"visible",cue,stored:state,updatedAt}:{state:"hidden"};
}

export async function GET(request:Request){
  try{
    const userId=await authenticatedOwner();if(!userId)return json({error:"Unauthorized"},401);
    const query=new URL(request.url).searchParams,projectId=cleanId(query.get("projectId")),day=query.get("dayKey"),now=Date.now();
    if(!projectId||!dayOK(day,now))return json({error:"Invalid scope"},400);
    // Old cached clients only understand the interview cue. New scoped
    // requests can render both types; never give booked copy to an old client.
    const expectedOwner=query.get("expectedOwner");
    if(expectedOwner!==null&&(!cleanId(expectedOwner)||expectedOwner.toLowerCase()!==userId))return json({error:"Account changed"},409);
    const result=await load(createAdminClient(),userId,projectId,day,now,expectedOwner!==null);
    if(result.state==="not_found")return json({error:"Project not found"},404);
    if(result.state==="unavailable")return json({cue:null},503);
    const cue=result.state==="visible"?result.cue:null;
    return expectedOwner!==null
      ? json({scope:{ownerId:userId,projectId,dayKey:day},cue})
      : json({cue:cue?{evidenceId:cue.evidenceId,experimentId:cue.experimentId,recordedAt:cue.recordedAt}:null}); // Rendering never writes.
  }catch{return json({cue:null},503);}
}
export async function POST(request:Request){
  try{
    if(!allowedWriteOrigin(request)||!request.headers.get("content-type")?.startsWith("application/json"))return json({error:"Origin not allowed"},403);
    const userId=await authenticatedOwner();if(!userId)return json({error:"Unauthorized"},401);
    const body=await request.json().catch(()=>null),projectId=cleanId(body?.projectId),evidenceId=cleanId(body?.evidenceId),day=body?.dayKey,now=Date.now();
    if(!projectId||!evidenceId||!dayOK(day,now)||body?.action!=="dismiss")return json({error:"Invalid scope"},400);
    const expectedOwner=body?.expectedOwner;
    if(expectedOwner!==undefined&&(!cleanId(expectedOwner)||expectedOwner.toLowerCase()!==userId))return json({error:"Account changed"},409);
    const db=createAdminClient(),loaded=await load(db,userId,projectId,day,now,expectedOwner!==undefined);
    if(loaded.state==="not_found")return json({error:"Project not found"},404);
    if(loaded.state==="unavailable")return json({error:"Dismissal unavailable"},503);
    // A stale/dismissed/retracted cue must never replace newer evidence.
    if(loaded.state!=="visible"||loaded.cue.evidenceId!==evidenceId)return json({dismissed:false,stale:true},409);
    const key=cueStateKey(projectId),value=dismissedCueState(loaded.stored,loaded.cue,now);
    const write=loaded.updatedAt
      ? await db.from("user_behavior_state").update({value}).eq("user_id",userId).eq("key",key).eq("updated_at",loaded.updatedAt).select("key").maybeSingle()
      : await db.from("user_behavior_state").insert({user_id:userId,key,value}).select("key").maybeSingle();
    if(write.error?.code==="23505"||(!write.error&&!write.data))return json({dismissed:false,stale:true},409);
    if(write.error||write.data?.key!==key)return json({error:"Dismissal unavailable"},503);
    return json({dismissed:true});
  }catch{return json({error:"Dismissal unavailable"},503);}
}
