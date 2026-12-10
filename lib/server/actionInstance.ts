/**
 * lib/server/actionInstance.ts: the persisted INSTANCE of Today's action.
 *
 * Wording is not identity: replacing task A with task B that has identical words (same project, same local day) gives the same
 * wording-derived action id. Every new Today action is therefore stamped with its own `instance` (a random id, written with the
 * action into today_action_cache by whoever writes it). A saved draft made for Today's action carries that instance in its
 * key, so the draft of an earlier instance is never the draft of the current one, whatever the wording.
 * A Break My Startup test the founder chose already has its own persisted id (`pin:...`), so it needs no instance.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { newActionInstance } from "@/lib/actionId";

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
type Args = { projectId: string; dayKey: string; task: string };
type CacheValue = { date?: string; projectId?: string; instance?: string; data?: { action?: string } } | null;
const matches = (c: CacheValue, a: Args) => Boolean(c && c.projectId === a.projectId && c.date === a.dayKey && c.data?.action && norm(c.data.action) === norm(a.task));

/** The instance of the action Today holds now for this project, day and task. Null when none is stamped (an action saved before instances) or the task is not Today's. */
export async function getActionInstance(admin: SupabaseClient, userId: string, a: Args): Promise<string | null> {
  try {
    const { data } = await admin.from("user_behavior_state").select("value").eq("user_id", userId).eq("key", "today_action_cache").maybeSingle();
    const c = (data?.value ?? null) as CacheValue;
    return matches(c, a) && typeof c?.instance === "string" && c.instance ? c.instance : null;
  } catch { return null; }
}

/**
 * Like getActionInstance, but an action saved before instances existed is stamped now, so it too gets its own draft instead of being
 * matched by wording. The stamp is written only if nothing else wrote the cache since it was read; otherwise null (the task moved on).
 */
export async function ensureActionInstance(admin: SupabaseClient, userId: string, a: Args): Promise<string | null> {
  try {
    const { data } = await admin.from("user_behavior_state").select("value, updated_at").eq("user_id", userId).eq("key", "today_action_cache").maybeSingle();
    const c = (data?.value ?? null) as CacheValue;
    if (!matches(c, a)) return null;
    if (typeof c?.instance === "string" && c.instance) return c.instance;
    const instance = newActionInstance();
    const observed = ((data as { updated_at?: string | null } | null)?.updated_at) ?? null;
    const now = new Date();
    const stamp = observed && now.getTime() <= Date.parse(observed) ? new Date(Date.parse(observed) + 1).toISOString() : now.toISOString();
    let q = admin.from("user_behavior_state").update({ value: { ...(c as object), instance }, updated_at: stamp }).eq("user_id", userId).eq("key", "today_action_cache");
    q = observed === null ? q.is("updated_at", null) : q.eq("updated_at", observed);
    const { data: hit } = await q.select("user_id");
    if (Array.isArray(hit) && hit.length > 0) return instance;
    return await getActionInstance(admin, userId, a); // someone else wrote first: use theirs only if it is still this task
  } catch { return null; }
}

/** The key a draft for Today's action is saved under. Wording-derived id, plus the instance when there is one. */
export const draftKeyFor = (actionId: string, instance: string | null, kind: string) => `${actionId}${instance && !actionId.startsWith("pin:") ? `~${instance}` : ""}|${kind}`;
