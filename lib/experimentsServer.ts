import type { SupabaseClient } from "@supabase/supabase-js";
import { decidedExperimentGuidance, experimentBlock, effectiveEvents, contactFunnelReport, type Experiment, type ExperimentEvent, type MilestoneRef } from "@/lib/experiments";
import { loopBlock, loopStage, type Evidence, type LoopStage, type Offer } from "@/lib/experimentLoop";
import { loadProject } from "@/lib/prep/engine";
import { loadTestMode } from "@/lib/testMode";
import { checkLiveWorkProject, workOutcomeTodayEnabledFor } from "@/lib/work/outcomeServer";

export const EVENT_COLS = "id, experiment_id, who, kind, detail, created_at, corrects_id, synthetic";
const FUNNEL_EVENT_COLS = EVENT_COLS + ", work_item_id, conversation_person_id";
export type ScopedExperimentEvent = ExperimentEvent & { experiment_id: string };

/** Complete bounded, owner-scoped event read. A missing exact count, duplicate
 * row, unknown experiment or truncation withholds cumulative facts.
 */
export async function readCompleteExperimentEvents(admin: SupabaseClient, userId: string, ids: string[], max = 1000): Promise<{ rows: ScopedExperimentEvent[]; complete: boolean; failed: boolean }> {
  if (!ids.length) return { rows: [], complete: true, failed: false };
  try {
    const r = await admin.from("experiment_events").select(FUNNEL_EVENT_COLS, { count: "exact" })
      .eq("user_id", userId).in("experiment_id", ids).order("created_at", { ascending: true }).limit(max + 1);
    if (r.error || !Array.isArray(r.data)) return { rows: [], complete: false, failed: true };
    const rows = r.data as unknown as ScopedExperimentEvent[];
    if (rows.some(e => !ids.includes(e.experiment_id))) return { rows: [], complete: false, failed: true };
    const complete = Number.isSafeInteger(r.count) && r.count === rows.length && rows.length <= max &&
      rows.every(e => typeof e.id === "string" && Boolean(e.id)) && new Set(rows.map(e => e.id)).size === rows.length;
    return { rows, complete, failed: false };
  } catch { return { rows: [], complete: false, failed: true }; }
}

/** Evidence and offer versions for experiments. Quietly empty when the loop migration has not been run. */
export async function loadLoopRecords(admin: SupabaseClient, ids: string[]): Promise<{ evidence: Array<Evidence & { experiment_id: string }>; offers: Array<Offer & { experiment_id: string }> }> {
  if (!ids.length) return { evidence: [], offers: [] };
  try {
    const [ev, of] = await Promise.all([
      admin.from("experiment_evidence").select("id, experiment_id, kind, status, note, source, source_date, last_checked, created_at, synthetic").in("experiment_id", ids).order("created_at", { ascending: true }).limit(300),
      admin.from("experiment_offers").select("id, experiment_id, version, problem, solution, availability, scope, proof, price_hypothesis, evidence_ids, created_at, synthetic").in("experiment_id", ids).order("version", { ascending: true }).limit(300),
    ]);
    return { evidence: (ev.error ? [] : ev.data ?? []) as Array<Evidence & { experiment_id: string }>, offers: (of.error ? [] : of.data ?? []) as Array<Offer & { experiment_id: string }> };
  } catch {
    return { evidence: [], offers: [] };
  }
}

/** The project's milestones, in roadmap order. Tolerates older schemas that lack some columns. */
export async function loadMilestones(admin: SupabaseClient, userId: string, projectId: string | null | undefined): Promise<MilestoneRef[]> {
  if (!projectId) return [];
  try {
    type Row = { id: string; title: string | null; stage?: string | null; status?: string | null; is_completed?: boolean | null };
    let rows: Row[] | null = null;
    const full = await admin.from("milestones").select("id, title, stage, status, is_completed").eq("project_id", projectId).eq("user_id", userId).order("order_index", { ascending: true }).limit(60);
    if (!full.error) rows = full.data as Row[];
    else rows = (await admin.from("milestones").select("id, title, status").eq("project_id", projectId).limit(60)).data as Row[] | null;
    return (rows ?? []).map((m) => ({ id: m.id, title: m.title ?? "Untitled milestone", stage: m.stage ?? null, done: m.status === "completed" || m.is_completed === true }));
  } catch {
    return [];
  }
}

/** The stage this experiment is at: the founder's choice, else the project's stage, with a founder-reported payment informing the experiment's suggested stage (not verified revenue). */
export async function stageFor(admin: SupabaseClient, userId: string, exp: { stage?: string | null; project_id?: string | null }, events: ExperimentEvent[], milestoneStage?: string | null): Promise<{ stage: LoopStage; projectStage: string | null }> {
  let projectStage: string | null = null;
  try { projectStage = (await loadProject(admin, userId, exp.project_id ?? null)).stage ?? null; } catch { /* project unreadable: the most cautious stage applies */ }
  const paid = effectiveEvents(events).some((e) => e.kind === "paid");
  // The founder's own choice wins, then the stage of the milestone the experiment belongs to, then the project's stage.
  return { stage: loopStage(exp.stage, milestoneStage || projectStage, paid), projectStage };
}

/** The founder's newest running experiment for this project (or any, without a project), with events. Null if none or the table is not there yet. */
export async function loadCurrentExperiment(admin: SupabaseClient, userId: string, projectId?: string | null): Promise<Experiment | null> {
  try {
    let q = admin.from("customer_experiments").select("*").eq("user_id", userId).eq("status", "running").order("updated_at", { ascending: false }).limit(1);
    if (projectId) q = q.eq("project_id", projectId);
    const { data } = await q;
    const e = data?.[0] as Experiment | undefined;
    if (!e) return null;
    const proof = await readCompleteExperimentEvents(admin, userId, [e.id], 200);
    let evs: unknown[] | null = proof.rows;
    // Preserve the older state view if lineage columns are unavailable; never
    // treat that fallback as full cumulative evidence.
    if (proof.failed) {
      const old = await admin.from("experiment_events").select(EVENT_COLS).eq("user_id", userId).eq("experiment_id", e.id).order("created_at", { ascending: true }).limit(200);
      evs = old.error ? (await admin.from("experiment_events").select("id, experiment_id, who, kind, detail, created_at").eq("user_id", userId).eq("experiment_id", e.id).order("created_at", { ascending: true }).limit(200)).data : old.data;
    }
    const milestone = e.milestone_id ? (await loadMilestones(admin, userId, e.project_id)).find((m) => m.id === e.milestone_id) ?? null : null;
    return { ...e, events: (evs ?? []) as unknown as ExperimentEvent[], milestone, funnelReport: proof.complete ? contactFunnelReport(proof.rows) : null };
  } catch {
    return null;
  }
}

export async function experimentContext(admin: SupabaseClient, userId: string, projectId?: string | null): Promise<string> {
  const e = await loadCurrentExperiment(admin, userId, projectId);
  if (!e) return "";
  const base = experimentBlock(e);
  try {
    if (await loadTestMode(admin, userId)) return `${base}\nThis account is marked as a test run: nothing recorded counts as real.`;
    const { evidence, offers } = await loadLoopRecords(admin, [e.id]);
    const { stage } = await stageFor(admin, userId, e, e.events ?? [], e.milestone?.stage);
    const offer = offers.length ? offers[offers.length - 1] : null;
    return `${base}\n${loopBlock(stage, evidence, offer, e.events ?? [])}`;
  } catch {
    return base;
  }
}

/** A bounded read for Today; fail closed whenever ownership, milestone, or full correction history is unclear. */
export async function loadDecidedExperimentForToday(admin: SupabaseClient, userId: string, projectId: string): Promise<string> {
  if (!projectId || !workOutcomeTodayEnabledFor(userId)) return "";
  try {
    if ((await checkLiveWorkProject(admin, userId, projectId)).state !== "live") return "";
    const m = await admin.from("milestones").select("id").eq("user_id", userId).eq("project_id", projectId).eq("status", "in_progress").limit(2);
    if (m.error || m.data?.length !== 1 || typeof m.data[0].id !== "string") return "";
    const milestoneId = m.data[0].id;
    const chosen = await admin.from("customer_experiments").select("id, project_id, milestone_id, status, decision, goal, hypothesis, audience, updated_at")
      .eq("user_id", userId).eq("project_id", projectId).eq("milestone_id", milestoneId).eq("status", "decided").order("updated_at", { ascending: false }).limit(1);
    const found = chosen.data?.[0] as Experiment | undefined;
    if (chosen.error || !found?.id) return "";
    const h = await admin.from("experiment_events").select(EVENT_COLS).eq("experiment_id", found.id).eq("user_id", userId).order("created_at", { ascending: true }).limit(201);
    // A truncated read could hide a newer correction. Never fall back to the legacy columns.
    if (h.error || !h.data || h.data.length > 200) return "";
    return decidedExperimentGuidance({ ...found, events: h.data as ExperimentEvent[] }, projectId, milestoneId);
  } catch {
    return "";
  }
}


/** Fixed-text guidance only, scoped to a verified live project and the existing
 * opt-in Work → Today pilot. No customer label or note enters the Today prompt.
 * A recent confirmed booking is not a completed interview or payment.
 */
export async function loadBookedExperimentForToday(admin: SupabaseClient, userId: string, projectId: string): Promise<string> {
  if (!projectId || !workOutcomeTodayEnabledFor(userId)) return "";
  try {
    if ((await checkLiveWorkProject(admin, userId, projectId)).state !== "live") return "";
    const r = await admin.from("customer_experiments").select("id, project_id, status")
      .eq("user_id", userId).eq("project_id", projectId).eq("status", "running")
      .order("updated_at", { ascending: false }).limit(1);
    const e = r.data?.[0];
    if (r.error || !e?.id || e.project_id !== projectId || e.status !== "running") return "";
    const proof = await readCompleteExperimentEvents(admin, userId, [e.id], 200);
    const funnel = proof.complete ? contactFunnelReport(proof.rows) : null;
    if (!funnel?.pendingBooked) return "";
    return "FOUNDER-CONFIRMED CUSTOMER CALL BOOKED IN THIS PROJECT (recent; not independently verified). If no already-chosen urgent task takes priority, propose preparing three interview questions and confirming the agreed time, or recording the outcome if the call already happened. A booking is not a completed interview, a sale, or payment. Do not imply attendance, a date, or any automatic outbound action.";
  } catch { return ""; }
}
