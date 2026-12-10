import type { SupabaseClient } from "@supabase/supabase-js";
import { activePin, type BreakPredictionRow } from "@/lib/agentToToday";
import { actionIdFor } from "@/lib/actionId";

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * The saved action ID for a task on a project and day. If the task is the Break My Startup test the founder chose for
 * this project, the ID is that test's own. Reads only the caller's rows. If the lookup fails the derived ID is used.
 */
export async function resolveActionId(admin: SupabaseClient, userId: string, args: { projectId: string; dayKey: string; task: string }): Promise<string> {
  let pinId: string | null = null;
  try {
    const { data } = await admin.from("break_predictions").select("id, project_id, tests, created_at").eq("user_id", userId).order("created_at", { ascending: false }).limit(5);
    const pin = activePin((data ?? []) as BreakPredictionRow[], args.projectId);
    if (pin && norm(pin.test) === norm(args.task)) pinId = pin.actionId;
  } catch { /* derived id */ }
  return actionIdFor({ ...args, pinId });
}

/**
 * Today's task for this project and founder-local day, with its saved action ID, checked on the server.
 * The founder's chosen Break test for this exact project comes first (the same order Today uses), then Today's saved
 * action for that project and day. Null when neither exists.
 */
export async function resolveTodayAction(admin: SupabaseClient, userId: string, args: { projectId: string; dayKey: string }): Promise<{ task: string; actionId: string } | null> {
  try {
    const { data } = await admin.from("break_predictions").select("id, project_id, tests, created_at").eq("user_id", userId).order("created_at", { ascending: false }).limit(5);
    const pin = activePin((data ?? []) as BreakPredictionRow[], args.projectId);
    if (pin) return { task: pin.test, actionId: `pin:${pin.actionId}` };
  } catch { /* fall through to the cache */ }
  try {
    const { data: row } = await admin.from("user_behavior_state").select("value").eq("user_id", userId).eq("key", "today_action_cache").maybeSingle();
    const c = row?.value as { date?: string; projectId?: string; data?: { action?: string } } | null;
    if (c && c.projectId === args.projectId && c.date === args.dayKey && c.data?.action) return { task: c.data.action, actionId: actionIdFor({ projectId: args.projectId, dayKey: args.dayKey, task: c.data.action }) };
  } catch { /* unknown */ }
  return null;
}

/** A draft is "today's task" only if its saved action ID equals Today's, it was made for this project, and it is for this local day. */
export function draftIsTodays(row: { task_hash?: string | null; project_id?: string | null; day?: string | null }, today: { actionId: string } | null, projectId: string, dayKey: string): boolean {
  if (!today || !row.task_hash || row.project_id !== projectId || row.day !== dayKey) return false;
  const i = row.task_hash.lastIndexOf("|");
  // The saved key is "<action id>[~<instance>]|<kind>"; the action id is what Today's own id is compared with.
  return i > 0 && row.task_hash.slice(0, i).split("~")[0] === today.actionId;
}
