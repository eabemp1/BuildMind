/**
 * lib/briefingScope.ts: a morning briefing makes claims about one project (its stage, its gaps, its risk),
 * so a stored briefing may only be shown for the project it was written for.
 * The project id lives in raw_context, so no migration is needed. A briefing stored before this
 * (no project id) cannot be verified, so it is treated as not matching any project.
 */
import { createHash } from "crypto";

export type StoredBriefing = { raw_context?: unknown } & Record<string, unknown>;

export function briefingProjectId(row: StoredBriefing | null | undefined): string | null {
  const id = (row?.raw_context as { projectId?: unknown } | null | undefined)?.projectId;
  return typeof id === "string" && id ? id : null;
}

export function briefingDayKey(row: StoredBriefing | null | undefined): string | null {
  const d = (row?.raw_context as { dayKey?: unknown } | null | undefined)?.dayKey;
  return typeof d === "string" && d ? d : null;
}

/**
 * The newest stored briefing written for exactly this project and this day. Rows are expected newest first.
 * A briefing with no recorded day cannot be shown as today's, so it never matches.
 */
export function pickBriefingForProject<T extends StoredBriefing>(rows: T[] | null | undefined, projectId: string | null | undefined, dayKey?: string | null): T | null {
  if (!projectId) return null;
  return (rows ?? []).find((r) => briefingProjectId(r) === projectId && (!dayKey || briefingDayKey(r) === dayKey)) ?? null;
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
/** Identifies the task a briefing was written around. The NOW, RISK and GAP lines are only valid for this task. */
export function briefingActionKey(projectId: string, dayKey: string, action: string): string {
  return createHash("sha1").update(`${projectId}|${dayKey}|${norm(action)}`).digest("hex").slice(0, 16);
}

/** The task Today holds for this project on this day, if its cache says so. */
export function todayActionForDay(cache: { date?: string; projectId?: string; data?: { action?: string } } | null | undefined, projectId: string, dayKey: string): string | null {
  return cache?.projectId === projectId && cache.date === dayKey && cache.data?.action ? cache.data.action : null;
}

/** Today's cached task is only Today's task for the project it was cached for. */
export function todayActionForProject(cache: { projectId?: string; data?: { action?: string } } | null | undefined, projectId: string): string | null {
  return cache?.projectId === projectId && cache.data?.action ? cache.data.action : null;
}
