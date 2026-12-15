import type { createAdminClient } from "@/lib/supabase/admin";
import { projectSaysSimulated } from "@/lib/testMode";
import { workOutcomePrompt } from "./outcomeContract";
import { workOutcomePilotEnabledFor } from "./outcomePilot";

type DB = ReturnType<typeof createAdminClient>;
type ProjectSnapshot = [string | null, string | null, string | null];
type WorkLive = { state: "live"; snapshot: ProjectSnapshot } | { state: "not_found" | "inactive" | "unavailable" };

export async function checkLiveWorkProject(db: DB, user: string, project: string): Promise<WorkLive> {
  try {
    const [p, m] = await Promise.all([
      db.from("projects").select("name,description,problem").eq("id", project).eq("user_id", user).maybeSingle(),
      db.from("user_behavior_state").select("value").eq("user_id", user).eq("key", "test_mode").maybeSingle(),
    ]);
    if (p.error || m.error) return { state: "unavailable" };
    if (!p.data) return { state: "not_found" };
    if (!m.data?.value || typeof m.data.value !== "object" || m.data.value.on !== false) return { state: "inactive" };
    const fields = [p.data.name, p.data.description, p.data.problem];
    if (!fields.every(v => v === null || typeof v === "string")) return { state: "unavailable" };
    const snapshot = fields as ProjectSnapshot;
    if (projectSaysSimulated(snapshot.join(" "))) return { state: "inactive" };
    return { state: "live", snapshot };
  } catch {
    return { state: "unavailable" };
  }
}

export function workOutcomeTodayEnabledFor(user: string): boolean {
  return process.env.WORK_OUTCOME_TODAY_CONTEXT === "1" && workOutcomePilotEnabledFor(user);
}

export async function loadWorkOutcomePrompt(db: DB, user: string, project: string): Promise<string> {
  if (!workOutcomeTodayEnabledFor(user)) return "";
  try {
    const scope = await checkLiveWorkProject(db, user, project);
    if (scope.state !== "live") return "";
    const r = await db.rpc("list_work_outcomes_for_today", { p_user: user, p_project: project, p_snapshot: scope.snapshot });
    return r.error ? "" : workOutcomePrompt(r.data);
  } catch {
    return "";
  }
}
