import { NextResponse } from "next/server";
import { getRouteUser } from "@/app/api/ai/_planCheck";
import { createAdminClient } from "@/lib/supabase/admin";
import { PROGRESS_UUID, RECORDED_PROGRESS_LIMIT, recordedCheckins, recordedReflections } from "@/lib/recordedProgress";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function json(body: object, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function GET(request: Request) {
  try {
    const user = await getRouteUser();
    if (!user) return json({ error: "Unauthorized" }, 401);
    const projectId = new URL(request.url).searchParams.get("projectId") ?? "";
    if (!PROGRESS_UUID.test(projectId)) return json({ error: "Invalid project." }, 400);

    const admin = createAdminClient();
    const project = await admin.from("projects").select("id").eq("id", projectId)
      .eq("user_id", user.userId).maybeSingle();
    if (project.error) return json({ error: "Could not check project." }, 503);
    if (!project.data) return json({ error: "Project not found." }, 404);

    // Service-role reads are scoped to BOTH the authenticated founder and exact project.
    // Only committed receipts; minimal display fields, no score payload or operation ID.
    const [checkins, reflections] = await Promise.all([
      admin.from("today_checkin_receipts").select("day_key, task_title, outcome, created_at")
        .eq("user_id", user.userId).eq("project_id", projectId)
        .not("score_result", "is", null).not("task_title", "is", null)
        .order("day_key", { ascending: false }).order("created_at", { ascending: false })
        .order("operation_id", { ascending: false }).limit(RECORDED_PROGRESS_LIMIT),
      admin.from("reflections").select("id, day_key, outcome, today_action, what_tried, what_happened, what_learned, blocker, created_at")
        .eq("user_id", user.userId).eq("project_id", projectId)
        .not("day_key", "is", null)
        .order("day_key", { ascending: false }).order("created_at", { ascending: false })
        .order("id", { ascending: false }).limit(RECORDED_PROGRESS_LIMIT),
    ]);
    // Do not disguise a failed read as no progress or show misleading partial totals.
    if (checkins.error || reflections.error) return json({ error: "Could not load recorded work." }, 503);
    return json({
      checkins: recordedCheckins(checkins.data ?? []),
      reflections: recordedReflections(reflections.data ?? []),
    });
  } catch {
    return json({ error: "Could not load recorded work." }, 503);
  }
}
