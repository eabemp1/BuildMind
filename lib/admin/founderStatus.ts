/**
 * lib/admin/founderStatus.ts — one plain line saying whether a new founder is in danger of leaving. Pure.
 * Counted from what happened (tasks finished, days they showed up), never guessed.
 */
export interface FounderActivity { daysSince: number; finished: number; activeDays: number; lastSeenDays: number | null }
export type RiskLevel = "ok" | "watch" | "risk";

export function founderStatus(a: FounderActivity): { level: RiskLevel; text: string } {
  if (a.finished > 0 && a.lastSeenDays !== null && a.lastSeenDays <= 1) return { level: "ok", text: "Completed outcome recorded; recent Today log" };
  if (a.finished > 0) return { level: "watch", text: `Completed outcome recorded; last Today log ${a.lastSeenDays ?? a.daysSince} days ago` };
  if (a.daysSince <= 0) return { level: "ok", text: "First recorded project today; too early to assess" };
  if (a.daysSince >= 2) return { level: "risk", text: `Day ${a.daysSince} and no completed outcome recorded` };
  return { level: "watch", text: "Day 1 and no completed outcome recorded" };
}
