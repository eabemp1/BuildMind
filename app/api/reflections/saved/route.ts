/**
 * GET /api/reflections/saved?projectId=<uuid>&dayKey=YYYY-MM-DD
 * The founder's latest reflection for ONE project on ONE local day, so a saved reflection reopens after a refresh.
 * Only the signed-in founder's rows; another project's reflection with identical wording is never returned.
 * A read that fails is a 503, never an empty answer, so the page can tell "nothing saved" from "could not check".
 */
import { NextResponse } from "next/server";
import { getRouteUser } from "@/app/api/ai/_planCheck";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export async function GET(request: Request) {
  const u = await getRouteUser();
  if (!u) return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  const url = new URL(request.url);
  const projectId = url.searchParams.get("projectId") ?? "";
  const dayKey = url.searchParams.get("dayKey") ?? "";
  if (!UUID.test(projectId) || !DAY.test(dayKey)) return NextResponse.json({ success: false, error: "projectId and dayKey required" }, { status: 400 });
  const { data, error } = await createAdminClient()
    .from("reflections")
    .select("id, outcome, note, what_tried, what_happened, what_learned, blocker, confidence, task_id, today_action, day_key, created_at")
    .eq("user_id", u.userId)
    .eq("project_id", projectId)
    .eq("day_key", dayKey)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) return NextResponse.json({ success: false, error: "Could not check for a saved reflection." }, { status: 503 });
  return NextResponse.json({ success: true, reflection: data ?? null });
}
