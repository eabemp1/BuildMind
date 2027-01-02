/** Project-scoped, recorded Today evidence. A shown log is not proof a human viewed or performed a task. */
type Row = Record<string, unknown>;
type Project = { id: string; userId: string; createdAt: string };
type Task = { task: string; outcome: string | null; curated: boolean };
const DAY = 86_400_000;

export function firstProjectEvidence(project: Project, logs: Row[], events: Row[], now: number) {
  const start = Date.parse(project.createdAt);
  if (!Number.isFinite(start) || start > now) throw Error("Invalid first project timestamp");
  const scoped = (r: Row) => r.project_id === project.id && r.user_id === project.userId;
  const withinProject = (at: unknown) => {
    const time = typeof at === "string" ? Date.parse(at) : NaN;
    if (!Number.isFinite(time)) throw Error("Invalid evidence timestamp");
    return time >= start && time <= now ? time : null;
  };
  // Fallback telemetry is a nearby signal, not a link to the exact shown recommendation.
  const curatedAt = events.filter(scoped)
    .filter(e => Array.isArray(e.rules) && e.rules.includes("first_run_curated"))
    .map(e => withinProject(e.created_at)).filter((at): at is number => at !== null);
  const shown = logs.filter(scoped).filter(r => typeof r.session_id === "string" && r.session_id.startsWith("today_action:"))
    .map(r => ({ row: r, at: withinProject(r.recommendation_shown_at ?? r.created_at) }))
    .filter((r): r is { row: Row; at: number } => r.at !== null)
    .sort((a,b) => a.at - b.at || String(a.row.id).localeCompare(String(b.row.id)));
  const tasks: Task[] = [];
  const distinct = new Set<string>();
  const completed = new Set<string>();
  const days = new Set<string>();
  let latest: number | null = null;
  for (const {row, at} of shown) {
    days.add(new Date(at).toISOString().slice(0,10));
    latest = at;
    if (typeof row.action_shown !== "string" || !row.action_shown.trim()) continue;
    const title = row.action_shown.trim();
    if (row.outcome === "completed") completed.add(title);
    if (distinct.has(title)) continue;
    distinct.add(title);
    if (tasks.length < 3) tasks.push({
      task: title,
      outcome: typeof row.outcome === "string" ? row.outcome : null,
      curated: curatedAt.some(time => Math.abs(time - at) <= 120_000),
    });
  }
  return {
    tasks,
    // Sample completion is deliberately separate from all recorded distinct titles.
    finished: tasks.filter(t => t.outcome === "completed").length,
    recordedCompleted: completed.size,
    activeDays: days.size,
    lastSeenDays: latest === null ? null : Math.floor((now - latest) / DAY),
    daysSince: Math.floor((now - start) / DAY),
  };
}
