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

/** Records what happened for one test. Returns the refreshed track record, or null on failure. */
export async function resolveTest(
  supabase: SupabaseClient,
  args: { userId: string; predictionId: string; testId: string; status: TestStatus; note?: string },
): Promise<TrackRecord | null> {
  try {
    const { data, error } = await supabase
      .from("break_predictions")
      .select("tests")
      .eq("id", args.predictionId)
      .eq("user_id", args.userId)
      .single();
    if (error || !data || !Array.isArray(data.tests)) return null;
    const tests = data.tests as PredictedTest[];
    let found = false;
    const next = tests.map((t) => {
      if (t.id !== args.testId) return t;
      found = true;
      return {
        ...t,
        status: args.status,
        note: args.note?.slice(0, 300) || undefined,
        resolvedAt: args.status === "open" ? undefined : new Date().toISOString(),
        chosenAt: args.status === "open" ? t.chosenAt : undefined,
      };
    });
    if (!found) return null;
    const { error: upErr } = await supabase
      .from("break_predictions")
      .update({ tests: next })
      .eq("id", args.predictionId)
      .eq("user_id", args.userId);
    if (upErr) return null;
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

type ChosenTest = PredictedTest & { chosenSeq?: number };
const seqOf = (t: ChosenTest) => (typeof t.chosenSeq === "number" && Number.isFinite(t.chosenSeq) ? t.chosenSeq : 0);

/**
 * Marks one open test as the founder's chosen action (or releases it). Only one test is chosen at a time in an analysis.
 *
 * `seq` is the founder's click order (the browser sends an increasing number). A request older than a choice already
 * stored is refused as "superseded", so a slow earlier click that arrives last cannot undo a newer one. The same
 * request sent twice changes nothing the second time. Success means the stored row was read back and shows the choice.
 * The write is a compare-and-swap on the stored `tests` (see below), so two requests in the same instant cannot overwrite
 * each other. Not yet exercised against a real PostgREST jsonb filter: check in staging.
 */
export async function chooseTest(
  supabase: SupabaseClient,
  args: { userId: string; predictionId: string; testId: string; choose?: boolean; seq?: number; projectId?: string },
): Promise<ChooseResult> {
  try {
    const on = args.choose !== false;
    const seq = typeof args.seq === "number" && Number.isFinite(args.seq) ? args.seq : Date.now();
    // choose_rev (migration 20261204000200) is a version number, so the compare-and-swap does not depend on how `tests`
    // is typed. Without the column the write falls back to comparing `tests` itself, and the result says guard: "jsonb".
    let revOk = true;
    type Read = { tests: ChosenTest[]; projectId: string | null; rev: number };
    const read = async (): Promise<Read | null> => {
      const q = (cols: string) => supabase.from("break_predictions").select(cols).eq("id", args.predictionId).eq("user_id", args.userId).single();
      let r = await q("tests, project_id, choose_rev");
      if (r.error && /choose_rev/i.test(r.error.message ?? "")) { revOk = false; r = await q("tests, project_id"); }
      const d = r.data as { tests?: unknown; project_id?: string | null; choose_rev?: number | null } | null;
      return r.error || !d || !Array.isArray(d.tests) ? null : { tests: d.tests as ChosenTest[], projectId: d.project_id ?? null, rev: Number(d.choose_rev ?? 0) };
    };
    // Compare-and-swap: the write only applies if `tests` is still exactly what was read, so two clicks landing together
    // cannot overwrite each other. The loser re-reads, sees the newer choice, and is told "superseded".
    let before: Read | null = null;
    let target: ChosenTest | undefined;
    let applied = false;
    for (let attempt = 0; attempt < 4 && !applied; attempt++) {
      before = await read();
      if (!before) return { ok: false, reason: "not_found" };
      // A test steers Today only for the project its analysis belongs to. Releasing a choice is always allowed.
      if (on && !before.projectId) return { ok: false, reason: "unassigned" };
      if (on && args.projectId && before.projectId !== args.projectId) return { ok: false, reason: "wrong_project" };
      target = before.tests.find((t) => t.id === args.testId);
      if (!target || target.status !== "open") return { ok: false, reason: "not_found" };
      if (Math.max(0, ...before.tests.map(seqOf)) > seq) return { ok: false, reason: "superseded" };
      // The same request again: nothing to change.
      if (on && target.chosenAt && seqOf(target) === seq) return { ok: true, actionId: pinActionId(args.predictionId, args.testId), chosenAt: target.chosenAt, guard: revOk ? "rev" : "jsonb" };

      const chosenAt = on ? new Date().toISOString() : undefined;
      const next = before.tests.map((t) => (t.id === args.testId
        ? { ...t, chosenAt, chosenSeq: seq }
        : { ...t, chosenAt: undefined, chosenSeq: Math.max(seqOf(t), seq) }));
      const base = supabase.from("break_predictions").update(revOk ? { tests: next, choose_rev: before.rev + 1 } : { tests: next }).eq("id", args.predictionId).eq("user_id", args.userId);
      const { data: hit, error: upErr } = await (revOk ? base.eq("choose_rev", before.rev) : base.eq("tests", JSON.stringify(before.tests))).select("id");
      if (upErr) return { ok: false, reason: "failed" };
      applied = Array.isArray(hit) && hit.length > 0;
    }
    if (!applied) return { ok: false, reason: "failed" };

    // Read it back. Success is only reported when the stored row says so.
    const afterRead = await read();
    if (!afterRead) return { ok: false, reason: "failed" };
    const after = afterRead.tests;
    if (Math.max(0, ...after.map(seqOf)) > seq) return { ok: false, reason: "superseded" };
    const stored = after.find((t) => t.id === args.testId);
    const holds = on ? Boolean(stored?.chosenAt) && after.filter((t) => t.chosenAt).length === 1 : !after.some((t) => t.chosenAt);
    if (!holds) return { ok: false, reason: "failed" };

    // Today keeps the day's action in a cache. Clear it so the choice shows at once. If this fails, Today still checks
    // the stored choice first (see /api/today/pinned), so a stale cache cannot hide it.
    await supabase.from("user_behavior_state").delete().eq("user_id", args.userId).eq("key", "today_action_cache");
    return { ok: true, actionId: pinActionId(args.predictionId, args.testId), chosenAt: stored?.chosenAt ?? null, guard: revOk ? "rev" : "jsonb" };
  } catch {
    return { ok: false, reason: "failed" };
  }
}
