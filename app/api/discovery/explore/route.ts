/**
 * POST /api/discovery/explore: start or update a private exploration from what the founder typed.
 * Picks market routes from the text alone (never IP, location or timezone), stores the routes with the founder's
 * edited assumptions, and creates no project.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { discoveryGuard } from "@/lib/discovery/server";
import { inferMarkets } from "@/lib/discovery/markets";
import { applyEdits } from "@/lib/discovery/edits";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const str = z.string().trim().max(400).optional();
const Body = z.object({
  id: z.string().uuid().optional(),
  idea: str, buyer: str, geography: str, businessType: str, workflow: str,
  edits: z.array(z.object({ routeId: z.string().max(80), key: z.enum(["buyer", "user", "payer", "geography", "businessType", "workflow"]), value: z.string().trim().min(1).max(200) })).max(40).optional(),
});

export async function POST(request: Request) {
  const g = await discoveryGuard();
  if ("res" in g) return g.res;
  const p = Body.safeParse(await request.json().catch(() => null));
  if (!p.success) return NextResponse.json({ ok: false, error: "Invalid request" }, { status: 400 });
  const b = p.data;
  if (!b.idea && !b.buyer && !b.geography) return NextResponse.json({ ok: false, error: "Say who it is for, where they are, or describe the idea." }, { status: 400 });

  const input = { idea: b.idea, buyer: b.buyer, geography: b.geography, businessType: b.businessType, workflow: b.workflow };
  const routes = applyEdits(inferMarkets(input), b.edits ?? []);
  const admin = createAdminClient();
  const now = new Date().toISOString();

  if (b.id) {
    const { data, error } = await admin.from("discovery_explorations").update({ input, routes, updated_at: now }).eq("id", b.id).eq("user_id", g.userId).select("id").maybeSingle();
    if (error) return NextResponse.json({ ok: false, error: "Could not save. Try again." }, { status: 500 });
    if (!data) return NextResponse.json({ ok: false, error: "Not found" }, { status: 404 });
    return NextResponse.json({ ok: true, id: b.id, routes });
  }
  const { data, error } = await admin.from("discovery_explorations").insert({ user_id: g.userId, input, routes }).select("id").single();
  if (error || !data) return NextResponse.json({ ok: false, error: "Could not save. Try again." }, { status: 500 });
  return NextResponse.json({ ok: true, id: data.id, routes });
}
