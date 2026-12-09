/**
 * POST /api/discovery/research: live evidence for one market route of the caller's own exploration.
 * Needs NEXT_PUBLIC_DISCOVERY_ENABLED=1 and DISCOVERY_LIVE_RESEARCH=1 (a separate switch, because it spends provider
 * money). Counted against the plan's AI allowance, bounded by lib/discovery/research.ts, and cached for 24 hours per
 * route and assumptions so a repeat view does not fetch again.
 *
 * Live search: one Tavily Basic query per new run, no retry and no fallback provider. A slot from the shared daily cap
 * (lib/discovery/searchCap.ts, Discovery only) is reserved atomically BEFORE the provider is called; reopening a saved result
 * uses none. When the cap is reached, the counter is unavailable, or Tavily fails, nothing is cached and any evidence already
 * saved for this route is returned unchanged with a plain notice.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { createHash } from "crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { chargeAIUsageGate, peekAIUsage } from "@/app/api/ai/_usageGate";
import { refundAIUsage } from "@/lib/server/aiUsageRefund";
import { createRealDeps } from "@/lib/discovery/deps";
import { receiptView } from "@/lib/discovery/tavily";
import { discoveryGuard } from "@/lib/discovery/server";
import { RESEARCH_RULES, liveResearchEnabled, runResearch, usableCachedResearch } from "@/lib/discovery/research";
import { routeFingerprint } from "@/lib/discovery/edits";
import { saveRouteResearch } from "@/lib/discovery/persist";
import { reserveSearchSlot } from "@/lib/discovery/searchCap";
import { tavilyConfigured } from "@/lib/discovery/tavily";
import type { MarketRoute } from "@/lib/discovery/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;
const Body = z.object({ explorationId: z.string().uuid(), routeId: z.string().max(80) });
const DAY = 24 * 3600 * 1000;

export async function POST(request: Request) {
  const g = await discoveryGuard();
  if ("res" in g) return g.res;
  if (!liveResearchEnabled()) return NextResponse.json({ ok: false, error: "Live research is not switched on.", code: "live_research_off" }, { status: 503 });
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

  // Evidence already saved for this route under today's rules and assumptions, however old: kept when no new search can run.
  const existing = usableCachedResearch((ex.research as Record<string, { key: string; at: string; result: unknown }> | null)?.[route.id], key, Date.now(), Infinity);
  const noSearch = (failure: "limit" | "unavailable", search?: unknown) =>
    NextResponse.json({ ok: true, cached: false, failure, note: failure === "limit" ? "Daily search limit reached" : "Search unavailable", result: existing, routeId: route.id, fingerprint, ...(search ? { search } : {}) });
  if (!tavilyConfigured()) return noSearch("unavailable"); // no key: no search, so no slot and no allowance are used
  // Order matters, because two different things are spent here:
  //  1. Can this person be charged at all? (read-only) An ineligible person never takes a search slot.
  //  2. Reserve a slot from the shared daily cap, atomically. A refused request never charges the person's AI allowance.
  //  3. Charge the allowance, on the per-bucket counter ONLY and failing closed for every plan (strict): if that counter cannot be
  //     charged, nothing is searched, so a refund always goes to the counter that was charged. If it is refused in that narrow race, no search is made (the slot stays used: never given back).
  //  4. Only then call the provider.
  // A cached result (above) does none of this: no allowance, no slot, no provider.
  const ineligible = await peekAIUsage(g.userId, "general", { strict: true });
  if (ineligible) return ineligible;

  const slot = await reserveSearchSlot(admin as never);
  if (slot === "limit") return noSearch("limit");
  if (slot === "unavailable") return noSearch("unavailable");

  const charge = await chargeAIUsageGate(g.userId, "general", { strict: true });
  if ("blocked" in charge) return charge.blocked;

  const live = createRealDeps();
  const result = await runResearch(route, live.deps);
  // Tavily's own receipt for this run's single request. Missing means unknown: it is reported as unknown and never retried.
  const search = receiptView(live.receipt(), live.extraction);
  console.info(`[discovery-search] request_id=${search.requestId ?? "unknown"} credits=${search.credits ?? "unknown"} extraction=${search.extraction}`);
  if (result.failure) {
    // The search never produced anything and no model call was made: the founder's allowance is given back, but only if a charge was
    // CONFIRMED, and against the UTC day and month it was counted in (a search that straddles midnight must not refund the new day).
    // The slot is not given back: attempts are counted.
    if (charge.receipt.charged && charge.receipt.mode === "v2") await refundAIUsage(g.userId, "general", new Date(`${charge.receipt.today}T12:00:00Z`));
    return noSearch("unavailable", search);
  }
  result.search = search;
  // A failed or partial run is returned for a retry but not cached, so the next try fetches again.
  // The save is per route and conditional: it never replaces another route's result, and it is skipped (stale) if the founder
  // changed this route's assumptions while the search ran.
  let saved: "saved" | "stale" | "failed" | "partial" = "partial";
  if (!result.partial) saved = await saveRouteResearch(admin as never, g.userId, ex.id as string, route.id, fingerprint, { key, at: new Date().toISOString(), result });
  return NextResponse.json({ ok: true, cached: false, result, routeId: route.id, fingerprint, search, stale: saved === "stale", saved: saved === "saved" });
}
