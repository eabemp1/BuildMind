/**
 * lib/discovery/persist.ts: saving research for ONE route without erasing anything else.
 * The research column holds one entry per route. Parallel requests for different routes, or an edit to the exploration while
 * research runs, must not overwrite each other, so each save re-reads the row and writes only if it is still the row it read
 * (compare-and-swap on updated_at). It re-checks the route's assumptions each time, so a result researched under assumptions
 * the founder has since changed is never stored.
 */
import { routeFingerprint } from "./edits";
import type { MarketRoute } from "./types";

type Admin = { from: (t: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any
export type SaveOutcome = "saved" | "stale" | "failed";

export async function saveRouteResearch(
  admin: Admin, userId: string, explorationId: string, routeId: string, expectedFingerprint: string, entry: unknown,
): Promise<SaveOutcome> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const { data: row, error } = await admin.from("discovery_explorations").select("routes, research, updated_at").eq("id", explorationId).eq("user_id", userId).maybeSingle();
    if (error || !row) return "failed";
    const route = (row.routes as MarketRoute[]).find((r) => r.id === routeId);
    if (!route || routeFingerprint(route) !== expectedFingerprint) return "stale";
    const observed = (row.updated_at as string | null) ?? null;
    const now = Date.now();
    const stamp = new Date(observed && now <= Date.parse(observed) ? Date.parse(observed) + 1 : now).toISOString();
    let q = admin.from("discovery_explorations").update({ research: { ...((row.research as object | null) ?? {}), [routeId]: entry }, updated_at: stamp }).eq("id", explorationId).eq("user_id", userId);
    q = observed === null ? q.is("updated_at", null) : q.eq("updated_at", observed);
    const { data: hit, error: werr } = await q.select("id");
    if (werr) return "failed";
    if (Array.isArray(hit) && hit.length > 0) return "saved";
  }
  return "failed";
}
