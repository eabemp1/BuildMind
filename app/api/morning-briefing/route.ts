/**
 * app/api/morning-briefing/route.ts
 *
 * GET → returns today's morning briefing (generates if not yet created)
 * POST → manually trigger generation (used by the scheduled Edge Function)
 *
 * Plan gating — Playbook §6.1:
 *   Free    → Morning Briefing 3 days/week (Mon, Wed, Fri)
 *   Builder → Daily Morning Briefing, Reflexion-powered, delivered before you wake
 *
 * Both tiers receive the briefing. Free tier is rate-limited by day-of-week.
 * Do NOT gate this route at "builder" — that blocks free users from their 3-day briefing.
 */
import { gateAIUsage } from "@/app/api/ai/_usageGate";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { generateMorningBriefing } from "@/lib/reflexion";
import { planFromUserMetadata } from "@/lib/plan";
import { getEffectivePlan, getFreshPlanForUser } from "@/lib/server/plan";
import { hasAdminEnv } from "@/app/api/ai/_utils";
import { buildTodayActionCacheFromBriefing, upsertTodayActionCache, commitBriefingActionCache } from "@/lib/todayActionCache";
import { acceptDayKey } from "@/lib/actionId";
import { checkExecutionDebtSuppression } from "@/lib/executionDebtGate";
import { recordActionShown } from "@/lib/learning";
import { loadTestMode } from "@/lib/testMode";
import { guardBriefing } from "@/lib/briefingTestGuard";
import { pickBriefingForProject, todayActionForProject } from "@/lib/briefingScope";
import { resolveActionId, resolveTodayAction } from "@/lib/server/actionPin";
import { loadWorkOutcomePrompt, workOutcomeTodayEnabledFor } from "@/lib/work/outcomeServer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 20;

/** Mon=1, Wed=3, Fri=5 — free tier briefing days (playbook §6.1: 3 days/week) */
const FREE_BRIEFING_DAYS = new Set([1, 3, 5]);

function isBriefingDayForPlan(plan: string): boolean {
  if (plan === "builder") return true;
  const dow = new Date().getDay(); // 0=Sun … 6=Sat
  return FREE_BRIEFING_DAYS.has(dow);
}

function isCronRequest(req: Request): boolean {
  const authorization = req.headers.get("authorization");
  const bearer = authorization?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  const secret = req.headers.get("x-cron-secret") ?? bearer;
  return Boolean(process.env.CRON_SECRET && secret === process.env.CRON_SECRET);
}

async function getPlanForUserId(admin: ReturnType<typeof createAdminClient>, userId: string): Promise<string> {
  const { data, error } = await admin.auth.admin.getUserById(userId);
  if (!error && data.user) return planFromUserMetadata(data.user);

  const { data: profile } = await admin
    .from("profiles")
    .select("plan")
    .eq("id", userId)
    .maybeSingle();
  return (profile?.plan as string) ?? "free";
}

export async function GET(req: Request) {
  const start = Date.now();

  // ── Cron path: generate briefings for ALL users ─────────────────────────────
  // Vercel Cron sends GET with Authorization: Bearer <CRON_SECRET>.
  // Previously this just returned a 200 acknowledgement without doing anything.
  // Now it actually generates and stores a briefing for every user who qualifies.
  if (isCronRequest(req)) {
    const admin = createAdminClient();
    const today = new Date().toISOString().split("T")[0];
    const activeSince = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString();

    // Early exit if no actionable records exist.
    const { count: activeCount, error: countErr } = await admin
      .from("founder_context")
      .select("user_id", { count: "exact", head: true })
      .gte("last_active", activeSince);

    if (countErr) {
      return NextResponse.json({ ok: false, error: countErr.message, step: "count_actionable" }, { status: 500 });
    }
    if (!activeCount) {
      return NextResponse.json({ skipped: true, reason: "no records", processed: 0, durationMs: Date.now() - start });
    }

    // Fetch all founder contexts (one per user)
    const { data: contexts, error: ctxErr } = await admin
      .from("founder_context")
      .select("user_id, startup_summary, current_stage, momentum_score, avoidance_zones, topics_mentioned_repeatedly, cognitive_load, timezone_offset, last_active, override_reasons, tasks_overridden_this_week, days_inactive")
      .gte("last_active", activeSince);

    if (ctxErr || !contexts?.length) {
      return NextResponse.json({ skipped: true, reason: "no records", processed: 0, durationMs: Date.now() - start });
    }

    const userIds = contexts.map((ctx: { user_id: string }) => ctx.user_id);
    const usersWithProjects = new Set<string>();
    for (let i = 0; i < userIds.length; i += 100) {
      const batch = userIds.slice(i, i + 100);
      const { data: projects } = await admin
        .from("projects")
        .select("user_id")
        .in("user_id", batch);
      (projects ?? []).forEach((row: { user_id: string }) => usersWithProjects.add(row.user_id));
    }

    if (usersWithProjects.size === 0) {
      return NextResponse.json({ skipped: true, reason: "no records", processed: 0, durationMs: Date.now() - start });
    }

    let generated = 0;
    let skipped = 0;
    const errors: string[] = [];

    for (const ctx of contexts) {
      try {
        if (!usersWithProjects.has(ctx.user_id)) { skipped++; continue; }

        // ── Timezone-aware delivery window ──────────────────────────────────
        // founder_context.timezone_offset is populated by /api/user/geo.
        // We only generate a briefing when it's between 05:00-09:00 in the
        // founder's local time. Founders with no timezone data get UTC (offset 0).
        const tzOffset: number = (ctx as Record<string, unknown>).timezone_offset as number ?? 0;
        const localHour = (new Date().getUTCHours() + tzOffset + 24) % 24;
        const inDeliveryWindow = localHour >= 5 && localHour < 9;
        if (!inDeliveryWindow) { skipped++; continue; }

        // Skip if briefing already generated today
        const { data: existing } = await admin
          .from("morning_briefings")
          .select("id")
          .eq("user_id", ctx.user_id)
          .gte("created_at", `${today}T00:00:00Z`)
          .limit(1)
          .maybeSingle();

        if (existing) { skipped++; continue; }

        // Check user's plan for free-tier day-of-week gate. Billing writes to
        // auth user_metadata, so cron must read that same source.
        const plan = await getPlanForUserId(admin, ctx.user_id);
        if (!isBriefingDayForPlan(plan)) { skipped++; continue; }

        // The project this briefing is written for (most recently updated). It is recorded on the briefing.
        const { data: activeProject } = await admin
          .from("projects")
          .select("id, name, title, description, target_users, problem, validation_weaknesses, startup_stage, startup_summary")
          .eq("user_id", ctx.user_id)
          .order("updated_at", { ascending: false })
          .limit(1)
          .maybeSingle();

        // Fetch last 5 reflections for richer pattern context
        const { data: recentReflections } = await admin
          .from("reflections")
          .select("outcome, note, confidence, today_action, what_tried, what_happened, what_learned, blocker, created_at")
          .eq("user_id", ctx.user_id)
          // Only this project's history: another project's results must not be read as this one's.
          .eq("project_id", activeProject?.id ?? "00000000-0000-0000-0000-000000000000")
          .order("created_at", { ascending: false })
          .limit(5);

        const lastReflection = recentReflections?.[0] ?? null;

        // Build pattern summary from last 5 reflections
        const reflectionLines = (recentReflections ?? []).map((r, i) => {
          const tried    = r.what_tried    ?? r.today_action ?? "unknown";
          const happened = r.what_happened ?? "";
          const learned  = r.what_learned  ?? "";
          const blocked  = r.blocker       ?? "";
          const daysAgo  = Math.floor((Date.now() - new Date(r.created_at).getTime()) / 86400000);
          return [
            `${i + 1}. [${daysAgo}d ago] Tried: "${tried}" → ${r.outcome}`,
            happened ? `   Result: ${happened}` : "",
            learned  ? `   Learned: ${learned}` : "",
            blocked  ? `   Blocker: ${blocked}` : "",
          ].filter(Boolean).join("\n");
        });

        // FIX: Inject the current cached task so the briefing AI knows not to repeat it.
        // Replaced tasks never produce a reflection — without this the briefing
        // regenerates the same task every night (the stale-task loop bug).
        try {
          const { data: cacheRow } = await admin
            .from("user_behavior_state")
            .select("value")
            .eq("user_id", ctx.user_id)
            .eq("key", "today_action_cache")
            .maybeSingle();
          const cachedTask = cacheRow?.value as { projectId?: string; data?: { action?: string }; shown_count?: number } | null;
          const cachedAction = activeProject ? todayActionForProject(cachedTask, activeProject.id) : null;
          if (cachedAction) {
            const shownCount = cachedTask?.shown_count ?? 1;
            reflectionLines.push(
              `[TASK SHOWN ${shownCount}x WITHOUT COMPLETION — do not regenerate this or similar tasks]: "${cachedAction}"`
            );
          }
        } catch { /* non-fatal */ }

        const reflectionHistory = reflectionLines.join("\n\n");

        // A test run's history is made up: no avoidance or repeated-topic reading from it.
        const testRun = await loadTestMode(admin, ctx.user_id);
        const pilotProject = !testRun && workOutcomeTodayEnabledFor(ctx.user_id) ? activeProject : null;
        const localDay = new Date(Date.now() + tzOffset * 60 * 60 * 1000).toISOString().slice(0, 10);
        const briefingDay = pilotProject ? localDay : today;
        const scope = pilotProject ? { projectId: pilotProject.id, dayKey: localDay } : null;
        const fixed = scope ? await resolveTodayAction(admin, ctx.user_id, scope) : null;
        const reflexionCtx = {
          // Prefer project-level startup_summary (kept up-to-date when project fields change).
          // founder_context.startup_summary is never written by the app and will always be NULL.
          startupSummary: activeProject?.startup_summary ?? ctx.startup_summary ?? "",
          // The project's own stage: founder_context.current_stage is account-wide.
          stage: activeProject?.startup_stage ?? ctx.current_stage ?? "Idea",
          momentumScore: ctx.momentum_score ?? 50,
          avoidanceSignals: testRun ? [] : ctx.avoidance_zones ?? [],
          topicsRepeated: testRun ? [] : ctx.topics_mentioned_repeatedly ?? [],
          cognitiveLoad: ctx.cognitive_load ?? "fresh",
          yesterdayTask: lastReflection?.today_action ?? undefined,
          completedYesterday: lastReflection?.outcome === "completed",
          reflectionHistory: testRun ? undefined : reflectionHistory || undefined,
          // Gap detection fields
          userId: ctx.user_id,
          projectWeaknesses: activeProject?.validation_weaknesses ?? [],
          projectStage: activeProject?.startup_stage ?? ctx.current_stage ?? "Idea",
          projectId: activeProject?.id,
          ...(scope ? {
            fixedAction: fixed?.task,
            workOutcomeBlock: await loadWorkOutcomePrompt(admin, ctx.user_id, scope.projectId),
          } : {}),
        };

        const briefing = guardBriefing(await generateMorningBriefing(reflexionCtx), testRun);
        if (scope) {
          const current = await resolveTodayAction(admin, ctx.user_id, scope);
          if ((current?.actionId ?? null) !== (fixed?.actionId ?? null)) { skipped++; continue; }
        }
        // Persist after the guarded cache commit for the pilot; other callers retain their existing timing.
        const saveBriefing = async () => {
          // Explicit columns: `gaps` is not a column, so spreading the whole briefing could not insert.
          await admin.from("morning_briefings").insert({
            user_id: ctx.user_id,
            win: briefing.win,
            risk: briefing.risk,
            action: briefing.action,
            raw_context: { gaps: briefing.gaps ?? [], stage: reflexionCtx.stage, projectId: activeProject?.id ?? null, dayKey: briefingDay, actionKey: activeProject ? await resolveActionId(admin, ctx.user_id, { projectId: activeProject.id, dayKey: briefingDay, task: briefing.action }) : null },
            delivered_at: new Date().toISOString(),
          });
          if (briefing.action) {
            recordActionShown({
              userId: ctx.user_id,
              projectId: activeProject?.id ?? undefined,
              sessionId: `morning_briefing:${ctx.user_id}:${briefingDay}`,
              stage: activeProject?.startup_stage ?? ctx.current_stage ?? "Idea",
              actionShown: briefing.action,
              criticPersona: "morning_briefing",
            }).catch(() => {});
          }
        };
        if (!scope) await saveBriefing();

        // FIX: the nightly job used to cache a task regardless of execution
        // debt, so a founder who should hit the live "you're avoiding X"
        // intervention (see route.ts:576-588 / stream/route.ts:291-303)
        // instead silently got a normal-looking task from the overnight
        // cache and never saw the intervention at all. Run the same check
        // here and skip caching if it would suppress — the founder then
        // falls through to the live route on page load, which surfaces the
        // intervention as intended.
        let debtSuppressedOvernight = false;
        try {
          const { data: memoryRow } = await admin
            .from("founder_memory")
            .select("avoidance_zones, personality_tags, last_debt_surfaced")
            .eq("user_id", ctx.user_id)
            .maybeSingle();
          const { suppressed } = await checkExecutionDebtSuppression(ctx.user_id, {
            avoidance_zones: ctx.avoidance_zones ?? [],
            override_reasons: (ctx as Record<string, unknown>).override_reasons as string[] | undefined,
            tasks_overridden_this_week: (ctx as Record<string, unknown>).tasks_overridden_this_week as number | undefined,
            topics_mentioned_repeatedly: ctx.topics_mentioned_repeatedly ?? [],
            days_inactive: (ctx as Record<string, unknown>).days_inactive as number | undefined,
            memory_avoidance_zones: (memoryRow?.avoidance_zones as string[] | undefined) ?? [],
            personality_tags: (memoryRow?.personality_tags as string[] | undefined) ?? [],
            last_debt_surfaced: (memoryRow?.last_debt_surfaced as Record<string, string> | null | undefined) ?? null,
          });
          debtSuppressedOvernight = suppressed;
        } catch { /* non-fatal — if the debt check itself fails, fall back to caching as before */ }

        if (activeProject?.id && !debtSuppressedOvernight && !fixed) {
          const cache = buildTodayActionCacheFromBriefing({
            briefing,
            project: activeProject,
            stage: activeProject.startup_stage ?? ctx.current_stage ?? "Idea",
            timezoneOffset: tzOffset,
          });
          if (scope) {
            const committed = await commitBriefingActionCache(admin, ctx.user_id, cache);
            if (committed === "conflict") { skipped++; continue; }
          } else {
            await upsertTodayActionCache(admin, ctx.user_id, cache);
          }

          // ── Mirror momentum + write execution_score onto projects ───────────
          // momentum_score is NEVER computed here — founder_context is the
          // single source of truth, written exclusively by
          // app/api/founder-context/task-complete/route.ts (which uses the
          // bounded EMA formula in lib/momentum.ts). This is purely a
          // best-effort mirror for legacy reads against project_summaries.
          // See lib/scorecard.ts for the canonical read/write contract.
          const batchMomentum = ctx.momentum_score ?? 50;
          const batchVerdict = (briefing as Record<string, unknown>).reflexion_verdict as string | undefined;
          const batchExecution =
            batchVerdict === "pass"    ? 75 :
            batchVerdict === "partial" ? 45 :
            batchVerdict === "fail"    ? 20 :
            (activeProject as Record<string, unknown>).execution_score != null
              ? (activeProject as Record<string, unknown>).execution_score as number
              : 50;

          await admin
            .from("projects")
            // execution_score is deliberately NOT written here. The nightly verdict used to
            // overwrite it with 75 / 45 / 20, which clobbered the running score that
            // check-ins build up and made the Ghost Goal and Progress chart saw-tooth.
            .update({ momentum_score: batchMomentum })
            .eq("id", activeProject.id)
            .eq("user_id", ctx.user_id);
        }
        if (scope) await saveBriefing();
        generated++;
      } catch (e) {
        errors.push(`${ctx.user_id}: ${String(e).slice(0, 80)}`);
      }
    }

    return NextResponse.json({
      ok: true,
      cron: true,
      generated,
      skipped,
      errors: errors.slice(0, 5),
      total: contexts.length,
      processed: generated + skipped,
      durationMs: Date.now() - start,
    });
  }

  const supabase = await createClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

  const plan = await getEffectivePlan(user.id);

  // Free-tier day-of-week gate
  if (!isBriefingDayForPlan(plan)) {
    return NextResponse.json({
      ok: false,
      reason: "not_briefing_day",
      message: "Your Morning Briefing is ready. You need Builder to receive it every day.",
      upgradePrompt: true,
    }, { status: 403 });
  }

  const admin = createAdminClient();
  const today = new Date().toISOString().split("T")[0];

  // The briefing is about one project. The page says which; without it, fall back to the most recently updated one.
  const params = new URL(req.url).searchParams;
  const requestedProjectId = params.get("projectId");
  // The founder's own calendar day, sent by the page. A briefing belongs to one project on one day.
  const dayParam = params.get("dayKey");
  // Accepted only within a day of the server's UTC date; anything else is the UTC day.
  const dayKey = acceptDayKey(dayParam);
  const refresh = params.get("refresh") === "1";
  const projectCols = "id, name, title, description, target_users, problem, validation_weaknesses, startup_stage, startup_summary";
  const { data: activeProject } = requestedProjectId
    ? await admin.from("projects").select(projectCols).eq("id", requestedProjectId).eq("user_id", user.id).maybeSingle()
    : await admin.from("projects").select(projectCols).eq("user_id", user.id).order("updated_at", { ascending: false }).limit(1).maybeSingle();
  if (requestedProjectId && !activeProject) {
    return NextResponse.json({ ok: false, error: "Project not found", reason: "no_project" }, { status: 404 });
  }

  // Only a briefing written for this project is shown. One stored for another project, or before briefings
  // recorded their project, cannot be verified, so it is ignored and a fresh one is made below.
  const { data: todaysRows } = await admin
    .from("morning_briefings")
    .select("*")
    .eq("user_id", user.id)
    .gte("created_at", new Date(Date.now() - 48 * 3600 * 1000).toISOString())
    .order("created_at", { ascending: false })
    .limit(40);
  const existing = refresh ? null : pickBriefingForProject(todaysRows, activeProject?.id, dayKey);

  // The server-verified Today action for this project and day (a chosen Break test of this exact project first, then Today's saved action).
  // The briefing's NOW, RISK and GAP were written for one task, so they are only valid for this action ID.
  const todaysAction = activeProject ? await resolveTodayAction(admin, user.id, { projectId: activeProject.id, dayKey }) : null;
  const todaysTask = todaysAction?.task ?? null;

  if (existing) {
    const writtenFor = (existing.raw_context as { actionKey?: string } | null)?.actionKey;
    // Today moved to a different task after this was written. Showing the new task beside the old RISK and GAP would
    // mix two contexts, so say so and let the founder refresh instead.
    if (activeProject && todaysTask && writtenFor !== todaysAction?.actionId) {
      return NextResponse.json({ ok: true, stale: true, reason: "task_changed", data: null, projectId: activeProject.id });
    }
    // Reconstruct gaps from raw_context for cached briefings
    const cachedGaps = (existing.raw_context as { gaps?: unknown[] } | null)?.gaps ?? [];
    // A briefing written before test mode was switched on may still read a pattern out of made-up history.
    const testRunCached = await loadTestMode(admin, user.id);
    return NextResponse.json({ ok: true, data: guardBriefing({ ...existing, gaps: cachedGaps, projectId: activeProject?.id ?? null, dayKey }, testRunCached), cached: true });
  }

  // Generate a fresh one
  const { data: ctx } = await admin
    .from("founder_context")
    .select("*")
    .eq("user_id", user.id)
    .maybeSingle();

  // Read last 5 reflections for richer pattern context
  const { data: recentReflections } = await admin
    .from("reflections")
    .select("outcome, note, confidence, today_action, what_tried, what_happened, what_learned, blocker, created_at")
    .eq("user_id", user.id)
    // Only this project's history: another project's results must not be read as this one's.
    .eq("project_id", activeProject?.id ?? "00000000-0000-0000-0000-000000000000")
    .order("created_at", { ascending: false })
    .limit(5);

  const lastReflection = recentReflections?.[0] ?? null;

  // Build a pattern summary from last 5 reflections
  const reflectionLines = (recentReflections ?? []).map((r, i) => {
    const tried    = r.what_tried    ?? r.today_action ?? "unknown";
    const happened = r.what_happened ?? "";
    const learned  = r.what_learned  ?? "";
    const blocked  = r.blocker       ?? "";
    const daysAgo  = Math.floor((Date.now() - new Date(r.created_at).getTime()) / 86400000);
    return [
      `${i + 1}. [${daysAgo}d ago] Tried: "${tried}" → ${r.outcome}`,
      happened ? `   Result: ${happened}` : "",
      learned  ? `   Learned: ${learned}` : "",
      blocked  ? `   Blocker: ${blocked}` : "",
    ].filter(Boolean).join("\n");
  });

  // FIX: Inject current cached task so user-triggered briefing also avoids repeating it
  try {
    const { data: cacheRow } = await admin
      .from("user_behavior_state")
      .select("value")
      .eq("user_id", user.id)
      .eq("key", "today_action_cache")
      .maybeSingle();
    const cachedTask = cacheRow?.value as { projectId?: string; data?: { action?: string }; shown_count?: number } | null;
    const cachedAction = activeProject ? todayActionForProject(cachedTask, activeProject.id) : null;
    if (cachedAction) {
      const shownCount = cachedTask?.shown_count ?? 1;
      reflectionLines.push(
        `[TASK SHOWN ${shownCount}x WITHOUT COMPLETION — do not regenerate this or similar tasks]: "${cachedAction}"`
      );
    }
  } catch { /* non-fatal */ }

  const reflectionHistory = reflectionLines.join("\n\n");

  const testRun = await loadTestMode(admin, user.id);
  const reflexionCtx = {
    // Prefer project-level startup_summary (kept up-to-date when project fields change).
    // founder_context.startup_summary is never written by the app and will always be NULL.
    startupSummary: activeProject?.startup_summary ?? ctx?.startup_summary ?? "",
    // The project's own stage: founder_context.current_stage is account-wide and can belong to another project.
    stage: activeProject?.startup_stage ?? ctx?.current_stage ?? "Idea",
    momentumScore: ctx?.momentum_score ?? 50,
    avoidanceSignals: testRun ? [] : ctx?.avoidance_zones ?? [],
    topicsRepeated: testRun ? [] : ctx?.topics_mentioned_repeatedly ?? [],
    cognitiveLoad: ctx?.cognitive_load ?? "fresh",
    yesterdayTask: lastReflection?.today_action ?? undefined,
    completedYesterday: lastReflection?.outcome === "completed",
    reflectionHistory: testRun ? undefined : reflectionHistory || undefined,
    // Gap detection fields
    userId: user.id,
    projectWeaknesses: activeProject?.validation_weaknesses ?? [],
    projectStage: activeProject?.startup_stage ?? ctx?.current_stage ?? "Idea",
    projectId: activeProject?.id,
    fixedAction: todaysTask ?? undefined,
    workOutcomeBlock: !testRun && activeProject?.id
      ? await loadWorkOutcomePrompt(admin, user.id, activeProject.id)
      : "",
  };

  // A fresh user-triggered generation spends the plan allowance (cached reads above stay free).
  const blocked = await gateAIUsage(user.id, "core");
  if (blocked) return blocked;

  try {
    const briefing = guardBriefing(await generateMorningBriefing(reflexionCtx), testRun);
    // Today may have gained or changed this project's action while the model was writing. This reply's RISK and GAPS were
    // written about ONE action, so if Today now holds a different one, say so instead of returning the two together.
    const briefingActionId = activeProject && briefing.action ? await resolveActionId(admin, user.id, { projectId: activeProject.id, dayKey, task: briefing.action }) : null;
    const todaysNow = activeProject ? await resolveTodayAction(admin, user.id, { projectId: activeProject.id, dayKey }) : null;
    if (activeProject && todaysNow && todaysNow.actionId !== briefingActionId) {
      return NextResponse.json({ ok: true, stale: true, reason: "task_changed", data: null, projectId: activeProject.id });
    }
    if (briefing.action) {
      recordActionShown({
        userId: user.id,
        projectId: activeProject?.id ?? undefined,
        sessionId: `morning_briefing:${user.id}:${today}`,
        stage: activeProject?.startup_stage ?? ctx?.current_stage ?? "Idea",
        actionShown: briefing.action,
        criticPersona: "morning_briefing",
      }).catch(() => {});
    }

    // Note: morning_briefings table has: win, risk, action, raw_context, delivered_at.
    // The briefing object also contains `gaps` which is NOT a DB column.
    // Spread only the known columns; store gaps inside raw_context.
    //
    // INSERT and SELECT are separated — chaining .select().maybeSingle() on an
    // admin client insert returns null in some Supabase versions even when the
    // row was written. We insert first, then fetch the row back by user+date.
    const insertPayload = {
      user_id:      user.id,
      win:          briefing.win,
      risk:         briefing.risk,
      action:       briefing.action,
      raw_context:  { gaps: briefing.gaps ?? [], stage: reflexionCtx.stage, projectId: activeProject?.id ?? null, dayKey, actionKey: activeProject ? await resolveActionId(admin, user.id, { projectId: activeProject.id, dayKey, task: briefing.action }) : null },
      delivered_at: new Date().toISOString(),
    };

    const { error: insertError } = await admin
      .from("morning_briefings")
      .insert(insertPayload);

    if (insertError) {
      // If it's a duplicate (already generated today via race), fall through to fetch
      if (!insertError.message?.includes("duplicate") && !insertError.code?.includes("23505")) {
        throw new Error(`morning_briefings insert: ${insertError.message}`);
      }
    }

    // Fetch the row back (works regardless of whether we just inserted or it was a dup)
    const { data: saved } = await admin
      .from("morning_briefings")
      .select("*")
      .eq("user_id", user.id)
      .gte("created_at", new Date(Date.now() - 48 * 3600 * 1000).toISOString())
      .order("created_at", { ascending: false })
      .limit(20);
    const savedRow = pickBriefingForProject(saved, activeProject?.id, dayKey);

    if (activeProject?.id) {
      // FIX: same gap as the cron path — check execution debt before caching
      // a task so the founder gets the live intervention flow instead of a
      // silently-cached task when debt should suppress generation.
      let debtSuppressedOnDemand = false;
      try {
        const { data: memoryRow } = await admin
          .from("founder_memory")
          .select("avoidance_zones, personality_tags, last_debt_surfaced")
          .eq("user_id", user.id)
          .maybeSingle();
        const { suppressed } = await checkExecutionDebtSuppression(user.id, {
          avoidance_zones: ctx?.avoidance_zones ?? [],
          override_reasons: (ctx as Record<string, unknown> | null)?.override_reasons as string[] | undefined,
          tasks_overridden_this_week: (ctx as Record<string, unknown> | null)?.tasks_overridden_this_week as number | undefined,
          topics_mentioned_repeatedly: ctx?.topics_mentioned_repeatedly ?? [],
          days_inactive: (ctx as Record<string, unknown> | null)?.days_inactive as number | undefined,
          memory_avoidance_zones: (memoryRow?.avoidance_zones as string[] | undefined) ?? [],
          personality_tags: (memoryRow?.personality_tags as string[] | undefined) ?? [],
          last_debt_surfaced: (memoryRow?.last_debt_surfaced as Record<string, string> | null | undefined) ?? null,
        });
        debtSuppressedOnDemand = suppressed;
      } catch { /* non-fatal — fall back to caching as before if the check fails */ }

      // Today may already hold this project's task for this day (an interview kit is open on it, or it was saved while the
      // model wrote). Checked again just above; a briefing never swaps that task out from under the founder.
      const hasTodayTaskForProject = Boolean(todaysNow);

      if (!debtSuppressedOnDemand && !hasTodayTaskForProject) {
        // The write itself is conditional: it applies only if no one wrote Today's cache since it was read. If Today wins
        // in the last moment, nothing is written and the founder is told Today changed (never this RISK next to that task).
        const committed = await commitBriefingActionCache(
          admin,
          user.id,
          buildTodayActionCacheFromBriefing({
            briefing,
            project: activeProject,
            stage: activeProject.startup_stage ?? ctx?.current_stage ?? "Idea",
            date: dayKey,
          }),
        );
        if (committed === "conflict") return NextResponse.json({ ok: true, stale: true, reason: "task_changed", data: null, projectId: activeProject.id });

        // ── Write execution_score + momentum_score back to projects ──────────
        const newMomentum = reflexionCtx.momentumScore ?? 50;

        const reflexionVerdict = (briefing as Record<string, unknown>).reflexion_verdict as string | undefined;
        const newExecution =
          reflexionVerdict === "pass"    ? 75 :
          reflexionVerdict === "partial" ? 45 :
          reflexionVerdict === "fail"    ? 20 :
          (activeProject as Record<string, unknown>).execution_score != null
            ? (activeProject as Record<string, unknown>).execution_score as number
            : 50;

        await admin
          .from("projects")
          // execution_score is deliberately NOT written here (see the batch path above).
          .update({ momentum_score: newMomentum })
          .eq("id", activeProject.id)
          .eq("user_id", user.id);
      }
    }

    // Always return a valid briefing — even if DB fetch returned null,
    // return the generated briefing directly so the modal still fires.
    const returnData = savedRow
      ? { ...savedRow, gaps: briefing.gaps ?? [], projectId: activeProject?.id ?? null, dayKey }
      : { ...insertPayload, id: null, gaps: briefing.gaps ?? [], projectId: activeProject?.id ?? null, dayKey, created_at: new Date().toISOString() };

    return NextResponse.json({ ok: true, data: returnData });
  } catch (e) {
    return NextResponse.json({ ok: false, error: String(e) }, { status: 500 });
  }
}

export async function POST(req: Request) {
  /**
   * AUDIT FIX M2: POST handler now actually triggers morning briefing generation
   * instead of returning a stub response.
   *
   * Vercel cron sends POST to /api/morning-briefing at 05:00 daily.
   * Previously this returned { ok: true, message: "Use the Supabase Edge Function" }
   * without generating any briefings. Supabase pg_cron is disabled
   * (migration 20260513000001_disable_supabase_cron.sql), so neither path ran.
   *
   * Now: POST iterates all users, checks plan + briefing-day eligibility,
   * and calls the GET handler (generateMorningBriefing) for each eligible user.
   * Errors per-user are caught so one failure doesn't abort the batch.
   */
  if (!isCronRequest(req)) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  if (!hasAdminEnv()) {
    return NextResponse.json({ ok: false, error: "Supabase admin env missing" }, { status: 500 });
  }

  return GET(req);
        }
