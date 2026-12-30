import { z } from "zod";
import { NextResponse } from "next/server";
import { getRouteUser } from "@/app/api/ai/_planCheck";
import { createAdminClient } from "@/lib/supabase/admin";
import { todayCheckInActionIdentity } from "@/lib/today/checkInIdentity";
import { resolveDayKey } from "@/lib/dayKey";
import { readCompleteExperimentEvents } from "@/lib/experimentsServer";
import { measurePilotEvidence,SKIP_REASONS,PILOT_WINDOW_MS } from "@/lib/recoverySkipPilot";
const enabled=()=>process.env.RECOVERY_SKIP_PILOT_ENABLED==="1";
const uuid=z.string().uuid();
const schema=z.discriminatedUnion("kind",[
 z.object({kind:z.literal("enroll"),projectId:uuid,consent:z.literal(true)}).strict(),
 z.object({kind:z.literal("skip"),projectId:uuid,operationId:uuid,dayKey:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),taskTitle:z.string().trim().min(1).max(4000),stage:z.string().max(100),recommendationId:uuid,logRowId:uuid,reason:z.enum(SKIP_REASONS)}).strict(),
 z.object({kind:z.enum(["dismiss","withdraw"]),projectId:uuid}).strict(),
]);
type Admin=ReturnType<typeof createAdminClient>;
const out=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{"Cache-Control":"private, no-store"}});
async function owned(admin:Admin,user:string,project:string){
 return admin.from("projects").select("id").eq("id",project).eq("user_id",user).maybeSingle();
}
function safeEnrollment(e:any){
 if(!e)return null;
 return {projectId:e.project_id,consentAt:e.consent_at,arm:e.arm??null,assignedAt:e.assigned_at??null,offerReason:e.arm==="offer"?e.offer_reason??null:null,dismissedAt:e.dismissed_at??null,withdrawnAt:e.withdrawn_at??null};
}
export async function GET(req:Request){
 if(!enabled())return out({ok:true,enabled:false});
 const user=await getRouteUser();if(!user)return out({ok:false},401);
 const project=uuid.safeParse(new URL(req.url).searchParams.get("projectId"));if(!project.success)return out({ok:false,error:"Project required."},400);
 const admin=createAdminClient();
 try{
  const p=await owned(admin,user.userId,project.data);if(p.error)return out({ok:false,error:"Pilot status unavailable."},503);
  if(!p.data)return out({ok:false,error:"Project not found."},404);
  const r=await admin.from("recovery_skip_pilot_enrollments").select("*").eq("user_id",user.userId).maybeSingle();
  if(r.error)return out({ok:false,error:"Pilot status unavailable."},503);
  if(r.data&&r.data.project_id!==project.data)return out({ok:true,enabled:true,...(r.data.withdrawn_at?{withdrawn:true}:{elsewhere:true})});
  const e=r.data;
  if(!e)return out({ok:true,enabled:true,enrollment:null,window:"pending"});
  if(e.withdrawn_at)return out({ok:true,enabled:true,enrollment:safeEnrollment(e),window:"withdrawn"});
  let window:ReturnType<typeof measurePilotEvidence>="pending";
  const now=Date.now();
  if(e.assigned_at&&now>=Date.parse(e.assigned_at)+PILOT_WINDOW_MS){
   const xs=await admin.from("customer_experiments").select("id",{count:"exact"}).eq("user_id",user.userId).eq("project_id",project.data).limit(21);
   if(xs.error||!Array.isArray(xs.data)||xs.count!==xs.data.length||xs.data.length>20||new Set(xs.data.map(x=>x.id)).size!==xs.data.length)window="unknown";
   else{
    const ids=xs.data.map(x=>x.id);
    const proof=await readCompleteExperimentEvents(admin,user.userId,ids);
    window=measurePilotEvidence({assignedAt:e.assigned_at,withdrawnAt:null,events:proof.complete?ids.map(id=>proof.rows.filter(x=>x.experiment_id===id)):null,now});
   }
  }
  return out({ok:true,enabled:true,enrollment:safeEnrollment(e),window});
 }catch{return out({ok:false,error:"Pilot status unavailable."},503);}
}
export async function POST(req:Request){
 if(!enabled())return out({ok:false,error:"Pilot disabled."},404);
 const user=await getRouteUser();if(!user)return out({ok:false},401);
 const parsed=schema.safeParse(await req.json().catch(()=>null));
 if(!parsed.success)return out({ok:false,error:"Choose an explicit pilot action."},400);
 const b=parsed.data,admin=createAdminClient();
 try{
  // Opt-out is owner-level consent: even if the selected project changed or
  // its ownership is gone, leaving the original enrollment remains possible.
  if(b.kind==="withdraw"){
   const e=await admin.from("recovery_skip_pilot_enrollments").select("project_id").eq("user_id",user.userId).maybeSingle();
   if(e.error)return out({ok:false,error:"Could not confirm withdrawal."},503);
   if(!e.data)return out({ok:true,enabled:true,withdrawn:true});
   const r=await admin.rpc("set_recovery_skip_pilot_choice",{p_user:user.userId,p_project:e.data.project_id,p_choice:"withdraw"});
   if(r.error||r.data?.user_id!==user.userId||r.data?.project_id!==e.data.project_id||!r.data?.withdrawn_at)
    return out({ok:false,error:"Could not confirm withdrawal. Retry."},503);
   return out({ok:true,enabled:true,withdrawn:true,...(e.data.project_id===b.projectId?{enrollment:safeEnrollment(r.data)}:{})});
  }
  const p=await owned(admin,user.userId,b.projectId);if(p.error)return out({ok:false,error:"Pilot status unavailable."},503);
  if(!p.data)return out({ok:false,error:"Project not found."},404);
  let r;
  if(b.kind==="enroll")r=await admin.rpc("enroll_recovery_skip_pilot",{p_user:user.userId,p_project:b.projectId,p_consent:b.consent});
  else if(b.kind==="skip"){
   if(b.logRowId!==b.recommendationId||resolveDayKey(b.dayKey)!==b.dayKey)return out({ok:false,error:"This task is not bound to a current recommendation."},409);
   r=await admin.rpc("record_recovery_pilot_skip",{p_user:user.userId,p_project:b.projectId,p_operation:b.operationId,p_day:b.dayKey,p_title:b.taskTitle,p_stage:b.stage,p_recommendation:b.recommendationId,p_identity:todayCheckInActionIdentity(b.taskTitle,b.stage,b.logRowId,b.recommendationId),p_reason:b.reason});
  } else r=await admin.rpc("set_recovery_skip_pilot_choice",{p_user:user.userId,p_project:b.projectId,p_choice:b.kind});
  if(r.error)return out({ok:false,error:r.error.code==="22023"?"The pilot or current recommendation changed. Refresh before retrying.":"Could not confirm the pilot action. Please retry."},r.error.code==="22023"?409:503);
  const raw=b.kind==="skip"?r.data?.enrollment:r.data;
  if(!raw||raw.user_id!==user.userId||raw.project_id!==b.projectId)return out({ok:false,error:"Could not confirm the pilot action."},503);
  return out({ok:true,enabled:true,enrollment:safeEnrollment(raw),skipped:b.kind==="skip",replayed:r.data?.replayed===true});
 }catch{return out({ok:false,error:"Pilot action unavailable."},503);}
}
