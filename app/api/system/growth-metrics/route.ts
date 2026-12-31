import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { isAdminUser } from "@/lib/server/adminAuth";
import { getGrowthMetrics, GROWTH_METRICS_UNAVAILABLE } from "@/lib/server/growthMetrics";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const supabase = await createClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return NextResponse.json({ ok: false }, { status: 401 });

  if (!(await isAdminUser(user.id))) return NextResponse.json({ ok: false, error: "Admin only" }, { status: 403 });
  try {
    const data = await getGrowthMetrics();
    return NextResponse.json({ ok: true, data });
  } catch {
    return NextResponse.json(
      { ok: false, error: GROWTH_METRICS_UNAVAILABLE },
      { status: 503 },
    );
  }
}
