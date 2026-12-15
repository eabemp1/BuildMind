import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { projectSaysSimulated, TEST_MODE_KEY } from "@/lib/testMode";
import { PostHogSnapshotSchema } from "./posthogSnapshot";

const DAY = 86_400_000;
const ID = z.string().uuid();

export function postHogAdvice(value: unknown, now: Date): string {
  const r = PostHogSnapshotSchema.safeParse(value);
  if (!r.success) return "";
  const { start, end, importedAt, pageviews } = r.data;
  const startMs = Date.parse(start + "T00:00:00Z");
  const endMs = Date.parse(end + "T00:00:00Z");
  const imported = Date.parse(importedAt);
  const clock = now.getTime();
  if (![startMs, endMs, imported, clock].every(Number.isFinite) || endMs - startMs !== 7 * DAY
    || new Date(startMs).toISOString().slice(0, 10) !== start || new Date(endMs).toISOString().slice(0, 10) !== end
    || importedAt.slice(0, 10) !== end || imported < endMs || imported > clock || clock - imported > 2 * DAY || clock - endMs > 3 * DAY) return "";
  return [
    "POSTHOG, optional tracked traffic context for this project:",
    `${pageviews} tracked pageviews across seven complete UTC days (${start} to ${end} exclusive, imported ${importedAt.slice(0, 10)}).`,
    "Use only if traffic or instrumentation is relevant to the next task. This is a PostHog project total and may include preview and other hosts; do not assume production-only traffic. These are not unique people, signups, activation, conversions or customers; capture may be incomplete.",
    pageviews === 0 ? "Zero tracked pageviews is not proof of zero traffic. Check the tracking setup before drawing any conclusion." : "",
  ].filter(Boolean).join(" ");
}

/** Snapshot only. No request to PostHog, no saved credential, no cross-project fallback. */
export async function loadPostHogAdvice(db: SupabaseClient, userId: string, projectId: string, now = new Date()): Promise<string> {
  if (process.env.POSTHOG_SNAPSHOT_ENABLED !== "1" || !ID.safeParse(projectId).success || !ID.safeParse(userId).success) return "";
  try {
    const [project, mode] = await Promise.all([
      db.from("projects").select("id,name,description,problem").eq("id", projectId).eq("user_id", userId).maybeSingle(),
      db.from("user_behavior_state").select("value").eq("user_id", userId).eq("key", TEST_MODE_KEY).maybeSingle(),
    ]);
    if (project.error || mode.error || project.data?.id !== projectId) return "";
    const p = project.data;
    if (projectSaysSimulated([p.name, p.description, p.problem].filter(v => typeof v === "string").join(" "))) return "";
    // An absent row follows the normal setting default; unexpected stored values are not admitted.
    const setting = mode.data?.value;
    if (mode.data && (!setting || typeof setting !== "object" || setting.on !== false)) return "";
    const r = await db.from("posthog_project_snapshots").select("snapshot").eq("user_id", userId).eq("project_id", projectId).maybeSingle();
    return r.error ? "" : postHogAdvice(r.data?.snapshot, now);
  } catch {
    return "";
  }
}
