/**
 * app/api/founder-context/task-complete/route.ts
 * POST → records task completion, boosts momentum, updates last_active,
 *        and runs pattern detection (Playbook §3.2) to surface behavioural signals.
 *
 * PATCHES APPLIED (June 2026):
 *  1. checkin_done_date upsert is now AWAITED (was fire-and-forget) so cross-device
 *     done-state is visible before the client navigates away.
 *  2. reflexion_learning_log insert now only fires as a genuine fallback when
 *     no log_row_id is present — see PATCH 1 below for why the unconditional
 *     version was double-counting every completion.
 */
import { todayCheckInActionIdentity } from "@/lib/today/checkInIdentity";
import { NextResponse } from "next/server";
import { countsAsDone } from "@/lib/taskOutcome";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { dailyActivitySignal } from "@/lib/momentum";
import { detectPattern, shouldSurfacePattern, type PatternResult } from "@/lib/patternDetection";
import { recordActivity } from "@/lib/server/activityLog";
import { evaluateAndCacheStageTransition } from "@/lib/server/stageTransition";
import { invalidateCognitionCache } from "@/lib/founderCognition";
import { actionCategoryLabelOrNull, inferActionType } from "@/lib/actionClassification";
import { deduplicateTags } from "@/lib/founderMemory";
import { resolveDayKey } from "@/lib/dayKey";
import { recordActionOutcome, markIgnoredAfter24h } from "@/lib/learning";
import { mapOutcomeToLifecycle, markRecommendationObserved } from "@/lib/recommendationLifecycle";

export async function POST(req: Request) {
  const supabase = await createClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return NextResponse.json({ ok: false }, { status: 401 });

  const { stage = "", projectId = "", taskTitle = "", outcome = "completed", log_row_id = "", recommendation_id = "", dayKey: rawDayKey, operationId, confirmOnly } = await req.json().catch(() => ({}));
  const keyed = operationId !== undefined;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (confirmOnly !== undefined && (confirmOnly !== true || !keyed)) return NextResponse.json({ ok: false }, { status: 400 });
  if (keyed && (
    typeof operationId !== "string" || !uuid.test(operationId) ||
    typeof projectId !== "string" || !uuid.test(projectId) ||
    typeof stage !== "string" || stage.length > 100 ||
    typeof taskTitle !== "string" || !taskTitle.trim() || taskTitle.length > 4000 ||
    !["completed","partial","learned","blocked","skipped","abandoned"].includes(outcome) ||
    typeof rawDayKey !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(rawDayKey) ||
    !Number.isFinite(Date.parse(rawDayKey + "T00:00:00Z")) ||
    (!confirmOnly && resolveDayKey(rawDayKey) !== rawDayKey) ||
    new Date(rawDayKey + "T00:00:00Z").toISOString().slice(0,10) !== rawDayKey
  )) return NextResponse.json({ ok: false, error: "Invalid check-in operation." }, { status: 400 });
  const admin = createAdminClient();
  const actionIdentity = keyed
    ? todayCheckInActionIdentity(taskTitle, stage, log_row_id, recommendation_id)
    : null;
  if (confirmOnly) {
    const { data, error } = await admin.from("today_checkin_receipts").select("score_result")
      .eq("user_id", user.id).eq("operation_id", operationId).eq("project_id", projectId)
      .eq("day_key", rawDayKey).eq("outcome", outcome).eq("action_identity", actionIdentity).maybeSingle();
    if (error) return NextResponse.json({ ok: false }, { status: 503 });
    if (!data?.score_result) return NextResponse.json({ ok: false }, { status: 404 });
    return NextResponse.json({ ok: true, lastCheckinDate: rawDayKey });
  }
  const counts = countsAsDone(outcome);

  // Fetch context + founder_memory + recent task titles in parallel for pattern detection
  const fourteenDaysAgo = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString();
  const [ctxResult, memoryResult, recentTasksResult] = await Promise.allSettled([
    admin
      .from("founder_context")
      .select("momentum_score, tasks_accepted_this_week, tasks_overridden_this_week, current_stage, consecutive_tasks_completed, last_active, tasks_completed_today, last_task_date, tasks_completed_total, override_reasons, topics_mentioned_repeatedly, days_inactive, last_pattern_shown_at, momentum_last_week, streak, last_checkin_date, xp")
      .eq("user_id", user.id)
      .maybeSingle(),
    admin
      .from("founder_memory")
      .select("avoidance_zones")
      .eq("user_id", user.id)
      .maybeSingle(),
    admin
      .from("reflections")
      .select("today_action")
      .eq("user_id", user.id)
      .gte("created_at", fourteenDaysAgo)
      .not("today_action", "is", null)
      .order("created_at", { ascending: false })
      .limit(30),
  ]);

  const ctx = ctxResult.status === "fulfilled" ? ctxResult.value.data : null;
  const memory = memoryResult.status === "fulfilled" ? memoryResult.value.data : null;
  const recentTaskTitles = recentTasksResult.status === "fulfilled"
    ? (recentTasksResult.value.data ?? []).map((r: { today_action: string }) => r.today_action).filter(Boolean)
    : [];

  const previousTaskCount = ctx?.tasks_accepted_this_week ?? 0;
  const isFirstTask = previousTaskCount === 0;

  // Hard tasks (launch/revenue stage) give bigger momentum boost
  const isHardTask = ["launch", "revenue", "growth"].some(s =>
    (stage || ctx?.current_stage || "").toLowerCase().includes(s)
  );

  // EMA needs to know how many days elapsed since momentum was last touched —
  // a task completed after a 5-day gap should compound differently than one
  // completed the day after the last update.
  // The founder's LOCAL day (client-sent, validated within a day of UTC now). Today compares
  // checkin_done_date to the local day, so stamping UTC made evening completions look undone.
  const today = resolveDayKey(rawDayKey);
  const lastActiveForGap = ctx?.last_active ?? today;
  const daysSinceLastUpdate = Math.max(
    1,
    Math.round((new Date(today).getTime() - new Date(lastActiveForGap).getTime()) / 86_400_000),
  );
  const todayCountBeforeThis = ctx?.last_task_date === today ? (ctx?.tasks_completed_today ?? 0) : 0;

  // FIX (root cause of the months-long inconsistency): this route previously
  // computed momentum, streak, and XP independently in JS and wrote them as
  // part of one big upsert below — a THIRD implementation alongside
  // lib/scorecard.ts's canonical functions and the Deno edge function's
  // (now-removed) hand-copy. Now calls ONE atomic Postgres function that
  // does the full row lock, all the math, and all the writes (momentum,
  // streak, XP, and task counters) in a single round trip — see
  // complete_task_atomic in supabase/migrations/20260719000000_atomic_scorecard_rpcs.sql.
  // This is genuinely faster than a naive per-metric RPC split would have
  // been, not just "no worse": one lock instead of three, one round trip
  // instead of four.
  const signal = dailyActivitySignal({
    tasksCompletedToday: todayCountBeforeThis + 1,
    isHardTask,
    reflectionFiled: false,
    wasOverridden: false,
  });

  type CompleteTaskAtomicResult = {
    momentum: number;
    streak: number;
    xp: number;
    xp_earned: number;
    consecutive: number;
  };

  // A blocked or skipped check-in is recorded, but it earns no momentum, XP, streak day or completion.
  type Receipt = CompleteTaskAtomicResult & { tasksCompletedTotal: number; isFirstTask: boolean; executionScore: number };
  let receipt: Receipt | undefined;
  if (keyed) {
    const { data, error } = await admin.rpc("complete_today_checkin_with_handoff", {
      p_user_id: user.id, p_operation_id: operationId, p_project_id: projectId,
      p_day_key: today, p_outcome: outcome,
      p_action_identity: actionIdentity,
      p_signal: signal, p_days_since_last_update: daysSinceLastUpdate, p_stage: stage || null,
      p_task_title: taskTitle,
    }).single<{ replayed: boolean; receipt: Receipt }>();
    if (error || !data) {
      return NextResponse.json({ ok: false, error: "Could not confirm check-in." }, { status: error?.code === "22023" ? 409 : 503 });
    }
    receipt = data.receipt;
    if (data.replayed) return NextResponse.json({
      ...receipt, ok: true, replayed: true, xpEarned: receipt.xp_earned,
      consecutiveTasksCompleted: receipt.consecutive, lastCheckinDate: today, pattern: null,
    });
  }
  const { data: taskResult, error: taskRpcError } = receipt
    ? { data: receipt, error: null }
    : counts
    ? await admin
        .rpc("complete_task_atomic", {
          p_user_id: user.id,
          p_project_id: projectId || null,
          p_signal: signal,
          p_days_since_last_update: daysSinceLastUpdate,
          p_today: today,
          p_stage: stage || null,
        })
        .single<CompleteTaskAtomicResult>()
    : { data: { momentum: ctx?.momentum_score ?? 0, streak: ctx?.streak ?? 0, xp: ctx?.xp ?? 0, xp_earned: 0, consecutive: 0 } as CompleteTaskAtomicResult, error: null };

  if (taskRpcError) throw new Error(`complete_task_atomic failed: ${taskRpcError.message}`);

  const newMomentum = taskResult!.momentum;
  const newStreak = taskResult!.streak;
  const newXP = taskResult!.xp;
  const newConsecutive = taskResult!.consecutive;
  const xpEarned = taskResult!.xp_earned;


  // ── Pattern Detection (Playbook §3.2) ────────────────────────────────────
  // Run after every task completion — surfaces behavioural signals to the
  // next AI response rather than waiting for the evening cron.
  let activePattern: PatternResult | null = null;
  try {
    const pattern = detectPattern({
      avoidance_zones: (memory?.avoidance_zones ?? []) as string[],
      override_reasons: (ctx?.override_reasons ?? []) as string[],
      tasks_overridden_this_week: ctx?.tasks_overridden_this_week ?? 0,
      tasks_accepted_this_week: previousTaskCount + 1,
      momentum_score: newMomentum,
      momentum_last_week: ctx?.momentum_last_week ?? null,
      topics_mentioned_repeatedly: (ctx?.topics_mentioned_repeatedly ?? []) as string[],
      days_inactive: ctx?.days_inactive ?? 0,
      recent_task_titles: recentTaskTitles,
    });

    if (
      pattern.signal &&
      shouldSurfacePattern(ctx?.last_pattern_shown_at, pattern.severity)
    ) {
      activePattern = pattern;
    }
  } catch {
    // Pattern detection is non-fatal — never block task completion
  }

  // Only two things left to write here: tasks_accepted_this_week (a weekly
  // counter separate from the RPC's daily/total counters) and the
  // pattern-detection fields, which depend on newMomentum from the RPC
  // above so couldn't be folded into it. Everything else — momentum, streak,
  // xp, consecutive count, today/total counts, last_active, days_inactive,
  // current_stage — was already written atomically by complete_task_atomic.
  await admin.from("founder_context").upsert({
    user_id: user.id,
    ...(!keyed ? { tasks_accepted_this_week: counts ? previousTaskCount + 1 : previousTaskCount } : {}),
    ...(activePattern?.signal
      ? {
          active_pattern_signal: activePattern.signal,
          active_pattern_message: activePattern.message,
          active_pattern_subject: activePattern.subject,
          last_pattern_shown_at: new Date().toISOString(),
        }
      : {}),
  }, { onConflict: "user_id" });

  // ── Mirror onto projects (read-only consumers: project_summaries view) ────
  // founder_context is the single source of truth — the RPCs above already
  // mirror momentum_score/streak onto projects internally (passed
  // p_project_id), so no separate mirror needed here anymore.

  const computedScore = newMomentum;
  // FIX: this used to upsert with onConflict: "user_id,recorded_at::date" —
  // but recorded_at::date is a SQL expression, not a plain column, and
  // Supabase/PostgREST's onConflict resolution can't match that against the
  // table's expression-based unique index. The upsert has been throwing on
  // every single call since this was written (confirmed: score_history had
  // zero rows total, for every user). Silently swallowed by the fire-and-
  // forget .catch(() => {}), so nothing ever surfaced the failure — this is
  // also why the Progress page's "real" sparkline line has never drawn.
  // Replaced with an explicit check-then-write so it never depends on
  // PostgREST resolving an expression index through onConflict.
  if (counts && typeof computedScore === "number") {
    void (async () => {
      try {
        const dayStart = new Date(); dayStart.setUTCHours(0, 0, 0, 0);
        const dayEnd = new Date(dayStart); dayEnd.setUTCDate(dayEnd.getUTCDate() + 1);
        const { data: existing } = await admin
          .from("score_history")
          .select("id")
          .eq("user_id", user.id)
          .gte("recorded_at", dayStart.toISOString())
          .lt("recorded_at", dayEnd.toISOString())
          .maybeSingle();

        if (existing?.id) {
          await admin
            .from("score_history")
            .update({ score: computedScore, recorded_at: new Date().toISOString() })
            .eq("id", existing.id);
        } else {
          await admin
            .from("score_history")
            .insert({ user_id: user.id, score: computedScore, recorded_at: new Date().toISOString() });
        }
      } catch {
        // Non-fatal — must never block the task completion response
      }
    })();
  }

  if (taskTitle) {
    // FIX: this used to store `String(taskTitle).slice(0, 80)` — a raw
    // truncated fragment of the task sentence — as if it were a behavioral
    // category. That's why Founder Mirror / Insights / the Today
    // Intelligence Panel showed things like 'Comment on 3 r/Entrepreneur or
    // r/SideProject threads today - ask solo founders t' (cut off mid-word)
    // instead of a clean category like "direct outreach (reddit)". This
    // exact bug was already fixed once, in lib/founderMemory.ts's
    // observeTaskEvent() (see its comment for the same root cause) — but
    // this route has its own SEPARATE write to the same avoidance_zones /
    // strengths columns that never got the same fix, so the array kept
    // accumulating garbled fragments from this path even after the other
    // path started writing clean categories. Now both paths agree.
    const zone = actionCategoryLabelOrNull(String(taskTitle));
    const field = outcome === "blocked" || outcome === "skipped" ? "avoidance_zones" : "strengths";
    if (zone) void (async () => {
      const { data: mem } = await admin
        .from("founder_memory")
        .select(field)
        .eq("user_id", user.id)
        .maybeSingle();
      const memoryRow = mem as { avoidance_zones?: string[]; strengths?: string[] } | null;
      const current = ((memoryRow?.[field] as string[] | undefined) ?? []).filter(Boolean);
      // Also runs the existing array through deduplicateTags — this lets
      // old garbled raw-fragment entries already sitting in someone's row
      // get squeezed out over time (dedup keeps the shorter/more-canonical
      // form) rather than needing a separate one-off cleanup migration.
      const next = deduplicateTags([...current, zone]);
      if (next.length === current.length && current.includes(zone)) return;
      if (memoryRow) {
        await admin
          .from("founder_memory")
          .update({ [field]: next })
          .eq("user_id", user.id);
      } else {
        await admin
          .from("founder_memory")
          .insert({ user_id: user.id, [field]: next });
      }
    })().catch(() => {});
  }

  // The activity table only allows a fixed list of events, and "completed a task" must not be written for a blocked one.
  if (counts) recordActivity(user.id, "task_completed", { stage, projectId }).catch(() => {});
  invalidateCognitionCache(user.id);
  // CONSOLIDATION: was checkAndCacheStageTransition() (the looser,
  // now-retired detector) — see lib/server/stageTransition.ts for why
  // there's now exactly one detector instead of two disagreeing ones.
  if (projectId) evaluateAndCacheStageTransition(user.id, projectId).catch(() => {});

  // ── PATCH 1 + PATCH 2: Write completion to reflexion_learning_log (AWAITED) ─
  // FIX (duplicate-write bug, June 2026): this used to insert UNCONDITIONALLY
  // on every completion — "just in case" the stream route hadn't already
  // logged a "shown" row. But app/today/page.tsx ALSO independently called
  // POST /api/ai/reflexion-outcome with the same log_row_id, which UPDATEs
  // that existing row's outcome in place. When log_row_id was present, both
  // paths fired: one UPDATE (correct) and one unconditional INSERT (a
  // genuine duplicate row) — fixed by only inserting as a true fallback.
  //
  // FIX (this pass — the outcome never landing at all): the UPDATE side of
  // that fix was a SEPARATE, unawaited fetch from the browser
  // (app/today/page.tsx → POST /api/ai/reflexion-outcome, wrapped in
  // .catch(() => {}), never checked for success). Any navigation, tab
  // backgrounding, or network hiccup in that window could drop it silently
  // — the "shown" row would just never get marked "completed," even though
  // the founder genuinely completed the task and task-complete's OTHER
  // writes (momentum, streak, action_logs below) all landed fine. That's
  // the confirmed cause of Progress showing real momentum/streak movement
  // alongside 0 completed tasks for a day work actually happened.
  //
  // Fix: do the outcome update HERE instead, inside the one call the client
  // already awaits before doing anything else (`await fetch(...
  // task-complete)` in app/today/page.tsx) — via the exact same
  // recordActionOutcome() function reflexion-outcome/route.ts calls (not a
  // second copy of the update logic), so the "re-derive and cache learned
  // patterns" side effect stays intact too. The client no longer needs to
  // fire reflexion-outcome itself for Today's completion flow (removed from
  // app/today/page.tsx) — this is now the one, awaited, verified path.
  //
  // Keep the durable check-in's raw outcome and the legacy operational logs in
  // their existing formats, but never let the two logs disagree about whether
  // the work was completed. The mapped value is not a business impact result.
  const lifecycle = mapOutcomeToLifecycle(outcome);

  async function insertFallbackLog(userId: string) {
    // FIX: supabase-js does NOT throw on a failed insert — it resolves with
    // `{ error }`. The previous try/catch therefore never fired, so if the
    // row was rejected (e.g. a column that exists in code but not in the live
    // table) the completion vanished silently and Progress stayed at 0.
    // The result is now checked, and a minimal-column retry guarantees the
    // completion is recorded even when optional lifecycle columns are absent.
    const base = {
      user_id: userId,
      project_id: projectId || null,
      stage: stage || ctx?.current_stage || null,
      action_shown: taskTitle || null,
      action_type: inferActionType(taskTitle || ""),
      outcome: lifecycle.outcome,
      outcome_recorded_at: new Date().toISOString(),
      session_id: `task_complete:${userId}:${Date.now()}`,
    };
    try {
      const { error } = await admin.from("reflexion_learning_log").insert({
        ...base,
        evidence_produced: outcome === "completed" ? taskTitle || null : null,
        outcome_quality: lifecycle.quality,
        ...(lifecycle.event === "blocked" ? { blocked_at: base.outcome_recorded_at } : {}),
        lifecycle_events: [{
          type: lifecycle.event,
          at: base.outcome_recorded_at,
          note: lifecycle.event === "blocked" ? null : taskTitle || null,
          metadata: { taskTitle, reportedOutcome: outcome },
        }],
      });
      if (!error) return;
      console.error("[task-complete] fallback log insert failed, retrying minimal:", error.message);
      const retry = await admin.from("reflexion_learning_log").insert(base);
      if (retry.error) console.error("[task-complete] minimal fallback insert failed:", retry.error.message);
    } catch (err) {
      console.error("[task-complete] fallback log insert threw:", err);
    }
  }

  // Older tabs and retries can carry the ID of a different action. A check-in
  // still records operational progress, but only updates an existing learning
  // row if the exact shown action belongs to this owner and project.
  let linkedRowId: string | null = null;
  if (keyed && typeof log_row_id === "string" && uuid.test(log_row_id) && recommendation_id === log_row_id &&
      typeof projectId === "string" && uuid.test(projectId) &&
      typeof taskTitle === "string" && taskTitle.trim()) {
    try {
      const { data: cached, error: cacheError } = await admin.from("user_behavior_state")
        .select("value").eq("user_id", user.id).eq("key", "today_action_cache").maybeSingle();
      const active = cached?.value as {
        projectId?: string; date?: string;
        data?: { action?: string; log_row_id?: string; intelligence?: { recommendation_id?: string } };
      } | null;
      if (!cacheError && active?.projectId === projectId && active.date === today &&
          active.data?.action === taskTitle && active.data.log_row_id === log_row_id &&
          active.data.intelligence?.recommendation_id === log_row_id) {
        const { data: shown, error } = await admin
          .from("reflexion_learning_log")
          .select("id")
          .eq("id", log_row_id)
          .eq("user_id", user.id)
          .eq("project_id", projectId)
          .eq("action_shown", taskTitle)
          .not("recommendation_shown_at", "is", null)
          .is("evidence_match_score", null)
          .maybeSingle();
        if (!error && shown?.id === log_row_id) linkedRowId = log_row_id;
      }
    } catch {
      // A missing or unconfirmed row must not borrow another action's history.
    }
  }
  if (linkedRowId) {
    if (lifecycle.event === "blocked") {
      await markRecommendationObserved(admin, {
        userId: user.id, recommendationId: linkedRowId, taskTitle, outcome,
      });
    }
    const updated = await recordActionOutcome({
      logRowId: linkedRowId,
      userId: user.id,
      onlyUnscored: true,
      outcome: lifecycle.outcome,
    }).catch(() => false);
    if (!updated) await insertFallbackLog(user.id);
  } else {
    await insertFallbackLog(user.id);
  }

  // Lazy cleanup that used to only run when reflexion-outcome was hit from
  // the client (it no longer is, for Today's flow) — moved here so stale
  // pending rows still age out without needing a cron.
  markIgnoredAfter24h(user.id).catch(() => {});

  // Also write to action_logs — the source crons (sunday-email, meta-critic, weekly-report) read.
  // supabase-js resolves with { error } instead of throwing, so the old
  // try/catch never saw a failed insert. Check it, retry with the minimal
  // columns, and log, because Progress counts from this table too.
  try {
    const row = {
      user_id:   user.id,
      project_id: projectId || null,
      stage:     stage || ctx?.current_stage || null,
      action_shown: taskTitle || null,
      outcome:   lifecycle.outcome,
      created_at: new Date().toISOString(),
    };
    const { error: alErr } = await admin.from("action_logs").insert(row);
    if (alErr) {
      console.error("[task-complete] action_logs insert failed, retrying minimal:", alErr.message);
      const retry = await admin.from("action_logs").insert({ user_id: row.user_id, outcome: row.outcome, created_at: row.created_at });
      if (retry.error) console.error("[task-complete] minimal action_logs insert failed:", retry.error.message);
    }
  } catch (err) {
    console.error("[task-complete] action_logs insert threw:", err);
  }

  // Preserve the recommendation identity across the Today -> Reflect handoff.
  // This is deliberately non-blocking: task completion must remain resilient
  // when the behavior-state cache is unavailable.
  if (keyed && linkedRowId && recommendation_id === linkedRowId) {
    admin.from("user_behavior_state").upsert({
      user_id: user.id,
      key: "today_recommendation_id",
      value: linkedRowId,
      updated_at: new Date().toISOString(),
    }, { onConflict: "user_id,key" }).then(() => {}, () => {});
  }

  // Do not resolve a recommendation at check-in. A check-in confirms an
  // attempted action, not the evidence it produced. Founder Intelligence
  // resolution happens exactly once in reflect-action after the founder has
  // recorded what happened and what they learned.

  // ── PATCH 2: Write checkin_done_date to user_behavior_state (AWAITED) ────
  // This was previously fire-and-forget. Awaiting it guarantees that by the time
  // the client receives this 200 response and navigates to /reflect, any other
  // device querying fetchBehaviorState will already see the done state in Supabase.
  // Cross-device check-in sync depends entirely on this write completing first.
  if (!keyed) try {
    await admin.from("user_behavior_state")
      .upsert([{
        user_id: user.id,
        key: "checkin_done_date",
        value: today,
        updated_at: new Date().toISOString(),
      }], { onConflict: "user_id,key" });
  } catch {
    // Non-fatal — state will re-sync on next fetchBehaviorState call
  }

  return NextResponse.json({
    ok: true,
    momentum: newMomentum,
    isFirstTask: receipt?.isFirstTask ?? isFirstTask,
    ...(receipt ? { replayed: false, executionScore: receipt.executionScore } : {}),
    consecutiveTasksCompleted: newConsecutive,
    tasksCompletedTotal: receipt?.tasksCompletedTotal ?? ((ctx?.tasks_completed_total ?? 0) + (counts ? 1 : 0)),
    xpEarned,
    xp: newXP,
    streak: newStreak,
    lastCheckinDate: today,
    // Surface detected pattern to the client so the today page can show it
    pattern: activePattern ? {
      signal: activePattern.signal,
      message: activePattern.message,
      severity: activePattern.severity,
    } : null,
  });
      }
