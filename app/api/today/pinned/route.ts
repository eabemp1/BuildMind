/**
 * GET /api/today/pinned — the Break My Startup test the founder pinned that is still steering Today, if any.
 * Read-only. The Today page uses it to offer "Not this one", which releases the pin through /api/break-predictions/choose.
 */
import { NextResponse } from "next/server";
import { getRouteUser } from "@/app/api/ai/_planCheck";
import { hasAdminEnv } from "@/app/api/ai/_utils";
import { createAdminClient } from "@/lib/supabase/admin";
import { activePin, type BreakPredictionRow } from "@/lib/agentToToday";

export const dynamic = "force-dynamic";
const H = { "Cache-Control": "private, no-store" };

export async function GET(req: Request) {
  const user = await getRouteUser();
  if (!user) return NextResponse.json({ ok: false }, { status: 401 });
  // The project the founder has open: another project's pinned test must not steer this one.
  const params = new URL(req.url).searchParams;
  const expectedOwner = params.get("expectedOwner");
  if (expectedOwner !== null && expectedOwner !== user.userId) return NextResponse.json({ ok: false }, { status: 409, headers: H });
  const project = params.get("project");
  const projectId = project && /^[0-9a-f-]{36}$/i.test(project) ? project : null;
  if (!hasAdminEnv()) return NextResponse.json({ ok: false, error: "Pin unavailable" }, { status: 503, headers: H });
  try {
    const { data, error } = await createAdminClient().from("break_predictions").select("id, project_id, tests, created_at").eq("user_id", user.userId).order("created_at", { ascending: false }).limit(5);
    if (error) return NextResponse.json({ ok: false, error: "Pin unavailable" }, { status: 503, headers: H });
    return NextResponse.json({ ok: true, pin: activePin((data ?? []) as BreakPredictionRow[], projectId) }, { headers: H });
  } catch {
    return NextResponse.json({ ok: false, error: "Pin unavailable" }, { status: 503, headers: H });
  }
}
