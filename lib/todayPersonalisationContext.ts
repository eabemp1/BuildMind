import { loadPostHogAdvice } from "@/lib/integrations/posthogAdvice";
import { loadWorkOutcomePrompt } from "@/lib/work/outcomeServer";
import { createAdminClient } from "@/lib/supabase/admin";
import { factsBlock as sharedFactsBlock, loadFacts } from "@/lib/projectFacts";
import { loadTestMode, testModeRule } from "@/lib/testMode";
import { constraintsRule, loadConstraints } from "@/lib/constraints";
import { distinctByAction, isShownTaskRow } from "@/lib/recommendationRows";
import { buildLedger, factsPromptBlock, type Ledger } from "@/lib/today/facts";
import { loopsPromptBlock, partitionLoops, type Loop } from "@/lib/today/loops";
import { radarPromptBlock } from "@/lib/radar/store";
import { assessRecovery, shownFromLog, recoveryPromptBlock, type RecoveryAssessment, type LogRow } from "@/lib/recommendationRecovery";

/** People and conversations the founder has recorded. Undefined when it cannot be read, so nothing is assumed. */
async function countKnownContacts(supabase: ReturnType<typeof createAdminClient>, userId: string): Promise<number | undefined> {
  try {
    const [talks, people] = await Promise.all([
      supabase.from("dist_conversations").select("id", { count: "exact", head: true }).eq("user_id", userId),
      supabase.from("radar_items").select("id", { count: "exact", head: true }).eq("user_id", userId).eq("type", "person"),
    ]);
    return talks.error || people.error ? undefined : (talks.count ?? 0) + (people.count ?? 0);
  } catch {
    return undefined;
  }
}

export interface TodayPersonalisationContext {
  /** Last 7 actions shown (from reflexion_learning_log), formatted for prompt injection */
  recentActionsBlock: string;
  /** Repeat history of tasks shown on Today (a task that keeps coming back is one task with many days). */
  recovery?: RecoveryAssessment;
  /** Prompt text telling the generator how to recover a stalled task ("" when nothing is stalled). */
  recoveryBlock?: string;
  /** Last 5 reflections with rich fields, formatted for prompt injection */
  recentReflectionsBlock: string;
  /** Recurring blockers extracted from reflections.blocker column */
  recurringBlockers: string[];
  /** Active (incomplete) milestone titles, max 3 */
  activeGoals: string[];
  /** Founder facts + open loops extracted from reflections (lib/today/facts.ts). Optional so older callers still type-check. */
  ledger?: Ledger;
  /** Prompt-ready text for the ledger ("" when nothing to say). */
  factsBlock?: string;
  /** Nonempty only when this project has eligible confirmed Work results. Already included in factsBlock. */
  workOutcomeBlock?: string;
  /** The founder marked this account as a test run (Settings). */
  testMode?: boolean;
  /** Follow-ups the founder asked to be reminded about that are now due. */
  dueLoops?: Loop[];
}

export async function buildTodayPersonalisationContext(
  userId: string,
  projectId: string,
): Promise<TodayPersonalisationContext> {
  const empty: TodayPersonalisationContext = {
    recentActionsBlock: "",
    recentReflectionsBlock: "",
    recurringBlockers: [],
    activeGoals: [],
    ledger: { facts: [], openLoops: [] },
    factsBlock: "",
  };

  try {
    const supabase = createAdminClient();

    // CROSS-PROJECT CONTAMINATION FIX: these two queries previously filtered
    // only by user_id, with no project_id filter at all — despite both
    // reflexion_learning_log and reflections having a project_id column
    // (reflections: supabase/migrations/20260502000000_agentic_upgrades.sql).
    // A founder with more than one project (or a Break My Startup run on a
    // separate custom idea) had every other project's tasks and reflections
    // pulled into "today's" generation — confirmed in production data where
    // a BuildMind task referenced an unrelated project by name.
    // `.or(project_id.eq.X,project_id.is.null)` keeps legacy rows written
    // before the project_id column existed (which would otherwise vanish
    // from context for every project, permanently) while excluding rows
    // known to belong to a specific *other* project.
    const [actionsResult, reflectionsResult, milestonesResult, ledgerResult, feedbackResult, loopsResult] = await Promise.allSettled([
      supabase
        .from("reflexion_learning_log")
        .select("action_shown, stage, created_at, outcome, session_id, critic_persona, prediction_source, blocked_at, blocked_reason, skipped_at, replaced_by")
        .eq("user_id", userId)
        .or(`project_id.eq.${projectId},project_id.is.null`)
        .order("created_at", { ascending: false })
        // Over-fetch: the table is shared with briefings / Break My Startup /
        // weekly reports / archetype-template rows, which are filtered out
        // below. Taking the newest 7 raw rows meant the "recent tasks" window
        // (and the mission planner's fatigue + outcome logic built on it) was
        // mostly not Today tasks at all.
        .limit(150),

      supabase
        .from("reflections")
        .select("outcome, confidence, note, what_tried, what_happened, what_learned, blocker, created_at, today_action")
        .eq("user_id", userId)
        .or(`project_id.eq.${projectId},project_id.is.null`)
        .order("created_at", { ascending: false })
        .limit(5),

      supabase
        .from("milestones")
        .select("title, status")
        .eq("project_id", projectId)
        .neq("status", "completed")
        .order("created_at", { ascending: true })
        .limit(3),

      // Wider window than the 5 shown in the prompt: facts like "I have no
      // users" were stated weeks ago and must not fall out of memory.
      supabase
        .from("reflections")
        .select("outcome, note, what_tried, what_happened, what_learned, blocker, created_at, today_action")
        .eq("user_id", userId)
        .or(`project_id.eq.${projectId},project_id.is.null`)
        .gte("created_at", new Date(Date.now() - 45 * 24 * 60 * 60 * 1000).toISOString())
        .order("created_at", { ascending: false })
        .limit(40),

      // One-tap "doesn't fit me" feedback: the strongest facts there are.
      supabase
        .from("today_feedback")
        .select("task_text, reason, note, created_at")
        .eq("user_id", userId)
        .gte("created_at", new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString())
        .order("created_at", { ascending: false })
        .limit(30),

      // Follow-ups the founder asked for; due ones are injected as a priority.
      supabase
        .from("today_loops")
        .select("id, project_id, task_text, measure, due_at, status, snooze_count, created_at")
        .eq("user_id", userId)
        .eq("status", "open")
        .order("due_at", { ascending: true })
        .limit(20),
    ]);

    const rawActions =
      actionsResult.status === "fulfilled" ? (actionsResult.value.data ?? []) : [];
    // Only tasks the founder was actually shown on Today, one entry per distinct
    // task (a task regenerated several times is still one task), newest first.
    const shownRows = rawActions.filter((r) => isShownTaskRow(r));
    // The list below collapses repeats on purpose; recovery reads the same rows BEFORE that, so a task that
    // came back on many different days is still seen as one task with a long history.
    const recovery = assessRecovery(shownFromLog(shownRows as LogRow[]));
    const actions = distinctByAction(shownRows).slice(0, 7);
    const recentActionsBlock =
      actions.length === 0
        ? ""
        : [
            "RECENT TASKS SHOWN (do NOT repeat any of these - no semantic equivalents):",
            ...actions.map((a, i) => {
              const date = new Date(a.created_at).toLocaleDateString();
              // Skipped / swapped-out tasks are tagged too: the planner must tell "did it" from "kept swapping it".
              const tag = a.outcome && a.outcome !== "pending" ? a.outcome : a.replaced_by ? "replaced" : a.skipped_at ? "skipped" : "";
              const outcomeTag = tag ? ` [${tag}]` : "";
              return `${i + 1}. ${date}: "${a.action_shown}"${outcomeTag}`;
            }),
            "-> A task is a repeat if it involves the same verb+object as any item above (e.g. 'post on LinkedIn' after 'share on LinkedIn' is a repeat). Generate something categorically different.",
          ].join("\n");

    const reflections =
      reflectionsResult.status === "fulfilled" ? (reflectionsResult.value.data ?? []) : [];

    const recurringBlockers: string[] = reflections
      .map((r) => r.blocker)
      .filter((b): b is string => Boolean(b?.trim()));

    const recentReflectionsBlock =
      reflections.length === 0
        ? ""
        : [
            "FOUNDER'S RECENT REFLECTION HISTORY (use this to make today's task a direct continuation):",
            ...reflections.map((r, i) => {
              const date = new Date(r.created_at).toLocaleDateString();
              const lines = [`[${i + 1}] ${date} - Outcome: ${r.outcome ?? "?"}, Confidence: ${r.confidence ?? "?"}/5`];
              if (r.today_action) lines.push(`  Task attempted: "${r.today_action}"`);
              if (r.what_tried) lines.push(`  What they tried: "${r.what_tried}"`);
              if (r.what_happened) lines.push(`  What happened: "${r.what_happened}"`);
              if (r.what_learned) lines.push(`  What they learned: "${r.what_learned}"`);
              if (r.blocker) lines.push(`  Blocker: "${r.blocker}"`);
              if (r.note && !r.what_tried) lines.push(`  Note: "${r.note}"`);
              return lines.join("\n");
            }),
            // FIX: this block used to end here, with no enforced instruction —
            // just the raw reflection text and a soft "use this" framing.
            // Confirmed in production: a founder explicitly wrote in
            // "What they learned" that they wanted to commit to one
            // distribution channel for a week before switching, and the
            // next several tasks scattered across five different channels
            // anyway. The content was present in the prompt; nothing told
            // the model it was binding. Mirror the same imperative pattern
            // used for recurringBlockers below.
            "-> If \"What they learned\" states a specific strategy, channel, or focus decision (e.g. \"stick to LinkedIn until I hit 10 signups before trying Reddit\"), today's task MUST follow that decision — do not switch channel, platform, or approach unless the founder's own reflection says they're done with it or it failed.",
          ].join("\n");

    const milestones =
      milestonesResult.status === "fulfilled" ? (milestonesResult.value.data ?? []) : [];
    const activeGoals = milestones.map((m) => m.title);

    const ledgerRows = ledgerResult.status === "fulfilled" ? (ledgerResult.value.data ?? []) : [];
    const feedbackRows = feedbackResult.status === "fulfilled" && !feedbackResult.value.error ? (feedbackResult.value.data ?? []) : [];
    const knownContacts = await countKnownContacts(supabase, userId);
    const ledger = buildLedger(ledgerRows, { feedback: feedbackRows as import("@/lib/today/facts").FeedbackRow[], knownContacts });
    const loopRows = loopsResult.status === "fulfilled" && !loopsResult.value.error ? ((loopsResult.value.data ?? []) as Loop[]) : [];
    const { due: dueLoops } = partitionLoops(loopRows);
    const radarBlock = await radarPromptBlock(supabase, userId, projectId).catch(() => "");
    const testMode = await loadTestMode(supabase, userId);
    const posthogBlock = testMode ? "" : await loadPostHogAdvice(supabase, userId, projectId);
    const limitsBlock = [constraintsRule(await loadConstraints(supabase, userId)), testModeRule(testMode), sharedFactsBlock(await loadFacts(supabase, userId, projectId)), posthogBlock].filter(Boolean).join("\n\n");
    const workOutcomeBlock = testMode ? "" : await loadWorkOutcomePrompt(supabase, userId, projectId);
    const factsBlock = [factsPromptBlock(ledger), loopsPromptBlock(dueLoops), radarBlock, limitsBlock, workOutcomeBlock].filter(Boolean).join("\n\n");

    return {
      recentActionsBlock,
      recovery,
      recoveryBlock: recoveryPromptBlock(recovery),
      recentReflectionsBlock,
      recurringBlockers,
      activeGoals,
      ledger,
      factsBlock,
      workOutcomeBlock,
      testMode,
      dueLoops,
    };
  } catch {
    return empty;
  }
}
