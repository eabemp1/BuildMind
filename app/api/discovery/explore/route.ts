/**
 * POST /api/discovery/explore: start or update a private exploration from what the founder typed.
 * Picks market routes from the text alone (never IP, location or timezone), stores the routes with the founder's
 * edited assumptions, and creates no project.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { discoveryGuard, researchKey } from "@/lib/discovery/server";
import { usableCachedResearch } from "@/lib/discovery/research";
import { inferMarkets } from "@/lib/discovery/markets";
import { applyEdits, routeFingerprint } from "@/lib/discovery/edits";
import type { MarketRoute } from "@/lib/discovery/types";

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

/**
 * GET /api/discovery/explore?id=: reopen the caller's own saved exploration after a refresh. Returns the routes and, per route, the
 * saved evidence for today's rules and the route's current assumptions (any age). Read-only: no search, no allowance, no search slot,
 * no provider call, and it works whether or not live research is switched on.
 */
export async function GET(request: Request) {
  const g = await discoveryGuard();
  if ("res" in g) return g.res;
  const id = z.string().uuid().safeParse(new URL(request.url).searchParams.get("id"));
  if (!id.success) return NextResponse.json({ ok: false, error: "Invalid request" }, { status: 400 });
  const { data: ex, error } = await createAdminClient().from("discovery_explorations").select("id, input, routes, research").eq("id", id.data).eq("user_id", g.userId).maybeSingle();
  if (error) return NextResponse.json({ ok: false, error: "Could not load. Try again." }, { status: 500 });
  if (!ex) return NextResponse.json({ ok: false, error: "Not found" }, { status: 404 });
  const saved = (ex.research ?? {}) as Record<string, { key?: string; at?: string; result?: unknown }>;
  const research: Record<string, unknown> = {};
  for (const r of ex.routes as MarketRoute[]) {
    const hit = usableCachedResearch(saved[r.id], researchKey(routeFingerprint(r)), Date.now(), Infinity);
    if (hit) research[r.id] = hit;
  }
  return NextResponse.json({ ok: true, id: ex.id, input: ex.input ?? {}, routes: ex.routes, research });
}
