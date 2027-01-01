/** Cache admission is deliberately separate from execution. A cached card is a
 * read-only preview until the same-owner server check-in/pin/cache reads finish. */
export type TodayCacheLike<T> = { date?: string; projectId?: string; stage?: string; generatedAt?: string; data?: T; instance?: string };
export type TodayCacheScope = { ownerId: string; projectId: string; stage: string; day: string };
export function scopedTodayCache<T>(cache: TodayCacheLike<T> | null | undefined, scope: TodayCacheScope, valid: (value: unknown) => value is T, options: { checkinDay?: string | null; reflectionTime?: number; cacheTime?: number; force?: boolean } = {}): TodayCacheLike<T> & {data:T} | null {
  if (!scope.ownerId || !scope.projectId || options.force || options.checkinDay === scope.day || !cache || cache.date !== scope.day || cache.projectId !== scope.projectId || cache.stage !== scope.stage || !valid(cache.data)) return null;
  const reflected = options.reflectionTime ?? 0;
  const generated = Number.isFinite(Date.parse(cache.generatedAt ?? "")) ? Date.parse(cache.generatedAt!) : options.cacheTime ?? 0;
  if (reflected > 0) {
    const d = new Date(reflected);
    const reflectDay = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
    if (reflectDay === scope.day && (!generated || reflected > generated)) return null;
  }
  return cache as TodayCacheLike<T> & {data:T};
}
/** Read only the verified owner's namespaced keys, never the legacy unscoped fallback. */
export function readLocalTodayState<T>(store: Pick<Storage, 'getItem'>, ownerId: string) {
  const read = (key: string) => { try { return store.getItem(`bm_u:${ownerId}:${key}`); } catch { return null; } };
  let cache: TodayCacheLike<T> | null = null;
  try { cache = JSON.parse(read(`bm_today_action_cache_${ownerId}`) ?? 'null'); } catch { /* unavailable */ }
  return {cache, checkinDay: read(`bm_checkin_done_date_${ownerId}`), reflectionTime: Number(read(`bm_last_reflection_ts_${ownerId}`) ?? 0), cacheTime: Number(read(`bm_today_action_cache_ts_${ownerId}`) ?? 0)};
}
export async function readTodayBehavior<T>(signal: AbortSignal, ownerId: string): Promise<T> {
  const keys = 'checkin_done_date,today_action,today_action_cache,in_app_evidence_cue';
  const r = await fetch(`/api/user/behavior-state?keys=${encodeURIComponent(keys)}&expectedOwner=${encodeURIComponent(ownerId)}`, {cache:'no-store', headers:{'Cache-Control':'no-cache'},signal});
  if (!r.ok) throw Error(`Today state unavailable (${r.status})`);
  const j = await r.json();
  if (j?.ok !== true || j.ownerVerified !== true || !j.values || typeof j.values !== 'object' || Array.isArray(j.values)) throw Error('Today state unavailable');
  return j.values as T;
}
