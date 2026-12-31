import { syncMilestoneForTask } from "@/lib/server/milestoneSync";
import { sanitizeAvoidanceZones, sanitizeTopics } from "@/lib/avoidanceSanitize";
import { NextResponse } from "next/server";
import { logQualityEvent } from "@/lib/today/telemetry";
import { resolveDayKey } from "@/lib/dayKey";
import { REFLECTION_RECEIPT_COLUMNS, reflectionReceipt, type ReflectionReceipt } from "@/lib/reflectionReceipt";
import { matchesDisplayedRecommendationReceipt } from "@/lib/today/checkInIdentity";
import { checkOutcome, type CheckedOutcome } from "@/lib/today/outcomeCheck";
import { AIUsageUnavailableError } from "@/lib/server/aiUsageStore";
import { groqJSON, hasAdminEnv, enforceAndTrackAIUsage } from "@/app/api/ai/_utils";
import { createAdminClient } from "@/lib/supabase/admin";
import { getRouteUser } from "@/app/api/ai/_planCheck";
import { generateFounderInsight } from "@/lib/founderMemory";
import { FEATURES } from "@/lib/features";
import { callModelJSON } from "@/lib/ai-providers";
import { logError } from "@/lib/server/logger";
import { recordActivity } from "@/lib/server/activityLog";
import { evaluateAndCacheStageTransition } from "@/lib/server/stageTransition";
import { recordActionOutcome } from "@/lib/learning";
import { invalidateCognitionCache } from "@/lib/founderCognition";
import { resolveSwap } from "@/lib/today/swapStore";
import { classifyBlocker, runBlockerIntelligencePipeline } from "@/lib/blockerIntelligence";
import { updateMomentum } from "@/lib/scorecard";
import { compareFounderIntelligenceOutcome, getFounderIntelligenceAccuracy } from "@/lib/learningLoop";
import { mapOutcomeToLifecycle, markRecommendationObserved } from "@/lib/recommendationLifecycle";
import { detectObservedSignal } from "@/lib/autoSignals";
import { checkProof } from "@/lib/signalProof";
import { resolveSignal, strongestObserved } from "@/lib/signalResolve";
import { PLATFORM_NAMES, verifyThreadProof } from "@/lib/threadProof";
import type { ObservedSignal } from "@/lib/signalResolve";
import { SIGNAL_KINDS, isUnproven, parseOutcomeSignal } from "@/lib/outcomeSignal";

import { z } from "zod";
import { loadTestMode, markTestRun } from "@/lib/testMode";

// Runtime schema — mirrors the TypeScript interface but enforces types at the
// network boundary. Prevents type confusion attacks on fields passed to AI prompts.
const ReflectActionSchema = z.object({
  outcome:       z.enum(["completed", "blocked", "partial", "learned"]),
  note:          z.string().max(2000).default(""),
  // Rich separated fields — the real learning signal
  what_tried:    z.string().max(500).optional(),
  what_happened: z.string().max(500).optional(),
  what_learned:  z.string().max(500).optional(),
  blocker:       z.string().max(300).optional(),
  confidence:    z.number().int().min(1).max(5),
  stage:         z.string().max(100).default("idea"),
  todayAction:   z.string().max(2000).default(""),
  streak:        z.number().int().min(0).max(9999).default(0),
  userId:        z.string().uuid().optional(),
  projectId:     z.string().uuid().optional(),
  // FIX: reflections had no way to know which task they resolved — every
  // task stayed "pending" forever regardless of reflection outcome. See
  // reflections_task_id.sql. Optional so this doesn't break reflections
  // that genuinely aren't tied to a specific roadmap task (e.g. an ad-hoc
  // daily action that isn't in the tasks table at all).
  taskId:        z.string().uuid().optional(),
  checkinId:     z.string().uuid().optional(),
  recommendationId: z.string().uuid().optional(),
  dayKey:        z.string().max(10).optional(),
  idempotencyKey: z.string().min(8).max(80).optional(),
  // What the task actually produced (reply / signup / call / payment / nothing). Optional: when absent,
  // the learning loop falls back to wording overlap.
  signal:        z.object({ kind: z.enum(SIGNAL_KINDS), count: z.number().int().min(0).max(9999).optional() }).optional(),
  proof:         z.string().max(2000).optional(),
});

interface ReflectActionInput {
  outcome:       "completed" | "blocked" | "partial" | "learned";
  note:          string;
  what_tried?:   string;
  what_happened?: string;
  what_learned?: string;
  blocker?:      string;
  confidence:    number; // 1-5
  stage:         string;
  todayAction:   string;
  streak:        number;
  userId?:       string;
  projectId?:    string;
  taskId?:       string;
  checkinId?:    string;
  recommendationId?: string;
  dayKey?: string;
  idempotencyKey?: string;
  signal?: { kind: (typeof SIGNAL_KINDS)[number]; count?: number };
  proof?: string;
}

interface ReflectActionOutput {
  witnessed: string;    // NEW: names specifically what you did today, unprompted by outcome —
                         // the "someone saw this" line. Distinct from causality (forward-looking)
                         // and identityLine (who you're becoming). This one just proves it registered.
  causality: string;   // "because you said X → tomorrow is Y"
  nextAction: string;  // personalised next concrete action
  identityLine: string; // who they're becoming ("You're someone who executes.")
  // Set only when this reflection actually resolved a pending Founder
  // Intelligence prediction — i.e. compareFounderIntelligenceOutcome found
  // something to score. Omitted (not zeroed) when there was nothing to
  // compare, so the UI can tell "no signal yet" apart from "confidence
  // didn't move."
  /** Set when a verified payment, not the founder, supplied the outcome signal. */
  autoSignalNote?: string;
  /** Why a claimed signal was saved as unverified, or why the proof was refused. */
  signalTrustNote?: string;
  confidenceAdjustment?: {
    before: number; // rolling average_match_score before this reflection, 0-100
    after: number;  // rolling average_match_score after this reflection, 0-100
    trend: "up" | "down" | "flat" | "unknown";
  };
}

const FALLBACKS: Record<string, ReflectActionOutput> = {
  completed: {
    witnessed: "You said you'd do it, and you did — on a day nobody was checking but you.",
    causality: "Because you completed it → tomorrow goes deeper into what's working.",
    nextAction: "Double down on what worked today — apply the same energy to the next milestone.",
    identityLine: "You're someone who executes.",
  },
  partial: {
    witnessed: "You showed up and moved it forward, even without finishing — that's still real progress logged.",
    causality: "Because you partially completed it → tomorrow finishes before adding anything new.",
    nextAction: "Finish what you started. Incomplete work compounds into debt.",
    identityLine: "You're building the habit. Keep going.",
  },
  blocked: {
    witnessed: "You hit a wall today and told the system instead of pretending it didn't happen. That matters.",
    causality: "Because you got blocked → tomorrow removes the blocker before anything else.",
    nextAction: "Write down the exact blocker in one sentence. Then find one person who's solved it before.",
    identityLine: "Founders who name their blockers solve them. You named it.",
  },
  abandoned: {
    witnessed: "You were straight about it: today's task didn't happen, and that is logged as it is. An honest log is what makes tomorrow's task better.",
    causality: "Because this one didn't get done → tomorrow shrinks it to something that fits the time you actually have.",
    nextAction: "Pick the smallest version of this task, one message or one post, and do it in the next 10 minutes.",
    identityLine: "You're someone who tells the truth about the day. That is how it gets fixed.",
  },
  learned: {
    witnessed: "Today wasn't a shipped feature, but you're leaving it with something you didn't have this morning.",
    causality: "Because you learned something → tomorrow applies that insight to a real user.",
    nextAction: "Take what you learned and test it with one real person today. Knowledge without action is trivia.",
    identityLine: "You're learning faster than most founders even start.",
  },
};

/**
 * extractAndWritePatterns — closes the learning loop.
 *
 * Reads the last 5 reflections and writes back avoidance_zones +
 * topics_mentioned_repeatedly to founder_context. This is what populates
 * the fields that every prompt reads — without this, the context feed is empty.
 *
 * Called fire-and-forget after each reflection save so it never blocks the response.
 * Multi-source: uses outcomes, notes, override reasons, and repeated tasks.
 */
async function extractAndWritePatterns(
  supabase: ReturnType<typeof import("@/lib/supabase/admin").createAdminClient>,
  userId: string
): Promise<void> {
  // Pull last 5 reflections
  const { data: recentReflections } = await supabase
    .from("reflections")
    .select("outcome, note, today_action, confidence, created_at, what_tried, what_happened, what_learned, blocker")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(5);

  if (!recentReflections || recentReflections.length < 2) return; // Not enough signal yet

  // Pull override reasons if the table exists
  let overridesData: { reason?: string }[] = [];
  try {
    const { data } = await supabase
      .from("task_overrides")
      .select("reason")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(5);
    overridesData = data ?? [];
  } catch {
    overridesData = [];
  }
  const overrides = overridesData;

  const reflectionSummary = recentReflections.map((r, i) => {
    return [
      `${i + 1}. Action: "${r.today_action ?? r.note ?? "none"}"`,
      `   Outcome: ${r.outcome} | Confidence: ${r.confidence}/5`,
      r.what_tried ? `   What they tried: "${r.what_tried}"` : "",
      r.what_happened ? `   What happened: "${r.what_happened}"` : "",
      r.what_learned ? `   What they learned: "${r.what_learned}"` : "",
      r.blocker ? `   Blocker: "${r.blocker}"` : "",
    ].filter(Boolean).join("\n");
  }).join("\n\n");

  const overrideSummary = (overrides ?? []).length > 0
    ? `\nTask overrides/skips:\n${(overrides ?? []).map((o: { reason?: string }) => `- ${o.reason ?? "no reason given"}`).join("\n")}`
    : "";

  const patterns = await callModelJSON<{
    avoidance_zones?: string[];
    topics_mentioned_repeatedly?: string[];
  }>([
    {
      role: "system",
      content: `You are a behavioral pattern extractor for a startup execution app.
Analyze this founder's recent reflections and identify:
1. avoidance_zones: Tasks or activities they keep blocking on, skipping, or reporting as "blocked" (max 3 items, specific action types e.g. "cold outreach", "pricing conversations")
2. topics_mentioned_repeatedly: Themes or topics that appear in multiple notes (max 3 items, e.g. "payment integration", "user interviews", "co-founder search")

Return JSON ONLY: { "avoidance_zones": [], "topics_mentioned_repeatedly": [] }
If there are no clear patterns yet, return empty arrays. Do not guess.`,
    },
    {
      role: "user",
      content: `Recent reflections:\n${reflectionSummary}${overrideSummary}`,
    },
  ], { role: "reasoning", temperature: 0.2, maxTokens: 200 });

  if (!patterns.avoidance_zones && !patterns.topics_mentioned_repeatedly) return;

  // The model sometimes echoes a slice of the reflection note instead of a
  // category (see lib/avoidanceSanitize.ts). Never persist those.
  const cleanAvoidance = sanitizeAvoidanceZones(patterns.avoidance_zones, 3);
  const cleanTopics = sanitizeTopics(patterns.topics_mentioned_repeatedly, 3);

  // Write patterns back to founder_context
  await supabase
    .from("founder_context")
    .upsert(
      {
        user_id: userId,
        ...(cleanAvoidance.length ? { avoidance_zones: cleanAvoidance } : {}),
        ...(cleanTopics.length ? { topics_mentioned_repeatedly: cleanTopics } : {}),
      },
      { onConflict: "user_id" }
    );
}

export async function POST(request: Request) {
  // ── Auth check ─────────────────────────────────────────────────────────────
  const routeUser = await getRouteUser();
  if (!routeUser) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }

  try {
    const rawBody = await request.json().catch(() => ({}));
    const parseResult = ReflectActionSchema.safeParse(rawBody);
    if (!parseResult.success) {
      return NextResponse.json(
        { ok: false, error: "Invalid request body", issues: parseResult.error.issues },
        { status: 400 }
      );
    }
    const body: ReflectActionInput = parseResult.data;
    const reflectionDay = resolveDayKey(body.dayKey);
    const scopedKey = body.projectId && body.idempotencyKey
      ? `${body.projectId}:${body.taskId ?? (body.checkinId ? `checkin-${body.checkinId}` : "-")}:${reflectionDay}:${body.idempotencyKey}`
      : undefined;

    // A committed retry only acknowledges the original reflection. It does not consume another allowance
    // slot, rerun coaching, or replay any task/progress effects, even after local midnight.
    if (scopedKey && body.projectId && hasAdminEnv()) {
      const retryReceipt = () => NextResponse.json({
        success: false,
        code: "reflection_receipt_unavailable",
        error: "We couldn't check whether your reflection was saved. Please retry.",
        retryable: true,
      }, { status: 503 });
      try {
        const { data: receipt, error: receiptError } = await createAdminClient().from("reflections")
          .select(REFLECTION_RECEIPT_COLUMNS)
          .eq("user_id", routeUser.userId)
          .eq("project_id", body.projectId)
          .eq("idempotency_key", scopedKey)
          .maybeSingle();
        if (receiptError) return retryReceipt();
        if (typeof receipt?.id === "string" && receipt.id) {
          return NextResponse.json({
            success: true,
            data: { witnessed: "Your reflection was already saved.", reflectionId: receipt.id, receipt: reflectionReceipt(receipt), replayed: true },
          });
        }
      } catch {
        return retryReceipt();
      }
    }

    let pinnedCheckinTitle: string | null = null;
    let pinnedCheckinIdentity: string | null = null;
    let bindingChecked = false;
    let boundRecommendationId: string | null = null;
    let boundActionStage: string | null = null;
    if (body.checkinId) {
      const unavailable = () => NextResponse.json({ success: false, error: "Could not verify the Today check-in. Please retry." }, { status: 503 });
      if (!body.projectId || body.taskId || body.dayKey !== reflectionDay) {
        return NextResponse.json({ success: false, error: "Invalid Today check-in scope." }, { status: 400 });
      }
      if (!hasAdminEnv()) return unavailable();
      try {
        const { data: checkin, error } = await createAdminClient().from("today_checkin_receipts")
          .select("task_title, outcome, action_identity, binding_checked, recommendation_id, action_stage").eq("user_id", routeUser.userId).eq("project_id", body.projectId)
          .eq("day_key", reflectionDay).eq("operation_id", body.checkinId).maybeSingle();
        if (error) return unavailable();
        if (!checkin?.task_title?.trim() || !["completed", "partial", "blocked", "learned"].includes(checkin.outcome)) {
          return NextResponse.json({ success: false, error: "Today check-in not found. Reopen Reflect and try again." }, { status: 404 });
        }
        pinnedCheckinTitle = checkin.task_title;
        pinnedCheckinIdentity = checkin.action_identity ?? null;
        bindingChecked = checkin.binding_checked === true;
        boundRecommendationId = checkin.recommendation_id ?? null;
        boundActionStage = checkin.action_stage ?? null;
      } catch { return unavailable(); }
    }

    // ── Usage enforcement ──────────────────────────────────────────────────────
    try {
      await enforceAndTrackAIUsage(routeUser.userId, routeUser.plan, "core");
    } catch (usageErr) {
      const msg = usageErr instanceof Error ? usageErr.message : String(usageErr);
      if (msg.toLowerCase().includes("limit reached")) {
        return NextResponse.json(
          { success: false, error: msg, upgradeUrl: "/upgrade" },
          { status: 429 },
        );
      }
      // Counters unreachable: never serve uncounted AI to a free user (thrown only for free).
      if (usageErr instanceof AIUsageUnavailableError) {
        return NextResponse.json({ ok: false, success: false, error: usageErr.message }, { status: 503 });
      }
    }

    const { note, what_tried, what_happened, what_learned, blocker, confidence, stage, streak, userId, projectId, taskId, recommendationId } = body;
    // Outcome honesty: "Nailed it" next to "I don't have any beta users" is not a
    // completed task. Downgrade only on strong textual evidence and tell the
    // founder why (lib/today/outcomeCheck.ts).
    let outcomeCheck = checkOutcome({ outcome: body.outcome, what_tried, what_happened, what_learned, blocker, note });
    let outcome: CheckedOutcome = outcomeCheck.outcome;
    // `let`: the client can send a stale or empty task (see the day-stamp fix in
    // app/reflect/page.tsx), so below we fall back to the task Today actually
    // showed this founder instead of saving the reflection against nothing.
    let todayAction = body.todayAction;

    // Use the server-verified userId from auth, fall back to body for backwards compat
    const verifiedUserId = routeUser.userId ?? userId;
    // Positive confirmation only: the page must not say "saved" without a persisted row ID.
    let reflectionSaved = false;
    let reflectionCreated = false;
    let savedReflectionId: string | undefined;
    let savedReceipt: ReflectionReceipt | null = null;

    let projectContext = "";
    // Hoisted so the AI prompt below (outside the Supabase try/catch) can
    // read the freshly-computed streak; stays undefined if Supabase isn't
    // wired or the block throws, in which case callers fall back to `streak`.
    let nextStreak: number | undefined;
    // Hoisted for the same reason as nextStreak — read by the response
    // payload below so the client can animate the actual server-computed
    // momentum change instead of guessing at one.
    let momentumBefore: number | undefined;
    let momentumAfter: number | undefined;
    // Hoisted for the same reason — set only when this reflection actually
    // resolved a pending Founder Intelligence prediction (see call site below).
    let confidenceAdjustment: ReflectActionOutput["confidenceAdjustment"];
    let autoSignalNote: string | undefined;
    let signalTrustNote: string | undefined;

    // If Supabase is wired, pull project context for deeper personalisation
    if (verifiedUserId && projectId && hasAdminEnv()) {
      try {
        const supabase = createAdminClient();
        const { data: project } = await supabase
          .from("projects")
          .select("name, title, description, target_users, problem, startup_stage")
          .eq("id", projectId)
          .eq("user_id", verifiedUserId)
          .maybeSingle();

        // The reflection is filed on this project, so the project must be this founder's. A forged or stale
        // projectId saves nothing instead of landing on someone else's project.
        if (!project) throw new Error("project-not-owned");
        // The task, when one is named, must belong to this founder AND to this project: two projects can
        // carry tasks with identical wording, and a task id from the other project must not be accepted.
        let authoritativeTask: string | null = pinnedCheckinTitle;
        if (taskId) {
          // Tasks have no project column; a task belongs to a project through its milestone.
          const { data: ownedTask } = await supabase.from("tasks").select("id, milestone_id, title").eq("id", taskId).eq("user_id", verifiedUserId).maybeSingle();
          const { data: milestone } = ownedTask?.milestone_id
            ? await supabase.from("milestones").select("project_id").eq("id", ownedTask.milestone_id).eq("user_id", verifiedUserId).maybeSingle()
            : { data: null };
          if (!ownedTask || milestone?.project_id !== projectId) throw new Error("task-not-in-project");
          if (typeof ownedTask.title === "string") authoritativeTask = ownedTask.title;
        }
        {
          projectContext = `
Project: ${project.name ?? project.title}
Stage: ${project.startup_stage ?? stage}
Problem being solved: ${project.problem ?? "Not specified"}
Target users: ${project.target_users ?? "Not specified"}`;
        }

        // Empty task from the client (no same-day check-in snapshot): attach the
        // reflection to the latest task Today really showed for THIS project in the last 36h -
        // the AI "today_action:" row, not an archetype template or a briefing.
        if (!todayAction.trim()) {
          try {
            const { data: shownRows } = await supabase
              .from("reflexion_learning_log")
              .select("action_shown, session_id, prediction_source, created_at")
              .eq("user_id", verifiedUserId)
              .eq("project_id", projectId) // another project's newest task must never become this project's task
              .gte("created_at", new Date(Date.now() - 36 * 60 * 60 * 1000).toISOString())
              .order("created_at", { ascending: false })
              .limit(20);
            const shown = (shownRows ?? []).find((r: { session_id?: string | null; prediction_source?: string | null }) =>
              typeof r.session_id === "string" && r.session_id.startsWith("today_action:") && r.prediction_source !== "founder_intelligence");
            if (shown?.action_shown) todayAction = String(shown.action_shown).slice(0, 2000);
            // No entry for this project: the task stays blank.
          } catch { /* best-effort - an empty task is no worse than before */ }
        }

        if (authoritativeTask) {
          todayAction = authoritativeTask;
          outcomeCheck = checkOutcome({ outcome: body.outcome, taskText: authoritativeTask, what_tried, what_happened, what_learned, blocker, note });
          outcome = outcomeCheck.outcome;
        }
        if (outcomeCheck.adjusted) {
          void logQualityEvent(supabase, { userId: verifiedUserId, projectId, kind: "outcome_adjusted", rules: [`${outcomeCheck.from}->${outcomeCheck.outcome}`], task: todayAction, detail: outcomeCheck.reason });
        }

        // Classify blocker into enum category before saving
        const blockerCategory = blocker ? classifyBlocker(blocker) : null;

        // Write reflection to Supabase for future personalisation
        // Double-submit guard (double tap, retry after a slow response): an identical
        // reflection from this user in the last 60s is the same reflection, not a new one.
        let duplicateReflection: Record<string, unknown> | null = null;
        // A test run's reflections are marked on the record itself, so nothing downstream mistakes them for real evidence.
        const storedNote = (await loadTestMode(supabase, verifiedUserId).catch(() => false)) ? markTestRun(note ?? "") : (note ?? "");
        try {
          // A keyed save is matched by its exact scoped key only; the content match below is for clients that send no key.
          if (scopedKey) {
            const { data: byKey, error: keyError } = await supabase.from("reflections").select(REFLECTION_RECEIPT_COLUMNS).eq("user_id", verifiedUserId).eq("project_id", projectId).eq("idempotency_key", scopedKey).maybeSingle();
            if (!keyError && typeof byKey?.id === "string" && byKey.id) duplicateReflection = byKey;
          } else {
          const dupBase = supabase
            .from("reflections")
            .select(REFLECTION_RECEIPT_COLUMNS)
            .eq("user_id", verifiedUserId)
            .eq("project_id", projectId) // same wording in another project is a different reflection
            .eq("day_key", reflectionDay) // and the same wording on another local day is a different reflection
            .eq("outcome", outcome)
            .eq("today_action", todayAction)
            .eq("note", storedNote)
            .gte("created_at", new Date(Date.now() - 60_000).toISOString())
            .order("created_at", { ascending: false })
            .limit(1);
          const dupQuery = taskId ? dupBase.eq("task_id", taskId) : dupBase.is("task_id", null);
          const { data: dup, error: duplicateError } = await dupQuery.maybeSingle();
          if (!duplicateError && typeof dup?.id === "string" && dup.id) duplicateReflection = dup;
          }
        } catch { /* best effort: fall through to a normal insert */ }
        const reflectionRowValues = {
          user_id:      verifiedUserId,
          project_id:   projectId,
          task_id:      taskId ?? null,
          outcome,
          note: storedNote,
          // Rich separated fields for aggressive personalisation
          what_tried:    what_tried    ?? null,
          what_happened: what_happened ?? null,
          what_learned:  what_learned  ?? null,
          blocker:          blocker       ?? null,
          blocker_category: blockerCategory,
          confidence,
          today_action:  todayAction,
          // The founder's own calendar day (not the UTC day): a reflection saved just after local midnight belongs to the new day.
          day_key:       reflectionDay,
          created_at:    new Date().toISOString(),
        };
        let reflectionRow: Record<string, unknown> | null = duplicateReflection;
        let isDuplicateSubmit = Boolean(duplicateReflection);
        if (!reflectionRow) {
          // The idempotency key is the exact guard (unique index); the 60s match above covers old clients.
          const withKey = scopedKey ? { ...reflectionRowValues, idempotency_key: scopedKey } : reflectionRowValues;
          let ins = await supabase.from("reflections").insert(withKey).select(REFLECTION_RECEIPT_COLUMNS).maybeSingle();
          // day_key arrives with its migration; until it is applied, a confirmed missing-column error retries without it.
          if (ins.error && ["42703", "PGRST204"].includes(String(ins.error.code ?? "")) && String(ins.error.message ?? "").includes("day_key")) {
            const { day_key: _omit, ...withoutDay } = withKey as Record<string, unknown>;
            void _omit;
            ins = await supabase.from("reflections").insert(withoutDay).select(REFLECTION_RECEIPT_COLUMNS).maybeSingle();
          }
          if (ins.error && scopedKey) {
            if ((ins.error as { code?: string }).code === "23505") {
              // Same key already saved: this is the same reflection, reuse it.
              const { data: existing, error: lookupError } = await supabase.from("reflections").select(REFLECTION_RECEIPT_COLUMNS).eq("user_id", verifiedUserId).eq("project_id", projectId).eq("idempotency_key", scopedKey).maybeSingle();
              if (!lookupError && typeof existing?.id === "string" && existing.id) { ins = { data: existing, error: null } as unknown as typeof ins; isDuplicateSubmit = true; }
            } else if (
              ["42703", "PGRST204"].includes(String(ins.error.code ?? "")) &&
              String(ins.error.message ?? "").includes("idempotency_key")
            ) {
              // Only a confirmed missing-column error is safe to retry without
              // the key. A timeout/network error may have committed already.
              const { day_key: _d2, ...plain } = reflectionRowValues;
              void _d2;
              ins = await supabase.from("reflections").insert(plain).select(REFLECTION_RECEIPT_COLUMNS).maybeSingle();
            }
          }
          reflectionRow = ins.error ? null : ins.data ?? null;
          if (typeof reflectionRow?.id !== "string" || !reflectionRow.id) {
            logError("reflect-action/reflection-insert", ins.error ?? new Error("insert returned no id"), { verifiedUserId });
          }
        }
        // Do not mutate task/progress/learning state until a real saved row is
        // confirmed. This also returns the existing ID on duplicate retries.
        savedReflectionId = typeof reflectionRow?.id === "string" && reflectionRow.id
          ? reflectionRow.id : undefined;
        reflectionSaved = Boolean(savedReflectionId);
        if (!reflectionSaved) throw new Error("reflection-not-saved");
        // The same reflection arriving twice must not run its side effects twice (momentum, streak,
        // XP, task status, patterns, the learning comparison or AI coaching). Return the original stored report.
        if (isDuplicateSubmit) {
          return NextResponse.json({
            success: true,
            data: { witnessed: "Your reflection was already saved.", reflectionId: savedReflectionId, receipt: reflectionReceipt(reflectionRow), replayed: true },
          });
        }
        savedReceipt = reflectionReceipt({ ...reflectionRowValues, ...reflectionRow, id: savedReflectionId });
        reflectionCreated = true;

        // Learn from swaps: if this was a swapped-in task, record how it went.
        void resolveSwap(createAdminClient(), verifiedUserId, todayAction, outcome);

        // FIX: reflect-action previously never touched the tasks table at
        // all — confirmed via real founder data showing has_reflection=true
        // with status still "pending" on every row. Only update when a real
        // taskId was supplied (never guess); ownership is enforced via
        // .eq("user_id", ...) so this can't touch another user's task even
        // if a taskId were somehow forged.
        if (taskId) {
          const taskStatus =
            outcome === "completed" ? "completed" :
            outcome === "blocked"   ? "blocked"   :
            null; // "partial"/"learned" — leave as-is, not a terminal state
          if (taskStatus) {
            await supabase
              .from("tasks")
              .update({ status: taskStatus, is_completed: taskStatus === "completed", completed_at: taskStatus === "completed" ? new Date().toISOString() : null })
              .eq("id", taskId)
              .eq("user_id", verifiedUserId)
              .then(() => {}, (err) => logError("reflect-action/task-status-update", err, { taskId, verifiedUserId }));
            await syncMilestoneForTask(supabase, taskId, verifiedUserId);
          }
        }

        // Blocker intelligence pipeline — fire-and-forget
        if (blockerCategory && blockerCategory !== "other") {
          void runBlockerIntelligencePipeline(supabase, verifiedUserId);
        }
        const todayDate = resolveDayKey((body as { dayKey?: string }).dayKey); // founder-local day
        // FIX: this was a THIRD independent, non-atomic (read-then-write,
        // no row lock) reimplementation of streak logic — separate from the
        // dedicated /api/founder-context/streak route and from
        // complete_task_atomic. The value written here was always
        // server-derived (never trusted the client's `streak` param for the
        // actual write), so this wasn't forgeable — but it was still a
        // fourth place computing "what is the new streak" with its own
        // copy of the same logic, exactly the pattern that caused months of
        // inconsistency elsewhere in this app. Now calls the same shared,
        // atomic RPC every other path uses.
        // A streak day needs real work: completed, partial, or something
        // learned. "Blocked" is logged honestly but doesn't extend the streak
        // (lib/streak.ts), so a founder can't keep a streak by reporting that
        // nothing happened.
        if (outcome !== "blocked" && outcome !== "abandoned") {
          // Remember the streak as it was, so "Undo" can put it back (see /api/reflections/undo).
          try {
            const { data: pre } = await supabase.from("founder_context").select("streak,last_checkin_date").eq("user_id", verifiedUserId).maybeSingle();
            if (savedReflectionId && pre) {
              await supabase.from("user_behavior_state").upsert({ user_id: verifiedUserId, key: "reflect_undo_snapshot", value: { reflectionId: savedReflectionId, streak: pre.streak ?? 0, last_checkin_date: pre.last_checkin_date ?? null }, updated_at: new Date().toISOString() }, { onConflict: "user_id,key" });
            }
          } catch { /* undo then leaves the streak as it is */ }
          const { data: streakRpcData, error: streakErr } = await supabase.rpc("update_streak_atomic", {
            p_user_id: verifiedUserId,
            p_project_id: projectId ?? null,
            p_today: todayDate,
          });
          if (streakErr) {
            logError("reflect-action/streak", streakErr, { verifiedUserId });
          } else {
            nextStreak = streakRpcData ?? undefined;
          }
        }

        // FIX (audit finding): this used to read momentum_score in JS, run
        // momentumOnReflect() locally, and write the result back with a
        // plain update — a second, disconnected momentum writer alongside
        // the one in lib/scorecard.ts (which itself was defined but had
        // zero callers). That meant two independent implementations of the
        // same EMA math and no row lock against a concurrent
        // override/decay write. updateMomentum() is the ONLY function
        // permitted to write founder_context.momentum_score — it calls the
        // atomic update_momentum_atomic RPC, so this is now the same call
        // path override and evening-check use. The pre-read below is only
        // for the founder-facing "momentum before/after" message; it is not
        // the value that gets written.
        try {
          const { data: fc } = await supabase
            .from("founder_context")
            .select("momentum_score, momentum_updated_at")
            .eq("user_id", verifiedUserId)
            .maybeSingle();

          const current = typeof fc?.momentum_score === "number" ? fc.momentum_score : 20;
          momentumBefore = current;
          const lastUpdated = fc?.momentum_updated_at ? new Date(fc.momentum_updated_at) : null;
          const daysSince = lastUpdated
            ? Math.max(1, Math.round((Date.now() - lastUpdated.getTime()) / (1000 * 60 * 60 * 24)))
            : 1;
          // Reflection signal (35) mirrors momentumOnReflect()'s constant in
          // lib/momentum.ts — a reflection with no task is a smaller
          // positive signal than a completed task, but still counts.
          momentumAfter = await updateMomentum(verifiedUserId, projectId ?? null, 35, daysSince);
        } catch (err) {
          logError("reflect-action/momentum-write", err, { verifiedUserId });
        }

        await supabase
          .from("founder_context")
          .update({
            last_active: todayDate,
            days_inactive: 0,
          })
          .eq("user_id", verifiedUserId);

        await supabase
          .from("user_behavior_state")
          .upsert([
            {
              user_id: verifiedUserId,
              key: "today_action",
              value: { action: todayAction, outcome, note, confidence, date: todayDate },
              updated_at: new Date().toISOString(),
            },
            {
              user_id: verifiedUserId,
              key: "checkin_done_date",
              value: todayDate,
              updated_at: new Date().toISOString(),
            },
            {
              user_id: verifiedUserId,
              key: "reflect_done_date",
              value: todayDate,
              updated_at: new Date().toISOString(),
            },
          ], { onConflict: "user_id,key" });

        // Bust the today_action_cache so the next page load regenerates with fresh reflection data.
        let founderIntelligenceResolved = false;
        try {
          await supabase
            .from("user_behavior_state")
            .update({ value: null, updated_at: new Date().toISOString() })
            .eq("user_id", verifiedUserId)
            .eq("key", "today_action_cache");
        } catch {
          // Cache bust is best-effort; reflection save should still succeed.
        }

        // ── Fire-and-forget: close both learning loops ────────────────────────
        try { invalidateCognitionCache(verifiedUserId); } catch { /* non-fatal */ }
        extractAndWritePatterns(supabase, verifiedUserId).catch((err) => logError("reflect-action/extractPatterns", err));

        // Learning loop OBSERVE path via reflections (the primary way founders
        // report outcomes from today-action-stream). Non-fatal, fire-and-forget.
        // FIX: what_tried is the only REQUIRED field on the reflect form —
        // what_happened/what_learned are optional and, per production data,
        // are skipped on nearly every reflection. Excluding what_tried meant
        // evidence matching ran against near-empty text on most rows,
        // producing near-random low scores regardless of what actually
        // happened — which would have gone on to poison Thompson Sampling's
        // success/failure signal once candidate_id-tracked predictions
        // started resolving.
        const reflectionEvidenceText = [what_tried, what_happened, what_learned]
          .filter((v): v is string => Boolean(v?.trim()))
          .join(" — ")
          .trim();
        // The old user-wide pointer only names a candidate. The scoped, committed
        // receipt has to prove it named the same displayed action when saved.
        // Reflections without a linked check-in still save normally and never
        // infer a recommendation from this mutable pointer.
        let effectiveRecommendationId: string | undefined;
        if (pinnedCheckinTitle && pinnedCheckinIdentity) {
          const matchesReceipt = (candidate: string) =>
            matchesDisplayedRecommendationReceipt(pinnedCheckinIdentity, pinnedCheckinTitle!, stage, candidate) ||
            (typeof project.startup_stage === "string" &&
              matchesDisplayedRecommendationReceipt(pinnedCheckinIdentity, pinnedCheckinTitle!, project.startup_stage, candidate));
          try {
            let candidate = bindingChecked ? boundRecommendationId ?? undefined : recommendationId;
            if (!bindingChecked && !candidate) {
              const { data: stored } = await supabase
                .from("user_behavior_state")
                .select("value")
                .eq("user_id", verifiedUserId)
                .eq("key", "today_recommendation_id")
                .maybeSingle();
              if (typeof stored?.value === "string") candidate = stored.value;
            }
            if (candidate && /^[0-9a-f-]{36}$/i.test(candidate) && (bindingChecked ? boundActionStage !== null && matchesDisplayedRecommendationReceipt(pinnedCheckinIdentity, pinnedCheckinTitle, boundActionStage, candidate) : matchesReceipt(candidate))) {
              const { data: row } = await supabase
                .from("reflexion_learning_log")
                .select("id")
                .eq("id", candidate)
                .eq("user_id", verifiedUserId)
                .eq("project_id", projectId)
                .eq("action_shown", pinnedCheckinTitle)
                .not("recommendation_shown_at", "is", null)
                .is("evidence_match_score", null)
                .maybeSingle();
              if (row?.id) effectiveRecommendationId = candidate;
            }
            // The pointer is one value per user, so a later check-in can replace it (or it may not be
            // written yet). Only the row whose ID reproduces this receipt's hash can be recovered.
            if (!bindingChecked && !effectiveRecommendationId) {
              const { data: rows, error: rowsError } = await supabase
                .from("reflexion_learning_log")
                .select("id")
                .eq("user_id", verifiedUserId)
                .eq("project_id", projectId)
                .eq("action_shown", pinnedCheckinTitle)
                .not("recommendation_shown_at", "is", null)
                .is("evidence_match_score", null)
                .order("created_at", { ascending: false })
                .limit(50);
              if (!rowsError) {
                effectiveRecommendationId = (rows as Array<{ id: string }> | null)?.find((r) => matchesReceipt(r.id))?.id;
              }
            }
          } catch {
            // Keep the reflection, but do not train from an unproven link.
          }
        }
        // Awaited (unlike the other fire-and-forget calls below) because the
        // Reflection Recorded screen shows a real before/after confidence
        // delta when this reflection resolved a pending prediction — that
        // requires reading accuracy on both sides of the comparison.
        try {
          const accuracyBefore = await getFounderIntelligenceAccuracy(supabase, verifiedUserId);
          // Reality outranks claims: what BuildMind observed (Stripe, tracked links, hosted pages) beats what the
          // founder typed. A typed claim only counts with proof; without it, it is saved as unverified.
          const claimed = parseOutcomeSignal(body.signal);
          let proofOk = false;
          let proofForSave: { text: string; hash: string } | null = null;
          if (claimed && claimed.kind !== "none" && typeof body.proof === "string" && body.proof.trim()) {
            const pc = checkProof(body.proof, todayAction ?? "");
            if (!pc.ok) {
              signalTrustNote = pc.reason;
            } else {
              const { data: used } = await supabase
                .from("reflexion_learning_log")
                .select("id")
                .eq("user_id", verifiedUserId)
                .eq("signal_proof_hash", pc.hash!)
                .limit(1)
                .maybeSingle();
              if (used?.id) signalTrustNote = "That proof was already used for another task.";
              else { proofOk = true; proofForSave = { text: pc.normalized!, hash: pc.hash! }; }
            }
          }
          let observed: ObservedSignal | null = null;
          if (effectiveRecommendationId && outcome !== "blocked") {
            try {
              const { data: shown } = await supabase
                .from("reflexion_learning_log")
                .select("created_at")
                .eq("id", effectiveRecommendationId)
                .eq("user_id", verifiedUserId)
                .maybeSingle();
              observed = await detectObservedSignal(supabase, verifiedUserId, shown?.created_at);
            } catch { /* fall back to the founder's claim */ }
          }
          // A Reddit post link: if the founder proved the post is theirs (code comment), BuildMind counts the
          // distinct commenters itself. Any failure falls back to the plain proof above.
          if (claimed && claimed.kind !== "none" && typeof body.proof === "string" && /^https:\/\/(([a-z]+\.)?reddit\.com|news\.ycombinator\.com|(www\.)?dev\.to)\//i.test(body.proof.trim())) {
            try {
              const rv = await verifyThreadProof(verifiedUserId, body.proof.trim());
              if (rv.status === "verified" && rv.count > 0) {
                observed = strongestObserved([...(observed ? [observed] : []), { kind: "reply", count: Math.min(999, rv.count), source: "thread", platform: PLATFORM_NAMES[rv.platform], trust: "proof" }]);
              } else if (rv.status === "needs_code" && !signalTrustNote) {
                signalTrustNote = `To have BuildMind count the ${PLATFORM_NAMES[rv.platform]} replies itself, post ${rv.code} as a comment on your own post, then save again.`;
              }
            } catch { /* keep the plain proof */ }
          }
          const resolvedSignal = resolveSignal({ claimed, proofOk, observed });
          const outcomeSignal = resolvedSignal?.signal ?? null;
          const outcomeSignalSource: "founder" | "auto" = resolvedSignal?.source ?? "founder";
          if (resolvedSignal?.note) autoSignalNote = resolvedSignal.note;
          if (!signalTrustNote && resolvedSignal?.source === "founder" && isUnproven(resolvedSignal.signal)) {
            signalTrustNote = "Saved as unverified. Add a link to the reply or paste it, or use a tracked link, so it counts toward your accuracy.";
          }
          const comparison = await compareFounderIntelligenceOutcome(supabase, {
            userId: verifiedUserId,
            recommendationId: effectiveRecommendationId,
            taskTitle: todayAction ?? note ?? "",
            outcome,
            reflectionText: reflectionEvidenceText,
            signal: outcomeSignal,
            signalSource: outcomeSignalSource,
            signalProof: outcomeSignalSource === "founder" ? proofForSave : null,
            evidenceReferences: reflectionRow?.id ? [{ source: "reflection", recordId: String(reflectionRow.id) }] : undefined,
          });
          if (comparison) {
            founderIntelligenceResolved = true;
            // compareFounderIntelligenceOutcome already recomputed and cached
            // the rolling accuracy as part of resolving this prediction.
            const accuracyAfter = await getFounderIntelligenceAccuracy(supabase, verifiedUserId);
            confidenceAdjustment = {
              before: Math.round(accuracyBefore.average_match_score * 100),
              after: Math.round(accuracyAfter.average_match_score * 100),
              trend: accuracyAfter.trend,
            };
          }
        } catch {
          // Confidence delta is a bonus display, never block the reflection save.
        }
        let isFounderIntelligenceRecommendation = false;
        if (effectiveRecommendationId && !founderIntelligenceResolved) {
          const { data: recommendation } = await supabase
            .from("reflexion_learning_log")
            .select("prediction_source")
            .eq("id", effectiveRecommendationId)
            .eq("user_id", verifiedUserId)
            .maybeSingle();
          isFounderIntelligenceRecommendation = recommendation?.prediction_source === "founder_intelligence";
        }
        if (effectiveRecommendationId && !founderIntelligenceResolved && !isFounderIntelligenceRecommendation) {
          // Non-Founder-Intelligence recommendations still keep their
          // existing action lifecycle. A Founder Intelligence row without
          // sufficient evidence stays pending rather than being trained from
          // a bare outcome selection.
          const lifecycle = mapOutcomeToLifecycle(outcome);
          await markRecommendationObserved(supabase, {
            userId: verifiedUserId,
            recommendationId: effectiveRecommendationId,
            taskTitle: todayAction ?? note ?? "",
            outcome,
            founderExplanation: note || blocker || undefined,
            blockedReason: blocker?.trim() || undefined,
            evidenceProduced: reflectionEvidenceText || undefined,
          });
          await recordActionOutcome({
            logRowId: effectiveRecommendationId,
            userId: verifiedUserId,
            outcome: lifecycle.outcome,
            outcomeNote: note || blocker || undefined,
          }).catch((err) => logError("reflect-action/recordActionOutcome", err, { verifiedUserId, recommendationId: effectiveRecommendationId }));
        }
        recordActivity(verifiedUserId, "reflection_done", { projectId, outcome, confidence }).catch(() => {});
        // CONSOLIDATION: was checkAndCacheStageTransition() — see
        // lib/server/stageTransition.ts for why there's now one detector.
        evaluateAndCacheStageTransition(verifiedUserId, projectId).catch(() => {});

        // Trigger full synthesis after every reflection (fire-and-forget)
        fetch(`${process.env.NEXT_PUBLIC_APP_URL ?? ""}/api/ai/founder-insight`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ synthesize: true, userId: verifiedUserId }),
        }).catch((err) => logError("reflect-action/founderInsight", err));

        // ── Publish anonymised event to community Founder Feed ──────────────
        try {
          if (!FEATURES.publicProjects) throw new Error("Founder feed disabled");
          const { data: authUser } = await supabase.auth.admin.getUserById(verifiedUserId);
          const meta = (authUser?.user?.user_metadata ?? {}) as Record<string, string>;

          const flag     = meta.flag     ?? "🌍";
          const location = meta.city     ?? meta.location ?? meta.country ?? "Somewhere";

          const typeMap: Record<string, string> = {
            completed: (nextStreak ?? streak) >= 7 ? "streak" : "done",
            partial:   "done",
            blocked:   "reflect",
            abandoned: "reflect",
            learned:   "reflect",
          };
          const eventType = typeMap[outcome] ?? "done";

          const stageColorMap: Record<string, string> = {
            Idea:       "#f59e0b",
            Validation: "#10b981",
            MVP:        "#6366f1",
            Launch:     "#ef4444",
            Growth:     "#a78bfa",
            Revenue:    "#a78bfa",
          };
          const stageColor = stageColorMap[stage] ?? "#6366f1";

          await supabase.from("feed_events").insert({
            flag,
            location,
            stage,
            stage_color: stageColor,
            action:      todayAction,
            outcome:     note && note.trim() ? note.trim() : null,
            streak: nextStreak ?? streak,
            type:        eventType,
          });
        } catch {
          // Feed publish failed — never block the reflect response
        }
      } catch {
        // Keep fallback coaching available. Only a confirmed row counts as
        // saved; a later best-effort side-effect failure does not erase it.
      }
    }

    const fallback = FALLBACKS[outcome] ?? FALLBACKS.completed;

    // Fix: wrap in try/catch — groqJSON PromiseLike does not expose .catch()
    let result: ReflectActionOutput;
    try {
      result = await groqJSON<ReflectActionOutput>(
      `You are BuildMind, a ruthlessly honest execution coach for solo founders.
Your job: take the founder's daily reflection and generate:
1. witnessed — one sentence that proves you actually registered what they specifically did today (reference their note/what_tried/what_happened/blocker if given, not the outcome label). This is not praise and not analysis — it's the "someone saw this" line. Solo founders build alone with no one to debrief with; this line is the one moment in the product where the system explicitly acknowledges the specific effort, not just logs it. Max 20 words. Never generic — if it could apply to any founder on any day, rewrite it.
2. causality — a specific "because you said X → tomorrow is Y" sentence (max 18 words, direct, no fluff)
3. nextAction — one concrete action for tomorrow, specific to your situation (max 25 words)
4. identityLine — a short identity-reinforcing statement about who you are becoming (max 12 words)

Rules:
- witnessed must reference something specific from the note/fields — never fall back to restating the outcome category
- causality must reference your actual note if provided
- nextAction must be specific — no generic advice
- identityLine should feel earned, not cheerleady
- CRITICAL: Write entirely in second person. Address the founder as "you"/"your". Never write "the founder", "they", or "their".
- If confidence is 1-2, acknowledge the difficulty but push forward
- If blocked, the next action is always: remove the blocker first
- Return JSON ONLY with keys: witnessed, causality, nextAction, identityLine`,
      `REFLECTION:
Outcome: ${outcome}${outcomeCheck.adjusted ? ` (logged as ${outcome}; the founder tapped "${outcomeCheck.from}" but their own words say otherwise, so be kind and honest about the difference)` : ""}
Note: "${note || "No note provided"}"
Confidence (1-5): ${confidence}
Today's action was: "${todayAction || "Not specified"}"
Startup stage: ${stage}
Current streak: ${nextStreak ?? streak} days
${projectContext}`,
      );
    } catch {
      result = fallback;
    }

    if (reflectionCreated) void (async () => {
      try {
        await generateFounderInsight();
      } catch {
        // Non-fatal
      }
    })();

    return NextResponse.json({
      success: true,
      data: {
        ...fallback,
        ...result,
        streak: nextStreak ?? streak,
        momentum: momentumBefore !== undefined && momentumAfter !== undefined
          ? { before: momentumBefore, after: momentumAfter }
          : undefined,
        notSaved: !reflectionSaved || undefined,
        reflectionId: savedReflectionId,
        receipt: savedReceipt ?? undefined,
        replayed: reflectionSaved ? false : undefined,
        // Distinguish a confirmed server recomputation from the client's
        // streak fallback; only the former may be shown as earned activity.
        confirmedStreak: reflectionCreated && typeof nextStreak === "number" ? nextStreak : undefined,
        confidenceAdjustment,
        autoSignalNote,
        signalTrustNote,
        outcomeAdjusted: outcomeCheck.adjusted
          ? { from: outcomeCheck.from, to: outcomeCheck.outcome, reason: outcomeCheck.reason }
          : undefined,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Reflect action failed";
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
    }
