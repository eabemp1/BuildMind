import { NextResponse } from "next/server";
import { getRouteUser } from "@/app/api/ai/_planCheck";
import { createAdminClient } from "@/lib/supabase/admin";
import { cleanId } from "@/lib/experiments";
import { readCompleteExperimentEvents } from "@/lib/experimentsServer";
import { checkLiveWorkProject } from "@/lib/work/outcomeServer";
import { evidenceMilestones, EXPERIMENT_LIMIT, EVENT_LIMIT } from "@/lib/evidenceMilestones";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const json = (body: object, status=200) => NextResponse.json(body,{ status, headers:{"Cache-Control":"private, no-store"}});
const unavailable = () => json({error:"Evidence milestones are unavailable."},503);

export async function GET(request: Request) {
  try {
    const user = await getRouteUser();
    if (!user) return json({error:"Unauthorized"},401);
    const projectId = cleanId(new URL(request.url).searchParams.get("projectId"));
    if (!projectId) return json({error:"Invalid project."},400);
    const admin = createAdminClient();
    const scope = await checkLiveWorkProject(admin,user.userId,projectId);
    if (scope.state === "not_found") return json({error:"Project not found."},404);
    if (scope.state === "unavailable") return unavailable();
    if (scope.state !== "live") return json({state:"inactive",interview:null,decision:null});
    // Never use partial data to claim a first-ever interview or a decision.
    const exp = await admin.from("customer_experiments").select("id,project_id,status,decision,decision_note,updated_at",{count:"exact"})
      .eq("user_id",user.userId).eq("project_id",projectId).order("updated_at",{ascending:false}).limit(EXPERIMENT_LIMIT+1);
    if (exp.error || !Array.isArray(exp.data) || exp.count !== exp.data.length || exp.data.length > EXPERIMENT_LIMIT ||
        exp.data.some(e => !cleanId(e.id) || e.project_id !== projectId) || new Set(exp.data.map(e=>e.id)).size !== exp.data.length) return unavailable();
    const proof = await readCompleteExperimentEvents(admin,user.userId,exp.data.map(e=>e.id),EVENT_LIMIT);
    if (!proof.complete || proof.failed) return unavailable();
    const result = evidenceMilestones(projectId,exp.data,proof.rows);
    return result ? json(result) : unavailable();
  } catch { return unavailable(); }
}
