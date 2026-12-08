/**
 * lib/actionId.ts: the one saved action ID.
 *
 * Break My Startup, Today, the morning briefing and Work all name "today's task for this project" with this ID, and the
 * Work draft cache uses it as its database key, so two projects can never share a draft and a draft is never found for
 * the wrong project or day.
 *
 *   - A task the founder chose from a Break My Startup teardown keeps that teardown's own id: "pin:<predictionId>:<testId>".
 *     It is stable across days while the choice stands, and it belongs to one analysis, so one project.
 *   - Any other task is "a:<hash of project | founder-local day | task words>".
 *
 * Pure and client-safe (no node modules). The hash is not a security boundary: ids are only ever compared within one
 * signed-in founder's own rows, and every lookup also filters by user.
 */
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/** Two 32-bit FNV-1a passes with different seeds: 16 hex characters. */
function hash16(s: string): string {
  let a = 0x811c9dc5, b = 0x01000193 ^ 0x9e3779b9;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x85ebca6b) ^ (b >>> 13);
  }
  return ((a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0"));
}

/** A new id for each Today action as it is created or replaced. Persisted with the action; wording never stands in for it. */
export function newActionInstance(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  return c?.randomUUID ? c.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

export function actionIdFor(args: { projectId: string; dayKey: string; task: string; pinId?: string | null }): string {
  if (args.pinId) return `pin:${args.pinId}`;
  return `a:${hash16(`${args.projectId}|${args.dayKey}|${norm(args.task)}`)}`;
}

/** The founder's local calendar day as YYYY-MM-DD (the browser's own clock and zone). */
export function localDayKey(d: Date = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export const isDayKey = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(`${s}T00:00:00Z`));

/** A client-sent day is accepted only within a day either side of the server's UTC day (time zones span 26 hours). Otherwise the server's day. */
export function acceptDayKey(sent: unknown, now: Date = new Date()): string {
  const utc = now.toISOString().slice(0, 10);
  if (!isDayKey(sent)) return utc;
  return Math.abs(Date.parse(`${sent}T00:00:00Z`) - Date.parse(`${utc}T00:00:00Z`)) <= 86400000 ? sent : utc;
}
