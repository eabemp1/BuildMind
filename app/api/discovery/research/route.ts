/**
 * POST /api/discovery/research: live evidence for one market route of the caller's own exploration.
 * Needs NEXT_PUBLIC_DISCOVERY_ENABLED=1 and DISCOVERY_LIVE_RESEARCH=1 (a separate switch, because it spends provider
 * money). Counted against the plan's AI allowance, bounded by lib/discovery/research.ts, and cached for 24 hours per
 * route and assumptions so a repeat view does not fetch again.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { createHash } from "crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { gateAIUsage } from "@/app/api/ai/_usageGate";
import { realDeps } from "@/lib/discovery/deps";
import { discoveryGuard } from "@/lib/discovery/server";
import { RESEARCH_RULES, liveResearchEnabled, runResearch, usableCachedResearch } from "@/lib/discovery/research";
import { routeFingerprint } from "@/lib/discovery/edits";
import { saveRouteResearch } from "@/lib/discovery/persist";
import type { MarketRoute } from "@/lib/discovery/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;
const Body = z.object({ explorationId: z.string().uuid(), routeId: z.string().max(80) });
const DAY = 24 * 3600 * 1000;

export async function POST(request: Request) {
  const g = await discoveryGuard();
  if ("res" in g) return g.res;
  if (!liveResearchEnabled()) return NextResponse.json({ ok: false, error: "Live research is not switched on." }, { status: 503 });
  const p = Body.safeParse(await request.json().catch(() => null));
  if (!p.success) return NextResponse.json({ ok: false, error: "Invalid request" }, { status: 400 });
  const admin = createAdminClient();

  const { data: ex, error } = await admin.from("discovery_explorations").select("id, routes, research").eq("id", p.data.explorationId).eq("user_id", g.userId).maybeSingle();
  if (error) return NextResponse.json({ ok: false, error: "Could not load. Try again." }, { status: 500 });
  if (!ex) return NextResponse.json({ ok: false, error: "Not found" }, { status: 404 });
  const route = (ex.routes as MarketRoute[]).find((r) => r.id === p.data.routeId);
  if (!route) return NextResponse.json({ ok: false, error: "Not found" }, { status: 404 });
  if (route.question) return NextResponse.json({ ok: false, needsAnswer: route.question, error: route.question.text }, { status: 422 });

  const fingerprint = routeFingerprint(route);
  // The evidence rules version is part of the key AND checked on the stored result: a result saved under the old rules (when a
  // snippet of an unopened page counted as a source) is never served, and is replaced by the next run.
  const key = createHash("sha1").update(`${fingerprint}|rules${RESEARCH_RULES}`).digest("hex").slice(0, 12);
  const cached = usableCachedResearch((ex.research as Record<string, { key: string; at: string; result: unknown }> | null)?.[route.id], key, Date.now(), DAY);
  if (cached) return NextResponse.json({ ok: true, cached: true, result: cached, routeId: route.id, fingerprint });

  const blocked = await gateAIUsage(g.userId, "general");
  if (blocked) return blocked;
  const result = await runResearch(route, realDeps);
  // A failed or partial run is returned for a retry but not cached, so the next try fetches again.
  // The save is per route and conditional: it never replaces another route's result, and it is skipped (stale) if the founder
  // changed this route's assumptions while the search ran.
  let saved: "saved" | "stale" | "failed" | "partial" = "partial";
  if (!result.partial) saved = await saveRouteResearch(admin as never, g.userId, ex.id as string, route.id, fingerprint, { key, at: new Date().toISOString(), result });
  return NextResponse.json({ ok: true, cached: false, result, routeId: route.id, fingerprint, stale: saved === "stale", saved: saved === "saved" });
}
