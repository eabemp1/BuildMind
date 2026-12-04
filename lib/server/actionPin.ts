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
