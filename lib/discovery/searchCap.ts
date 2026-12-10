/**
 * lib/discovery/searchCap.ts: the daily cap on Discovery's live web searches (Tavily Basic).
 * One cap, shared by every Discovery user, per UTC day. COVERS DISCOVERY ONLY: other BuildMind features that use the same
 * TAVILY_API_KEY (Break my startup, agents) make their own calls and are not counted here.
 *
 * A slot is reserved on the server, atomically, BEFORE the provider is called (see reserve_discovery_search in
 * supabase/migrations/20261208120000_discovery_search_cap.sql). Attempts are counted, not successes: a timeout or an error
 * still used its slot. If the counter cannot be reached the search is not made.
 */
export const DEFAULT_DAILY_CAP = 10;
const MAX_DAILY_CAP = 1000;

/** DISCOVERY_SEARCH_DAILY_CAP: a whole number from 0 (searching off) to 1000. Anything else falls back to 10. */
export function dailyCap(raw: string | undefined = process.env.DISCOVERY_SEARCH_DAILY_CAP): number {
  if (raw === undefined || raw.trim() === "") return DEFAULT_DAILY_CAP;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 && n <= MAX_DAILY_CAP ? n : DEFAULT_DAILY_CAP;
}

export type SlotResult = "reserved" | "limit" | "unavailable";

export async function reserveSearchSlot(admin: { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> }, cap = dailyCap()): Promise<SlotResult> {
  try {
    const { data, error } = await admin.rpc("reserve_discovery_search", { p_cap: cap });
    if (error || typeof data !== "number" || !Number.isInteger(data) || data < 0) return "unavailable";
    return data > 0 ? "reserved" : "limit";
  } catch { return "unavailable"; }
}
