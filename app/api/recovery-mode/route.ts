import { z } from "zod";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { gateAIUsage } from "@/app/api/ai/_usageGate";
import { getEffectivePlan } from "@/lib/server/plan";
import { generateResetMission, getRecoveryModeMessage } from "@/lib/recoveryMode";
import { computeChurnRisk, shouldTriggerRiskInterrupt, buildRecoveryMission, type RiskSignal } from "@/lib/riskSignals";
import { logError } from "@/lib/server/logger";

const projectIdSchema = z.string().uuid();
const beginSchema = z.object({ projectId: projectIdSchema, trigger: z.enum(["risk","inactivity"]).default("inactivity") }).strict();
const finishSchema = z.object({
  projectId: projectIdSchema, missionId: z.string().uuid(),
  outcome: z.enum(["completed","partial","blocked","dismissed"]),
  evidence: z.string().trim().max(500).optional(),
}).strict().refine(v => v.outcome !== "completed" || Boolean(v.evidence), { message: "Describe the action you actually completed." });
type Admin = ReturnType<typeof createAdminClient>;
const failure = (message: string, status: number) => NextResponse.json({ ok: false, error: message }, { status });
const unavailable = () => failure("Recovery could not be saved or loaded. Please retry.", 503);
async function scopedProject(admin: Admin, userId: string, projectId: string) {
  return admin.from("projects").select("id,name,description,startup_stage").eq("id",projectId).eq("user_id",userId).maybeSingle();
}
async function activeReceipt(admin: Admin, userId: string, projectId: string) {
  return admin.from("recovery_mission_receipts").select("id,project_id,trigger,mission,created_at").eq("user_id",userId).eq("project_id",projectId).eq("status","active").maybeSingle();
}
function activeResponse(row: {id:string;project_id:string;trigger:string;mission:unknown}, daysInactive?:number) {
  return { ok:true, recoveryActive:true, missionId:row.id, projectId:row.project_id,
    trigger:row.trigger, recoveryTrigger:row.trigger,
    recoveryMission:row.trigger==="risk"?row.mission:null,
    mission:row.trigger==="risk"?row.mission:null,
    resetMission:row.trigger==="inactivity"?row.mission:null,
    ...(daysInactive === undefined ? {} : {daysInactive}), message:getRecoveryModeMessage() };
}
export async function GET(req: Request) {
  const supabase = await createClient();
  const {data:{user},error}=await supabase.auth.getUser();
  if(error || !user) return failure("Not authenticated",401);
  const rawProjectId=new URL(req.url).searchParams.get("projectId");
  const parsed=projectIdSchema.safeParse(rawProjectId);
  if(rawProjectId!==null&&!parsed.success) return failure("Invalid project.",400);
  const admin=createAdminClient();
  const {data:ctx,error:ctxError}=await admin.from("founder_context")
    .select("momentum_score,days_inactive,recovery_mode_active,recovery_trigger")
    .eq("user_id",user.id).maybeSingle();
  if(ctxError) return unavailable();
  const summary={daysInactive:ctx?.days_inactive??0,momentumScore:ctx?.momentum_score??50};
  // The unscoped legacy read can supply only the account score, never a mission.
  if(!parsed.success) return NextResponse.json({ok:true,recoveryActive:false,...summary});
  const project=await scopedProject(admin,user.id,parsed.data);
  if(project.error) return unavailable();
  if(!project.data) return failure("Project not found",404);
  const receipt=await activeReceipt(admin,user.id,parsed.data);
  if(receipt.error) return unavailable();
  if(receipt.data) return NextResponse.json({...activeResponse(receipt.data,summary.daysInactive),...summary});
  // Legacy active flags carry no owner-project mission binding. Do not fabricate a receipt.
  const other=await admin.from("recovery_mission_receipts").select("id").eq("user_id",user.id).eq("status","active").maybeSingle();
  if(other.error) return unavailable();
  return NextResponse.json({ok:true,recoveryActive:false,...summary,
    offerInactivityRecovery:!other.data && ctx?.recovery_mode_active===true && ctx?.recovery_trigger!=="risk" && summary.daysInactive>=3});
}
export async function POST(req: Request) {
  const supabase=await createClient();
  const {data:{user},error}=await supabase.auth.getUser();
  if(error||!user) return failure("Not authenticated",401);
  const parsed=beginSchema.safeParse(await req.json().catch(()=>null));
  if(!parsed.success) return failure("A recovery project is required.",400);
  const {projectId,trigger}=parsed.data;
  const admin=createAdminClient();
  const project=await scopedProject(admin,user.id,projectId);
  if(project.error) return unavailable();
  if(!project.data) return failure("Project not found",404);
  const existing=await activeReceipt(admin,user.id,projectId);
  if(existing.error) return unavailable();
  if(existing.data) return NextResponse.json(activeResponse(existing.data));
  const other=await admin.from("recovery_mission_receipts").select("id").eq("user_id",user.id).eq("status","active").maybeSingle();
  if(other.error) return unavailable();
  if(other.data) return failure("Another project has an active recovery.",409);
  // Opening/resuming/dismissing a persisted mission does not charge AI use.
  if(await getEffectivePlan(user.id)!=="builder")
    return NextResponse.json({ok:false,error:"Builder plan required",upgradeUrl:"/upgrade"},{status:403});
  const {data:ctx,error:ctxError}=await admin.from("founder_context").select("*").eq("user_id",user.id).maybeSingle();
  if(ctxError) return unavailable();
  if(!ctx) return failure("Context not found",404);
  let mission:unknown;
  let activationKey:string|null=null;
  if(trigger==="risk") {
    const {data:signals,error:signalError}=await admin.from("project_risk_signals")
      .select("id,signal_type,severity,value,note,customer_name,mrr_at_risk,created_at")
      .eq("user_id",user.id).eq("project_id",projectId).order("created_at",{ascending:false}).limit(50);
    if(signalError) return unavailable();
    const assessment=computeChurnRisk((signals??[]) as RiskSignal[]);
    if(!shouldTriggerRiskInterrupt(assessment)) return failure("Current risk conditions do not qualify.",409);
    // Only a genuinely newer concerning signal can open a new risk mission.
    // Aging out or deleting old records cannot reopen an addressed mission.
    const newest=assessment.recentSignals.find(s=>s.severity!=="positive" && Date.parse(s.created_at)<=Date.now());
    if(!newest) return failure("No current risk evidence qualifies.",409);
    activationKey=new Date(newest.created_at).toISOString();
    mission=buildRecoveryMission(assessment);
  } else {
    // Inactivity alone is observed; do not approximate a past score as proof of decay.
    if((ctx.days_inactive??0)<3)
      return failure("Recovery inactivity conditions not met.",409);
    const addressed=await admin.from("recovery_mission_receipts").select("id").eq("user_id",user.id)
      .eq("trigger","inactivity").eq("activation_key",ctx.last_active).limit(1).maybeSingle();
    if(addressed.error) return unavailable();
    if(addressed.data) return failure("This inactivity episode is already addressed.",409);
    const blocked=await gateAIUsage(user.id,"general");
    if(blocked) return blocked;
    mission=await generateResetMission({
      startupSummary:[project.data.name,project.data.description].filter(Boolean).join(": "),stage:project.data.startup_stage??"Idea",momentumScore:ctx.momentum_score??50,
      avoidanceSignals:[],overrideReasons:[],
      topicsRepeated:[],cognitiveLoad:ctx.cognitive_load??"drained",daysInactive:ctx.days_inactive??3,
    });
  }
  const result=await admin.rpc("begin_recovery_mission",{p_user_id:user.id,p_project_id:projectId,p_trigger:trigger,p_activation_key:activationKey,p_mission:mission});
  if(result.error) {
    if(result.error.code==="22023") return failure("Recovery is already addressed or another project is active.",409);
    logError("recovery-mode/begin",result.error,{userId:user.id,projectId}); return unavailable();
  }
  if(!result.data?.id||result.data.project_id!==projectId) return unavailable();
  return NextResponse.json(activeResponse(result.data,ctx.days_inactive??0));
}
export async function PATCH(req: Request) {
  const supabase=await createClient();
  const {data:{user},error}=await supabase.auth.getUser();
  if(error||!user) return failure("Not authenticated",401);
  const parsed=finishSchema.safeParse(await req.json().catch(()=>null));
  if(!parsed.success) return failure("Select an outcome for this mission; completed requires your own evidence.",400);
  const {projectId,missionId,outcome,evidence}=parsed.data;
  const admin=createAdminClient();
  const result=await admin.rpc("finish_recovery_mission",{p_user_id:user.id,p_project_id:projectId,p_mission_id:missionId,p_status:outcome,p_evidence:evidence||null});
  if(result.error) {
    if(result.error.code==="22023") return failure("This receipt no longer matches your mission or outcome. Refresh before retrying.",409);
    logError("recovery-mode/finish",result.error,{userId:user.id,projectId});return unavailable();
  }
  if(!result.data?.id || result.data.id!==missionId || result.data.project_id!==projectId || result.data.status!==outcome ||
     typeof result.data.momentum_score!=="number" || typeof result.data.momentum_delta!=="number") return unavailable();
  return NextResponse.json({ok:true,missionId,outcome,momentumScore:result.data.momentum_score,momentumDelta:result.data.momentum_delta,
    replayed:result.data.replayed===true});
}
