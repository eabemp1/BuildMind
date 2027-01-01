/** Today keeps the day's action in this browser. When the founder picks a different action elsewhere, that copy must go. */
export function dropTodayActionCache(store: Pick<Storage, "length" | "key" | "removeItem"> & Partial<Pick<Storage, "getItem">>): number {
  const keys: string[] = [];
  const activeOwner = store.getItem?.("bm_active_user_id");
  const scoped = activeOwner ? `bm_u:${activeOwner}:bm_today_action_cache` : null;
  for (let i = 0; i < store.length; i++) { const k = store.key(i); if (k && (k.startsWith("bm_today_action_cache") || (scoped && k.startsWith(scoped)))) keys.push(k); }
  keys.forEach((k) => store.removeItem(k));
  return keys.length;
}
