import { cleanId, contactFunnelReport, DECISIONS, effectiveEvents, type Decision, type ExperimentEvent } from "@/lib/experiments";

export type EvidenceMilestones = {
  state: "available" | "inactive";
  interview: { recordedAt: string } | null;
  decision: { decision: Decision } | null;
};
export const EXPERIMENT_LIMIT = 20;
export const EVENT_LIMIT = 1000;
type ExperimentRow = { id: string; project_id: string; status: string; decision: unknown; decision_note: unknown; updated_at: string };
type ScopedEvent = ExperimentEvent & { experiment_id: string };
const RESULT_KINDS = new Set(["replied", "interview_completed", "no_reply", "blocked", "conversation", "declined", "pilot_agreed", "would_pay", "paid", "refunded", "delivered"]);
const time = (date: string) => Date.parse(date);

/** Evidence is current, complete, corrected founder reports, never a reward
 * mutation or an independent verification of traction. Unknown is not zero.
 * A saved decision does not have a historical live-mode marker or its own
 * timestamp: only show a current decided record backed by effective results. */
export function evidenceMilestones(projectId: string, experiments: ExperimentRow[], events: ScopedEvent[], now = Date.now()): EvidenceMilestones | null {
  if (!Number.isFinite(now) || !Array.isArray(experiments) || !Array.isArray(events) ||
      experiments.length > EXPERIMENT_LIMIT || events.length > EVENT_LIMIT ||
      experiments.some(e => !cleanId(e?.id) || e.project_id !== projectId || !["running","decided","archived"].includes(e.status) ||
        !Number.isFinite(time(e.updated_at)) || time(e.updated_at) > now) ||
      new Set(experiments.map(e => e.id)).size !== experiments.length) return null;
  const ids = new Set(experiments.map(e => e.id));
  if (events.some(e => !cleanId(e?.id) || !ids.has(e.experiment_id)) || new Set(events.map(e => e.id)).size !== events.length) return null;
  const first: ExperimentEvent[] = [];
  const decisions: Array<{ decision: Decision; updated: number; id: string }> = [];
  for (const e of experiments) {
    const rows = events.filter(row => row.experiment_id === e.id);
    if (!contactFunnelReport(rows, now)) return null;
    const effective = effectiveEvents(rows);
    first.push(...effective.filter(row => row.kind === "interview_completed"));
    const decision = DECISIONS.find(d => d === e.decision);
    if (e.status === "decided" && decision && typeof e.decision_note === "string" && e.decision_note.trim() &&
        effective.some(row => RESULT_KINDS.has(row.kind))) {
      decisions.push({ decision, updated: time(e.updated_at), id: e.id });
    }
  }
  first.sort((a,b) => time(a.created_at) - time(b.created_at) || a.id!.localeCompare(b.id!));
  decisions.sort((a,b) => b.updated-a.updated || a.id.localeCompare(b.id));
  return { state:"available", interview:first[0] ? { recordedAt:new Date(time(first[0].created_at)).toISOString() } : null,
    decision:decisions[0] ? {decision:decisions[0].decision} : null };
}
