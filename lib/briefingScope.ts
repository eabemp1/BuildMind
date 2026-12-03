/**
 * lib/briefingScope.ts: a morning briefing makes claims about one project (its stage, its gaps, its risk),
 * so a stored briefing may only be shown for the project it was written for.
 * The project id lives in raw_context, so no migration is needed. A briefing stored before this
 * (no project id) cannot be verified, so it is treated as not matching any project.
 */
export type StoredBriefing = { raw_context?: unknown } & Record<string, unknown>;

export function briefingProjectId(row: StoredBriefing | null | undefined): string | null {
  const id = (row?.raw_context as { projectId?: unknown } | null | undefined)?.projectId;
  return typeof id === "string" && id ? id : null;
}

/** The newest stored briefing written for exactly this project. Rows are expected newest first. */
export function pickBriefingForProject<T extends StoredBriefing>(rows: T[] | null | undefined, projectId: string | null | undefined): T | null {
  if (!projectId) return null;
  return (rows ?? []).find((r) => briefingProjectId(r) === projectId) ?? null;
}

/** Today's cached task is only Today's task for the project it was cached for. */
export function todayActionForProject(cache: { projectId?: string; data?: { action?: string } } | null | undefined, projectId: string): string | null {
  return cache?.projectId === projectId && cache.data?.action ? cache.data.action : null;
}
