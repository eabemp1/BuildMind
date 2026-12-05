/**
 * lib/server/breakPredictions.ts — persistence for the Break My Startup
 * prediction track record. Scoring lives in lib/breakCalibration.ts (pure).
 * Everything here is best-effort: a failure never blocks an analysis.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  summarizeTrackRecord, type PredictedTest, type TestStatus, type TrackRecord,
} from "@/lib/breakCalibration";

const HISTORY_ROWS = 60;
const STATUSES: TestStatus[] = ["supported", "refuted", "inconclusive", "open"];

export function isTestStatus(v: unknown): v is TestStatus {
  return typeof v === "string" && (STATUSES as string[]).includes(v);
}

async function loadAllTests(supabase: SupabaseClient, userId: string): Promise<PredictedTest[]> {
  const { data, error } = await supabase
    .from("break_predictions")
    .select("tests")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(HISTORY_ROWS);
  if (error || !data) return [];
  return data.flatMap((r) => (Array.isArray(r.tests) ? (r.tests as PredictedTest[]) : []));
}

/** The founder's track record across their saved analyses. Null if it cannot be read. */
export async function loadTrackRecord(supabase: SupabaseClient, userId: string): Promise<TrackRecord | null> {
  try {
    return summarizeTrackRecord(await loadAllTests(supabase, userId));
  } catch {
    return null;
  }
}

/** Saves this analysis's predictions. Returns the row id, or null if nothing was saved. */
export async function savePrediction(
  supabase: SupabaseClient,
  args: { userId: string; projectId?: string | null; tests: PredictedTest[] },
): Promise<string | null> {
  if (args.tests.length === 0) return null;
  try {
    const { data, error } = await supabase
      .from("break_predictions")
      .insert({ user_id: args.userId, project_id: args.projectId || null, tests: args.tests })
      .select("id")
      .single();
    if (error || !data) return null;
    return String(data.id);
  } catch {
    return null;
  }
}

type ChosenTest = PredictedTest & { chosenSeq?: number };
const seqOf = (t: ChosenTest) => (typeof t.chosenSeq === "number" && Number.isFinite(t.chosenSeq) ? t.chosenSeq : 0);

/**
 * The one guarded writer for an analysis's `tests`. Choosing, releasing AND recording an outcome all go through it, so
 * none of them can overwrite another's newer change. Each write is a compare-and-swap on `choose_rev` (migration
 * 20261204000200): it applies only if the row is still at the version that was read, and bumps the version. A write
 * that loses re-reads and decides again against the fresh row, so it can neither undo a newer selection nor bring back
 * a test that was resolved in the meantime. Without the column it compares `tests` itself and says guard: "jsonb".
 */
type Read = { tests: ChosenTest[]; projectId: string | null; rev: number };
type Decision<T> = { write: ChosenTest[] } | { stop: T };
function guardedTests(supabase: SupabaseClient, ids: { userId: string; predictionId: string }) {
  let revOk = true;
  const read = async (): Promise<Read | null> => {
    const q = (cols: string) => supabase.from("break_predictions").select(cols).eq("id", ids.predictionId).eq("user_id", ids.userId).single();
    let r = await q("tests, project_id, choose_rev");
    if (r.error && /choose_rev/i.test(r.error.message ?? "")) { revOk = false; r = await q("tests, project_id"); }
    const d = r.data as { tests?: unknown; project_id?: string | null; choose_rev?: number | null } | null;
    return r.error || !d || !Array.isArray(d.tests) ? null : { tests: d.tests as ChosenTest[], projectId: d.project_id ?? null, rev: Number(d.choose_rev ?? 0) };
  };
  /** Runs `decide` against a fresh read, up to 8 times, until its write applies. */
  async function write<T>(decide: (before: Read) => Decision<T>): Promise<{ applied: true } | { stopped: T } | { failed: true; missing: boolean }> {
    for (let attempt = 0; attempt < 8; attempt++) {
      const before = await read();
      if (!before) return { failed: true, missing: true };
      const d = decide(before);
      if ("stop" in d) return { stopped: d.stop };
      const base = supabase.from("break_predictions").update(revOk ? { tests: d.write, choose_rev: before.rev + 1 } : { tests: d.write }).eq("id", ids.predictionId).eq("user_id", ids.userId);
      const { data: hit, error } = await (revOk ? base.eq("choose_rev", before.rev) : base.eq("tests", JSON.stringify(before.tests))).select("id");
      if (error) return { failed: true, missing: false };
      if (Array.isArray(hit) && hit.length > 0) return { applied: true };
    }
    return { failed: true, missing: false };
  }
  return { read, write, guard: () => (revOk ? "rev" : "jsonb") as "rev" | "jsonb" };
}

/** Records what happened to a test. Guarded like choosing, so it cannot overwrite a newer selection or re-open a resolved test by accident. */
export async function resolveTest(
  supabase: SupabaseClient,
  args: { userId: string; predictionId: string; testId: string; status: TestStatus; note?: string },
): Promise<TrackRecord | null> {
  try {
    const g = guardedTests(supabase, args);
    const r = await g.write<"not_found">((before) => {
      if (!before.tests.some((t) => t.id === args.testId)) return { stop: "not_found" };
      return {
        write: before.tests.map((t) => t.id !== args.testId ? t : {
          ...t,
          status: args.status,
          note: args.note?.slice(0, 300) || undefined,
          resolvedAt: args.status === "open" ? undefined : new Date().toISOString(),
          // Resolving a test releases it. Other tests' selections are copied from the FRESH row, never from an old read.
          chosenAt: args.status === "open" ? t.chosenAt : undefined,
        }),
      };
    });
    if (!("applied" in r)) return null;
    return summarizeTrackRecord(await loadAllTests(supabase, args.userId));
  } catch {
    return null;
  }
}

export type ChooseResult =
  | { ok: true; actionId: string; chosenAt: string | null; guard: "rev" | "jsonb" }
  | { ok: false; reason: "not_found" | "superseded" | "failed" | "unassigned" | "wrong_project" };

/** The stable id of a chosen test: the same analysis and test always give the same id. */
export const pinActionId = (predictionId: string, testId: string) => `${predictionId}:${testId}`;

/**
 * Marks one open test as the founder's chosen action (or releases it). Only one test is chosen at a time in an analysis.
 *
 * `seq` is the founder's click order (the browser sends an increasing number). A request older than a choice already
 * stored is refused as "superseded", so a slow earlier click that arrives last cannot undo a newer one. The same
 * request sent twice changes nothing the second time. Success means the stored row was read back and shows the choice.
 * The write goes through guardedTests (compare-and-swap on choose_rev), shared with resolveTest.
 */
export async function chooseTest(
  supabase: SupabaseClient,
  args: { userId: string; predictionId: string; testId: string; choose?: boolean; seq?: number; projectId?: string },
): Promise<ChooseResult> {
  try {
    const on = args.choose !== false;
    const seq = typeof args.seq === "number" && Number.isFinite(args.seq) ? args.seq : Date.now();
    const g = guardedTests(supabase, args);
    type Stop = { ok: true } | { ok: false; reason: "not_found" | "superseded" | "unassigned" | "wrong_project" };
    const r = await g.write<Stop>((before) => {
      // A test steers Today only for the project its analysis belongs to. Releasing a choice is always allowed.
      if (on && !before.projectId) return { stop: { ok: false, reason: "unassigned" } };
      if (on && args.projectId && before.projectId !== args.projectId) return { stop: { ok: false, reason: "wrong_project" } };
      const target = before.tests.find((t) => t.id === args.testId);
      // A resolved test cannot be chosen: if an outcome was recorded first, this is refused rather than bringing it back.
      if (!target || target.status !== "open") return { stop: { ok: false, reason: "not_found" } };
      if (Math.max(0, ...before.tests.map(seqOf)) > seq) return { stop: { ok: false, reason: "superseded" } };
      // The same request again: nothing to change.
      if (on && target.chosenAt && seqOf(target) === seq) return { stop: { ok: true } };
      const chosenAt = on ? new Date().toISOString() : undefined;
      return { write: before.tests.map((t) => (t.id === args.testId ? { ...t, chosenAt, chosenSeq: seq } : { ...t, chosenAt: undefined, chosenSeq: Math.max(seqOf(t), seq) })) };
    });
    if ("failed" in r) return { ok: false, reason: r.missing ? "not_found" : "failed" };
    if ("stopped" in r && !r.stopped.ok) return { ok: false, reason: r.stopped.reason };

    // Read it back. Success is only reported when the stored row says so.
    const afterRead = await g.read();
    if (!afterRead) return { ok: false, reason: "failed" };
    const after = afterRead.tests;
    if (Math.max(0, ...after.map(seqOf)) > seq) return { ok: false, reason: "superseded" };
    const stored = after.find((t) => t.id === args.testId);
    // A test resolved between the write and this read is not chosen any more: say so rather than reporting a choice that is gone.
    if (stored && stored.status !== "open" && on) return { ok: false, reason: "not_found" };
    const holds = on ? Boolean(stored?.chosenAt) && after.filter((t) => t.chosenAt).length === 1 : !after.some((t) => t.chosenAt);
    if (!holds) return { ok: false, reason: "failed" };

    // Today keeps the day's action in a cache. Clear it so the choice shows at once. If this fails, Today still checks
    // the stored choice first (see /api/today/pinned), so a stale cache cannot hide it.
    await supabase.from("user_behavior_state").delete().eq("user_id", args.userId).eq("key", "today_action_cache");
    return { ok: true, actionId: pinActionId(args.predictionId, args.testId), chosenAt: stored?.chosenAt ?? null, guard: g.guard() };
  } catch {
    return { ok: false, reason: "failed" };
  }
}
