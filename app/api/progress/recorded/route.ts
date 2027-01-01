import { NextResponse } from "next/server";
import { getRouteUser } from "@/app/api/ai/_planCheck";
import { createAdminClient } from "@/lib/supabase/admin";
import { PROGRESS_UUID, RECORDED_PROGRESS_LIMIT, recordedCheckins, recordedReflections, isRecordedDay } from "@/lib/recordedProgress";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function json(body: object, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function GET(request: Request) {
  try {
    const user = await getRouteUser();
    if (!user) return json({ error: "Unauthorized" }, 401);
    const params = new URL(request.url).searchParams;
    const projectId = (params.get("projectId") ?? "").toLowerCase();
    const dayKey = params.get("dayKey");
    const expectedOwner = params.get("expectedOwner");
    if (!PROGRESS_UUID.test(projectId) || (dayKey !== null && (!isRecordedDay(dayKey) || !expectedOwner))
      || (expectedOwner !== null && !PROGRESS_UUID.test(expectedOwner))) return json({ error: "Invalid progress scope." }, 400);
    // An account may change before an old component's request reaches the
    // server. Reject the old request before fetching even the project.
    if (expectedOwner !== null && expectedOwner.toLowerCase() !== user.userId) return json({ error: "Account changed." }, 409);

    const admin = createAdminClient();
    const project = await admin.from("projects").select("id").eq("id", projectId)
      .eq("user_id", user.userId).maybeSingle();
    if (project.error) return json({ error: "Could not check project." }, 503);
    if (!project.data || project.data.id !== projectId) return json({ error: "Project not found." }, 404);

    // Service-role reads are scoped to BOTH the authenticated founder and exact project.
    // Only committed receipts; minimal display fields, no score payload or operation ID.
    let checkinQuery = admin.from("today_checkin_receipts").select("day_key, task_title, outcome, created_at")
        .eq("user_id", user.userId).eq("project_id", projectId)
        .not("score_result", "is", null).not("task_title", "is", null);
    let reflectionQuery = admin.from("reflections").select("id, day_key, outcome, today_action, what_tried, what_happened, what_learned, blocker, created_at")
        .eq("user_id", user.userId).eq("project_id", projectId)
        .not("day_key", "is", null);
    if (dayKey !== null) {
      checkinQuery = checkinQuery.eq("day_key", dayKey);
      reflectionQuery = reflectionQuery.eq("day_key", dayKey);
    }
    const [checkins, reflections] = await Promise.all([
      checkinQuery.order("day_key", { ascending: false }).order("created_at", { ascending: false })
        .order("operation_id", { ascending: false }).limit(RECORDED_PROGRESS_LIMIT),
      reflectionQuery.order("day_key", { ascending: false }).order("created_at", { ascending: false })
        .order("id", { ascending: false }).limit(RECORDED_PROGRESS_LIMIT),
    ]);
    // Do not disguise a failed read as no progress or show misleading partial totals.
    if (checkins.error || reflections.error || !checkins.data || !reflections.data) return json({ error: "Could not load recorded work." }, 503);
    // Exact-day mode is for Today, not an account-wide history approximation.
    if (dayKey !== null && [...checkins.data, ...reflections.data].some(row => row.day_key !== dayKey))
      return json({ error: "Could not verify today's recorded work." }, 503);
    return json({
      ...(dayKey !== null ? { scope: { ownerId: user.userId, projectId, dayKey } } : {}),
      checkins: recordedCheckins(checkins.data),
      reflections: recordedReflections(reflections.data),
    });
  } catch {
    return json({ error: "Could not load recorded work." }, 503);
  }
}
