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

export function workItemLabel(itemTask: string, todayTask: string | null): "Today's task" | "Saved plan" {
  return todayTask && norm(itemTask) === norm(todayTask) ? "Today's task" : "Saved plan";
}
