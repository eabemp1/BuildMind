/**
 * lib/work/todayMatch.ts: decides whether an open Work item is the active project's current Today task.
 * Anything that cannot be verified is a saved plan, never "Today's task".
 */
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/** The task Today shows now for this project, from the cached action. Null when it is another project's, another day's, or unknown. */
export function currentTodayTask(
  cache: { date?: string; projectId?: string; data?: { action?: string } } | null | undefined,
  projectId: string | null | undefined,
  today: string,
): string | null {
  if (!cache || !projectId || cache.projectId !== projectId || cache.date !== today || !cache.data?.action) return null;
  return cache.data.action;
}

const DAY_MS = 86400000;
const dayDiff = (a: string, b: string) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / DAY_MS;

/**
 * "Today's task" needs two things: the item's words are the active project's current Today task, and, for a plan opened
 * by id, it was prepared today (a day either side allows for the server's UTC day vs the founder's local day).
 * A task in the URL proves neither. Anything unverified is a saved plan.
 */
export function workItemLabel(
  itemTask: string,
  todayTask: string | null,
  opts?: { opensSavedPlan?: boolean; preparedDay?: string | null; today?: string },
): "Today's task" | "Saved plan" {
  if (!todayTask || norm(itemTask) !== norm(todayTask)) return "Saved plan";
  if (opts?.opensSavedPlan) {
    if (!opts.preparedDay || !opts.today || !Number.isFinite(dayDiff(opts.preparedDay, opts.today)) || dayDiff(opts.preparedDay, opts.today) > 1) return "Saved plan";
  }
  return "Today's task";
}
