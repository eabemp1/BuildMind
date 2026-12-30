import type { TodayActionCache } from "@/lib/todayActionCache";

type SwapScope = { projectId: string; dayKey: string; action: string; originalInstance: string | null };

/** Only replace the display with the exact detached cache the server committed. */
export async function commitAlternativeSwap(
  scope: SwapScope,
  send: () => Promise<Response>,
  isCurrent: () => boolean,
  adopt: (cache: TodayActionCache) => void,
): Promise<"committed" | "unconfirmed" | "superseded"> {
  let receipt: { ok?: boolean; cacheUpdated?: boolean; cache?: TodayActionCache } | null;
  try {
    const response = await send();
    receipt = response.ok ? await response.json() : null;
  } catch {
    receipt = null;
  }
  if (!isCurrent()) return "superseded";
  const cache = receipt?.cache;
  const data = cache?.data as (TodayActionCache["data"] & { log_row_id?: unknown; pinId?: unknown; radarItemId?: unknown }) | undefined;
  if (
    !receipt?.ok || !receipt.cacheUpdated || !cache ||
    cache.projectId !== scope.projectId || cache.date !== scope.dayKey ||
    typeof cache.instance !== "string" || !cache.instance || cache.instance === scope.originalInstance ||
    data?.action !== scope.action || data.log_row_id || data.intelligence?.recommendation_id || data.pinId || data.radarItemId
  ) return "unconfirmed";

  adopt(cache);
  return "committed";
}
