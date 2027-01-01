import { buildSwapOptions } from "@/lib/today/swap";
import { isStaleOpenTask, completionTime } from "@/lib/staleTasks";
import { stateNote, isClockCapacityReason, type FounderState as CapacityState } from "@/lib/founderState";
import { buildExecutionSignature, type ExecutionSignature, type TaskRecord } from "@/lib/outcomeCorrelation";
import { buildTemporalProfile, type SessionEvent, type TemporalProfile } from "@/lib/temporalPatterns";
import { sanitizeAvoidanceZones } from "@/lib/avoidanceSanitize";
import { isTodayRecommendation, isShownTaskRow, isRealTaskTitle, distinctByAction } from "@/lib/recommendationRows";
import { isExternalWork, showsUserEvidence, isRevenueWork, focusAreaOf } from "@/lib/taxonomy/workSignals";
import { splitMilestones, tasksInPlay, milestonePhase } from "@/lib/milestoneScope";
import { resolveStrengthsAndAvoidance } from "@/lib/founderPatterns";
import { deriveLearnedPatterns, type LearnedPatterns, type LearningLogRow } from "@/lib/learning";
import { classifyArchetypeObservation, type ArchetypeObservation } from "@/lib/learningLoop";
import { logError } from "@/lib/server/logger";
import { buildTemporalComparison } from "@/lib/temporalCoherence";
import { agentCandidateTemplates, agentRankingBoost, loadAgentEvidence, type AgentEvidenceItem, type AgentTodayEvidence } from "@/lib/agentToToday";
import { buildCofounderJudgment } from "@/lib/cofounderJudgment";
import { computeMomentumTrendFromDelta, type MomentumTrendDirection } from "@/lib/momentum";
import { effectiveStreak, daysSinceActive } from "@/lib/streak";
import { BLOCKER_RECOVERY_ID, latestReportedBlocker, type ReportedBlockerRecovery } from "@/lib/today/reportedBlocker";

type SupabaseLike = {
  from: (table: string) => any;
};

export type IntelligenceSignalType =
  | "GOAL_SLIPPAGE"
  | "BEHAVIOR_STRATEGY_CONTRADICTION"
  | "REPEATED_AVOIDANCE"
  | "EVIDENCE_GAP"
  | "ASSUMPTION_DECAY"
  | "EXECUTION_DEGRADATION"
  | "BUSYWORK_PATTERN"
  | "RECOMMENDATION_REJECTION_PATTERN"
  | "RECOMMENDATION_BLOCKED_PATTERN"
  | "MOMENTUM_CHANGE"
  | "FOUNDER_BEHAVIOR_CHANGE"
  | "LOW_CAPACITY";

export type SignalSeverity = "low" | "medium" | "high" | "critical";

export interface SignalEvidence {
  source: string;
  detail: string;
  count?: number;
  window?: string;
  /** Present only when the underlying source row is available. */
  record_id?: string;
  field?: string;
  observed_at?: string;
  /** A fact, never an interpretation. Kept alongside `detail` for compatibility. */
  fact?: string;
  value?: string | number | boolean | null;
}

export interface IntelligenceSignal {
  /** Deterministic identity for the same currently-observed condition. */
  id: string;
  type: IntelligenceSignalType;
  severity: SignalSeverity;
  confidence: number;
  title: string;
  summary: string;
  evidence: SignalEvidence[];
  detected_at: string;
  expires_at?: string;
  affected_goal?: string | null;
  affected_assumption?: string | null;
  recommended_response: string;
  /**
   * `confidence` is how sure BuildMind is that the OBSERVATION happened. For signals
   * that interpret behaviour (avoidance, behaviour change) this is how sure it is about
   * the MEANING, which is always lower, and the other readings are listed.
   */
  interpretation_confidence?: number;
  alternative_explanations?: string[];
  coverage: { task_events: number; reflections: number; activity_events: number; recommendation_outcomes: number };
  observation_count: number;
  limitations: string[];
  lifecycle: "active" | "acknowledged" | "resolved" | "expired";
}

/**
 * Read-only execution projection. This deliberately composes existing rows;
 * it is not another mutable founder-state store.
 */
export interface FounderExecutionState {
  as_of: string;
  scope: { user_id?: string; project_id?: string | null };
  commitments: { active_milestone_id?: string | null; active_milestone?: string | null; overdue_tasks: number; pending_tasks: number };
  execution: {
    completed_actions_7d: number;
    completed_tasks_7d: number;
    task_velocity_7d: number | null;
    milestone_velocity_30d: number | null;
    repeated_postponements: number;
    stall_days: number | null;
    inactivity_days: number | null;
    focus_distribution: Array<{ category: string; count: number }>;
  };
  alignment: { stated_priority?: string | null; observed_priority?: string | null; confidence: number };
  // "up"/"down"/"flat"/"unknown" — matches lib/scorecard.ts's vocabulary
  // exactly, because both now compute this via the same function
  // (lib/momentum.ts's computeMomentumTrendFromDelta) instead of two
  // independently-thresholded calculations. See that function's comment
  // for what used to diverge.
  momentum: { score?: number | null; trend: MomentumTrendDirection; delta?: number | null; streak_days?: number | null };
  coverage: IntelligenceSignal["coverage"];
}

export interface FounderState {
  strengths: string[];
  avoidance_patterns: string[];
  execution_patterns: string[];
  operating_windows: string[];
  recommendation_acceptance: string[];
  recommendation_rejection: string[];
  /** Areas that look like both a strength and an avoidance and cannot yet be told apart. */
  mixed_patterns?: string[];
  /** Per-category task counts behind the strengths and avoidances (completed of total). */
  pattern_stats?: Array<{ label: string; completed: number; total: number }>;
  behavioral_trends: string[];
  confidence: number;
  recent_changes: string[];
  corrections: Array<{ belief: string; correction: string; evidence?: string; created_at?: string; belief_key?: string; weight?: number; verified?: boolean; score?: number; snapshot?: { completed: number; total: number } }>;
}

export interface StartupState {
  current_goal: string | null;
  active_milestones: string[];
  stalled_milestones: string[];
  current_projects: string[];
  evidence: string[];
  assumptions: string[];
  risks: string[];
  metrics: Record<string, number | string | null>;
  strategic_priorities: string[];
  recent_changes: string[];
}

export interface StrategyState {
  stated_priorities: string[];
  observed_priorities: string[];
  contradictions: string[];
  strategic_drift: string[];
  priority_confidence: number;
}

export interface ExecutionState {
  completed_actions: string[];
  skipped_actions: string[];
  delayed_actions: string[];
  repeated_actions: string[];
  outcome_quality: string[];
  execution_velocity: number;
}

export interface TemporalCoherenceState {
  today_changes: string[];
  week_changes: string[];
  week_over_week_changes: string[];
  increasing_behaviors: string[];
  decreasing_behaviors: string[];
  strengthening_patterns: string[];
  weakening_patterns: string[];
}

export interface DecisionCandidate {
  id: string;
  action: string;
  rationale: string;
  expected_evidence: string;
  scores: {
    impact: number;
    urgency: number;
    goal_relevance: number;
    evidence_value: number;
    founder_fit: number;
    execution_probability: number;
    opportunity_cost: number;
    repetition_penalty: number;
    behavioral_correction: number;
    risk_reduction: number;
    /** How sure BuildMind is that the signals behind this candidate are real (not whether the action will work). */
    confidence: number;
    /** Chance this kind of action works for THIS founder, from their own resolved history. */
    predicted_success?: number;
    /** How many resolved outcomes that estimate rests on. */
    predicted_success_n?: number;
    /** Points removed because this kind of action has repeatedly failed for this founder. */
    intervention_penalty?: number;
    total: number;
  };
  supporting_signals: IntelligenceSignalType[];
  why_it_beats_alternatives: string;
  /** Set when the task comes from a reviewed Agent crew finding: what it rests on, shown to the founder. */
  evidence?: AgentEvidenceItem;
}

type DecisionCacheScope = { user_id: string; project_id: string };

function sameDecisionCacheScope(a: DecisionCacheScope | undefined, b: DecisionCacheScope | undefined): boolean {
  return Boolean(a && b && a.user_id === b.user_id && a.project_id === b.project_id);
}

export interface DecisionState {
  /** Cached rankings are safe to reuse only for this verified project. */
  cache_scope?: DecisionCacheScope;
  candidates: DecisionCandidate[];
  top_candidate: DecisionCandidate | null;
  decision_basis: string[];
  /** Capacity level this decision was ranked for; a cached decision is only reused at the same level. */
  state_level?: string;
  /** Fingerprint of the Agent findings this decision used; a cached decision with a different one is rebuilt. */
  agent_key?: string;
  /** Recent owner-scoped reflection that shaped the ranking. */
  recovery_key?: string;
}

export interface FounderIntelligenceState {
  execution_state: FounderExecutionState;
  founder: FounderState;
  startup: StartupState;
  strategy: StrategyState;
  execution: ExecutionState;
  temporal: TemporalCoherenceState;
  signals: IntelligenceSignal[];
  decision: DecisionState;
  /**
   * Per-archetype (candidate.id) success/failure counts from this founder's
   * own resolved Founder Intelligence predictions (lib/learningLoop.ts).
   * Read by scoreCandidate() as the Beta posterior for Thompson Sampling —
   * this is what makes candidate ranking learn from THIS founder specifically
   * instead of using the same fixed weights for everyone. Empty for a new
   * founder with no resolved predictions yet, which is the correct cold-start
   * state: scoreCandidate() falls back to Beta(1,1) — a neutral prior, not a
   * penalty — so ranking behaves exactly as it did before this existed.
   */
  archetype_stats: Record<string, { successes: number; failures: number; recent_successes: number; recent_failures: number }>;
  /** How the founder is doing right now. Absent when nothing is known. */
  capacity?: CapacityState | null;
  /** Reviewed Agent crew findings that can steer Today. */
  agent_evidence?: AgentTodayEvidence | null;
  reported_blocker?: ReportedBlockerRecovery | null;
  source_summary: {
    reflections: number;
    learning_logs: number;
    activity_events: number;
    milestones: number;
    tasks: number;
    action_logs: number;
  };
  generated_at: string;
}

export interface FounderIntelligenceInput {
  userId?: string;
  projectId?: string | null;
  founderContext?: Record<string, any> | null;
  founderMemory?: Record<string, any> | null;
  project?: Record<string, any> | null;
  milestones?: Array<Record<string, any>>;
  tasks?: Array<Record<string, any>>;
  reflections?: Array<Record<string, any>>;
  learningLogs?: LearningLogRow[];
  activityEvents?: SessionEvent[];
  actionLogs?: Array<Record<string, any>>;
  now?: Date;
  /** Read-only reporting must not seed the Today decision cache. */
  writeDecisionCache?: boolean;
  /** Reviewed Agent crew findings (see lib/agentToToday.ts). */
  agentEvidence?: AgentTodayEvidence | null;
  /** FIX (task-repeat bug): a task the founder just explicitly rejected
   *  (e.g. via "Replace this task") to exclude from candidate ranking.
   *  Without this, buildDecisionState()'s candidate pool is a small fixed
   *  set keyed purely off which signal types are active — since signals
   *  barely change within the few seconds around a replace click, the
   *  exact same candidate would win the ranking again every time. See
   *  buildDecisionState() below for where this is actually applied. */
  excludeAction?: string;
  /**
   * One decision authority, not N independent generators: if present and
   * dated today, buildFounderIntelligenceState() uses this DecisionState
   * as-is instead of calling buildDecisionState() (which would draw a new
   * Thompson Sampling sample and could land on a different top candidate
   * purely from sampling variance, not from anything actually changing
   * about the founder's situation). Ignored when excludeAction is set —
   * an explicit "give me something else" should always compute fresh.
   */
  cachedDecision?: { decision: DecisionState; date: string } | null;
  /** How the founder is doing right now (lib/founderState.ts). Shapes ranking and the signals. */
  founderState?: CapacityState | null;
}

const EXTERNAL_KEYWORDS = /\b(user|customer|interview|feedback|talked|called|met|spoke|revenue|sale|paid|pricing|launch|publish|post|pitch|email|reach out|dm|contact)\b/i;
const REVENUE_KEYWORDS = /\b(revenue|sale|paid|pricing|price|charge|payment|mrr|arr|invoice|subscription|upsell|close)\b/i;
const USER_EVIDENCE_KEYWORDS = /\b(user|customer|interview|feedback|talked|called|met|spoke|reply|response|commitment|preorder|paid|payment|signed up|signup)\b/i;

function clampScore(n: number): number {
  return Math.max(0, Math.min(100, Math.round(n)));
}

function confidenceFromCounts(count: number, reliableAt: number): number {
  return Math.max(0.2, Math.min(0.95, count / reliableAt));
}

/** Ends a sentence once: no "..", no doubled stops from text that already ended in one. */
function endSentence(text: string): string {
  const t = String(text).trim().replace(/\s+/g, " ");
  return /[.!?…]$/.test(t) ? t : `${t}.`;
}

/** Collapses accidental ".." (but keeps a real ellipsis). */
function tidyStops(text: string): string {
  return String(text).replace(/([^.])\.{2}(?!\.)/g, "$1.");
}

/** Same fact worded two ways ("1/2 reflected actions completed" twice) is one change. */
function dedupeChanges(lines: string[]): string[] {
  const topic = (l: string) =>
    /reflected action/i.test(l) ? "reflected"
    : /external-evidence/i.test(l) ? "external"
    : /recommendation rejection|rejected or ignored/i.test(l) ? "rejection"
    : /recommendation completion/i.test(l) ? "completion"
    : l;
  const seen = new Set<string>();
  return lines.filter((l) => { const k = topic(l); if (seen.has(k)) return false; seen.add(k); return true; });
}

function unique(values: Array<string | null | undefined>, limit = 8): string[] {
  return [...new Set(values.map((v) => String(v ?? "").trim()).filter(Boolean))].slice(0, limit);
}

function daysBetween(now: Date, iso?: string | null): number {
  if (!iso) return 999;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 999;
  return Math.floor((now.getTime() - d.getTime()) / 86_400_000);
}

function recentWithin<T extends Record<string, any>>(rows: T[], now: Date, days: number, field = "created_at"): T[] {
  const cutoff = now.getTime() - days * 86_400_000;
  return rows.filter((r) => {
    const raw = r[field] ?? r.occurred_at ?? r.updated_at;
    const t = raw ? new Date(raw).getTime() : 0;
    return t >= cutoff;
  });
}

function recencyWeight(now: Date, iso?: string | null, halfLifeDays = 21): number {
  const age = daysBetween(now, iso);
  if (age <= 0) return 1;
  if (age >= 365) return 0.05;
  return Math.max(0.05, Math.pow(0.5, age / halfLifeDays));
}

function weightedCompletedEvidence(reflections: Array<Record<string, any>>, now: Date): number {
  return reflections.reduce((sum, r) => {
    const completed = r.outcome === "completed" || r.outcome === "done";
    if (!completed) return sum;
    const hasEvidence = showsUserEvidence({ task: r.today_action, note: r.note, happened: r.what_happened, learned: r.what_learned });
    return hasEvidence ? sum + recencyWeight(now, r.created_at, 14) : sum;
  }, 0);
}

function stableSignalId(type: IntelligenceSignalType, affectedGoal: string | null | undefined): string {
  const scope = String(affectedGoal ?? "founder").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "") || "founder";
  return `fei:${type.toLowerCase()}:${scope}`;
}

function signal(params: Omit<IntelligenceSignal, "detected_at" | "id" | "coverage" | "observation_count" | "limitations" | "lifecycle"> & { now: Date; stable_id?: string; coverage?: IntelligenceSignal["coverage"]; observation_count?: number; limitations?: string[] }): IntelligenceSignal {
  return {
    ...params,
    id: params.stable_id ?? stableSignalId(params.type, params.affected_goal),
    detected_at: params.now.toISOString(),
    coverage: params.coverage ?? { task_events: 0, reflections: 0, activity_events: 0, recommendation_outcomes: 0 },
    observation_count: params.observation_count ?? params.evidence.reduce((total, item) => total + (item.count ?? 1), 0),
    limitations: params.limitations ?? [],
    lifecycle: "active",
  };
}

function stagePriority(stage: string): string {
  const s = stage.toLowerCase();
  if (s.includes("revenue")) return "close or expand paid usage";
  if (s.includes("growth")) return "retain users while growing a repeatable channel";
  if (s.includes("launch")) return "drive qualified users through one repeatable channel";
  if (s.includes("mvp")) return "ship to real users and observe usage";
  if (s.includes("validation")) return "collect commitment evidence from target users";
  return "validate the core problem with real people";
}

function actionCategory(text: string): string {
  return focusAreaOf(text);
}

export function deriveTemporalCoherence(input: FounderIntelligenceInput): TemporalCoherenceState {
  const now = input.now ?? new Date();
  const comparison = buildTemporalComparison({ ...input, stage: String(input.project?.startup_stage ?? input.founderContext?.current_stage ?? "") || undefined });
  const reflections = input.reflections ?? [];
  const learningLogs = input.learningLogs ?? [];
  const actions = input.actionLogs ?? [];
  const thisWeekReflections = recentWithin(reflections, now, 7);
  const lastWeekReflections = reflections.filter((r) => {
    const age = daysBetween(now, r.created_at);
    return age >= 7 && age < 14;
  });
  const thisWeekCompleted = thisWeekReflections.filter((r) => r.outcome === "completed" || r.outcome === "done").length;
  const lastWeekCompleted = lastWeekReflections.filter((r) => r.outcome === "completed" || r.outcome === "done").length;
  const thisWeekLogs = recentWithin(learningLogs, now, 7);
  const lastWeekLogs = learningLogs.filter((r) => {
    const age = daysBetween(now, r.created_at);
    return age >= 7 && age < 14;
  });
  // Only COMPLETED external work counts. Counting attempts (blocked, skipped) made the
  // model say "external evidence seeking increasing" while also saying no external
  // evidence existed.
  const isDone = (r: Record<string, any>) => r.outcome === "completed" || r.outcome === "done";
  const thisWeekExternal = thisWeekReflections.filter((r) => isDone(r) && isExternalWork(String(r.today_action ?? r.note ?? ""))).length;
  const lastWeekExternal = lastWeekReflections.filter((r) => isDone(r) && isExternalWork(String(r.today_action ?? r.note ?? ""))).length;
  const today = recentWithin([...reflections, ...actions], now, 1);

  const week_changes: string[] = [];
  if (thisWeekReflections.length || lastWeekReflections.length) {
    week_changes.push(`Completed ${thisWeekCompleted}/${thisWeekReflections.length} reflected actions this week vs ${lastWeekCompleted}/${lastWeekReflections.length} last week.`);
  }
  if (thisWeekExternal !== lastWeekExternal) {
    week_changes.push(`Completed external-evidence actions moved from ${lastWeekExternal} last week to ${thisWeekExternal} this week.`);
  }
  if (thisWeekLogs.length || lastWeekLogs.length) {
    const rejectedNow = distinctByAction(thisWeekLogs.filter((r) => isShownTaskRow(r) && (r.outcome === "overridden" || r.outcome === "ignored"))).length;
    const rejectedBefore = distinctByAction(lastWeekLogs.filter((r) => isShownTaskRow(r) && (r.outcome === "overridden" || r.outcome === "ignored"))).length;
    week_changes.push(`Recommendation rejection moved from ${rejectedBefore} last week to ${rejectedNow} this week.`);
  }

  return {
    today_changes: unique([...comparison.changed_today, ...(today.length ? [`${today.length} founder activity/reflection events recorded today.`] : [])], 6),
    week_changes: unique(dedupeChanges([...week_changes, ...comparison.changed_this_week, ...comparison.since_last_decision]), 8),
    week_over_week_changes: unique(dedupeChanges([...week_changes, ...comparison.week_over_week]), 8),
    increasing_behaviors: unique([...comparison.increasing, ...(thisWeekExternal > lastWeekExternal ? ["external evidence seeking"] : [])], 5),
    decreasing_behaviors: unique([...comparison.decreasing, ...(thisWeekExternal < lastWeekExternal ? ["external evidence seeking"] : [])], 5),
    strengthening_patterns: unique([
      ...(thisWeekCompleted < lastWeekCompleted ? ["execution slowdown"] : []),
      comparison.recommendation_effectiveness.trend === "down" ? "recommendation effectiveness decay" : null,
    ], 5),
    weakening_patterns: unique([
      ...(thisWeekCompleted > lastWeekCompleted ? ["execution slowdown"] : []),
      comparison.recommendation_effectiveness.trend === "up" ? "recommendation effectiveness decay" : null,
    ], 5),
  };
}

export function deriveIntelligenceSignals(params: {
  input: FounderIntelligenceInput;
  executionSignature: ExecutionSignature;
  temporalProfile: TemporalProfile;
  learnedPatterns: LearnedPatterns;
  temporal: TemporalCoherenceState;
}): IntelligenceSignal[] {
  const { input, executionSignature, temporalProfile, learnedPatterns, temporal } = params;
  const now = input.now ?? new Date();
  const founderContext = input.founderContext ?? {};
  const project = input.project ?? {};
  const reflections = input.reflections ?? [];
  const learningLogs = input.learningLogs ?? [];
  const milestones = input.milestones ?? [];
  const tasks = input.tasks ?? [];
  // FIX: GOAL_SLIPPAGE's relevantActivity lookup below referenced
  // `activityEvents` without ever deriving it in this function's scope —
  // it's only pulled from `input.activityEvents` in the outer caller
  // (see the identical `input.activityEvents ?? []` pattern used there).
  // Same optional/empty-array fallback as everywhere else this field is read.
  const activityEvents = input.activityEvents ?? [];
  const signals: IntelligenceSignal[] = [];
  const stage = String(project.startup_stage ?? founderContext.current_stage ?? "Idea");
  const scoped = splitMilestones(milestones, stage);
  const activeMilestone = scoped.inPlay[0] ?? null;

  const avoidance = unique([
    ...sanitizeAvoidanceZones(founderContext.avoidance_zones),
    ...sanitizeAvoidanceZones(input.founderMemory?.avoidance_zones),
    ...executionSignature.avoidanceZones.map((z) => String(z.category)),
    ...learnedPatterns.avoided_action_types,
  ], 6);
  // Worry chips picked at onboarding are written into avoidance_zones. They are what the founder SAID, not what they did,
  // so a pattern is only reported when behaviour backs it: tasks in that area left undone, or learned avoided action types.
  const observedAvoidance = executionSignature.avoidanceZones.length + learnedPatterns.avoided_action_types.length;
  if (avoidance.length > 0 && observedAvoidance > 0) {
    const avoidanceObserved = confidenceFromCounts(avoidance.length + executionSignature.avoidanceZones.length, 5);
    signals.push(signal({
      now,
      type: "REPEATED_AVOIDANCE",
      severity: avoidance.length >= 3 ? "high" : "medium",
      confidence: avoidanceObserved,
      title: "Repeated avoidance pattern detected",
      summary: `BuildMind currently sees avoidance around ${avoidance.slice(0, 3).join(", ")}.`,
      evidence: [
        { source: "founder_context/founder_memory", detail: avoidance.join(", "), count: avoidance.length },
        ...executionSignature.avoidanceZones.slice(0, 2).map((z) => ({ source: "execution_signature", detail: `${z.category}: ${Math.round(z.completionRate * 100)}% completion`, count: z.totalTasks })),
      ],
      affected_goal: activeMilestone?.title ?? null,
      recommended_response: "Prefer a smaller direct exposure to the avoided work rather than routing around it entirely.",
      interpretation_confidence: Math.round(Math.max(0.3, Math.min(0.7, avoidanceObserved - 0.15)) * 100) / 100,
      alternative_explanations: [
        "The tasks were badly matched to the goal or the moment",
        "The tasks were too big or too vague to start",
        "The founder disagrees with the strategy behind them",
        "More attractive work (building) is winning the time",
      ],
    }));
  }

  const thisWeek = recentWithin(reflections, now, 7);
  const completedThisWeek = thisWeek.filter((r) => r.outcome === "completed" || r.outcome === "done");
  const externalThisWeek = completedThisWeek.filter((r) => isExternalWork(String(r.today_action ?? r.note ?? "")));
  if (completedThisWeek.length >= 3 && externalThisWeek.length === 0) {
    signals.push(signal({
      now,
      type: "BUSYWORK_PATTERN",
      severity: "high",
      confidence: confidenceFromCounts(completedThisWeek.length, 5),
      title: "Busywork pattern",
      summary: `${completedThisWeek.length} completed actions this week, but none visibly touched users, revenue, launch, or distribution.`,
      evidence: completedThisWeek.slice(0, 5).map((r) => ({ source: "reflections", detail: String(r.today_action ?? r.note ?? "completed action") })),
      affected_goal: activeMilestone?.title ?? null,
      recommended_response: "Move the next action toward external evidence or revenue signal instead of internal progress.",
    }));
  }

  // Fix: only count reflections that both keyword-match user/customer evidence
  // AND were actually completed (not blocked/abandoned). A blocked attempt to
  // interview users looks like evidence text but produces zero real signal.
  const evidenceRows = recentWithin(reflections, now, 14).filter((r) => {
    const completed = r.outcome === "completed" || r.outcome === "done";
    if (!completed) return false;
    return showsUserEvidence({ task: r.today_action, note: r.note, happened: r.what_happened, learned: r.what_learned });
  });
  if (evidenceRows.length === 0) {
    signals.push(signal({
      now,
      type: "EVIDENCE_GAP",
      severity: stage.toLowerCase().includes("idea") || stage.toLowerCase().includes("validation") ? "critical" : "high",
      confidence: reflections.length >= 3 ? 0.8 : 0.55,
      title: "No recent external evidence",
      summary: "No completed user/customer/revenue actions were detected in the last 14 days. Blocked attempts don't count.",
      evidence: [{ source: "reflections", detail: "No completed reflection in the last 14 days contained confirmed user/customer/revenue evidence.", window: "14 days" }],
      affected_goal: activeMilestone?.title ?? null,
      affected_assumption: project.problem ? `Problem is painful for ${project.target_users ?? "target users"}` : null,
      recommended_response: "Prioritize one action that produces external evidence today.",
    }));
  }

  // Upcoming-stage milestones (e.g. Growth while the project is on Launch) have not
  // started, so being "untouched for 61 days" is not slippage.
  const activeForSlippage = scoped.inPlay.find((m) => Boolean(m.id)) ?? null;
  if (activeForSlippage) {
    const milestoneId = String(activeForSlippage.id);
    const lastMovementAt = activeForSlippage.updated_at ?? activeForSlippage.created_at ?? null;
    const stallDays = lastMovementAt ? daysBetween(now, lastMovementAt) : null;
    const linkedTasks = tasks.filter((task) => String(task.milestone_id ?? "") === milestoneId);
    const relevantActivity = activityEvents.filter((event) => {
      const metadata = (event as Record<string, any>).metadata ?? {};
      return String(metadata.milestoneId ?? metadata.milestone_id ?? "") === milestoneId;
    });
    const recentMovement = [
      ...linkedTasks.filter((task) => task.is_completed && daysBetween(now, task.updated_at ?? task.completed_at ?? task.created_at) < 7),
      ...relevantActivity.filter((event) => daysBetween(now, event.occurred_at) < 7),
    ];
    // Two linked task/activity observations establish that this is an active
    // commitment. A stale timestamp alone is not enough to diagnose slippage.
    const observationCount = linkedTasks.length + relevantActivity.length;
    if (stallDays !== null && stallDays >= 7 && observationCount >= 2 && recentMovement.length === 0) {
      const limitations = [
        !activityEvents.length ? "No activity events were available; the conclusion relies on linked milestone and task records." : null,
        !linkedTasks.length ? "No task rows were linked to this milestone." : null,
      ].filter((item): item is string => Boolean(item));
      signals.push(signal({
        now,
        stable_id: `GOAL_SLIPPAGE:${input.projectId ?? project.id ?? "unknown"}:${milestoneId}`,
        type: "GOAL_SLIPPAGE",
        severity: stallDays >= 14 ? "high" : "medium",
        confidence: confidenceFromCounts(observationCount, 5),
        title: "Goal slippage",
        summary: `${activeForSlippage.title} has had no recorded movement for ${stallDays} days despite ${observationCount} linked execution observations. This may indicate goal slippage.`,
        evidence: [
          {
            source: "milestone", record_id: milestoneId, field: "updated_at", observed_at: lastMovementAt,
            fact: `${activeForSlippage.title} has no recorded milestone update for ${stallDays} days.`,
            detail: `${activeForSlippage.title} last updated ${stallDays} days ago`, value: stallDays, window: "7 days",
          },
          ...linkedTasks.slice(0, 4).map((task) => ({
            source: "task", record_id: task.id ? String(task.id) : undefined, field: "milestone_id", observed_at: task.updated_at ?? task.created_at,
            fact: `Task is linked to ${activeForSlippage.title}: ${endSentence(String(task.title ?? "untitled task"))}`,
            detail: `Linked task: ${String(task.title ?? "untitled task")}`, value: task.is_completed ?? null, window: "7 days",
          })),
          ...relevantActivity.slice(0, 3).map((event) => ({
            source: "activity", field: "event_type", observed_at: event.occurred_at,
            fact: `Recorded milestone activity: ${String(event.event_type ?? "activity")}.`,
            detail: `Milestone activity: ${String(event.event_type ?? "activity")}`, window: "7 days",
          })),
        ],
        affected_goal: String(activeForSlippage.title ?? "") || null,
        recommended_response: "Pick one action that directly advances or revalidates this milestone and record the result.",
        observation_count: observationCount,
        limitations,
      }));
    }
  }

  const priority = stagePriority(stage);
  const observedCategories = completedThisWeek.map((r) => actionCategory(String(r.today_action ?? r.note ?? "")));
  const externalObserved = observedCategories.filter((c) => c === "customer evidence" || c === "revenue" || c === "distribution").length;
  if ((stage.toLowerCase().includes("validation") || stage.toLowerCase().includes("revenue") || stage.toLowerCase().includes("launch")) && completedThisWeek.length >= 3 && externalObserved === 0) {
    signals.push(signal({
      now,
      type: "BEHAVIOR_STRATEGY_CONTRADICTION",
      severity: "high",
      confidence: 0.75,
      title: "Behavior contradicts stated strategy",
      summary: `Stated stage priority is to ${priority}, but completed work this week appears internal.`,
      evidence: completedThisWeek.slice(0, 4).map((r) => ({ source: "reflections", detail: String(r.today_action ?? r.note ?? "completed action") })),
      affected_goal: activeMilestone?.title ?? null,
      recommended_response: "Choose a task that makes the stated strategy observable in behavior today.",
    }));
  }

  // Only AI tasks the founder was shown on Today. Archetype template rows
  // (prediction_source = founder_intelligence) are resolved by reflections, not
  // by the founder rejecting them, so they must not double-count as rejections.
  const rejected = distinctByAction(learningLogs.filter((r) => isShownTaskRow(r) && (r.outcome === "overridden" || r.outcome === "ignored")));
  if (learnedPatterns.patterns_reliable && rejected.length >= 3) {
    signals.push(signal({
      now,
      type: "RECOMMENDATION_REJECTION_PATTERN",
      severity: rejected.length >= 5 ? "high" : "medium",
      confidence: Math.min(0.9, learnedPatterns.total_logged / 12),
      title: "Recommendation rejection pattern",
      summary: `The founder has rejected or ignored ${rejected.length} distinct recent recommendation${rejected.length === 1 ? "" : "s"}; avoided types: ${learnedPatterns.avoided_action_types.join(", ") || "not yet specific"}.`,
      evidence: rejected.slice(0, 3).map((r) => ({ source: "reflexion_learning_log", detail: `${r.action_shown} → ${r.outcome}` })),
      recommended_response: "Reduce friction or change channel/type while preserving the strategic goal.",
    }));
  }

  if (learnedPatterns.patterns_reliable && (learnedPatterns.blocked_count ?? 0) >= 2) {
    const blockedRows = learningLogs.filter((r) => isShownTaskRow(r) && r.outcome === "partial" && Boolean((r as { blocked_at?: string | null }).blocked_at));
    signals.push(signal({
      now,
      type: "RECOMMENDATION_BLOCKED_PATTERN",
      severity: (learnedPatterns.blocked_count ?? 0) >= 4 ? "high" : "medium",
      confidence: Math.min(0.85, learnedPatterns.total_logged / 12),
      title: "Recommendations keep getting blocked",
      summary: `${learnedPatterns.blocked_count} recent recommendations were marked blocked, not rejected${(learnedPatterns.blocked_action_types ?? []).length ? `; most often ${(learnedPatterns.blocked_action_types ?? []).join(", ")}` : ""}. The tasks were accepted; something stopped them.`,
      evidence: blockedRows.slice(0, 3).map((r) => ({ source: "reflexion_learning_log", detail: `${r.action_shown} → blocked` })),
      recommended_response: "Shrink the task to a first step that needs nothing external, or name and clear the blocker before assigning more of the same kind.",
    }));
  }

  const momentum = Number(founderContext.momentum_score ?? 50);
  const lastWeekMomentum = founderContext.momentum_last_week == null ? null : Number(founderContext.momentum_last_week);
  if (lastWeekMomentum !== null && Math.abs(momentum - lastWeekMomentum) >= 10) {
    signals.push(signal({
      now,
      type: "MOMENTUM_CHANGE",
      severity: momentum < lastWeekMomentum ? "high" : "medium",
      // One score moving is a measurement, not proof the founder's state changed.
      // It is trusted more only when real behaviour moved the same way.
      confidence: (momentum > lastWeekMomentum ? temporal.increasing_behaviors.length > 0 : temporal.decreasing_behaviors.length > 0) ? 0.8 : 0.55,
      title: momentum < lastWeekMomentum ? "Momentum score dropped" : "Momentum score rose",
      summary: `Momentum score moved from ${lastWeekMomentum} to ${momentum}${(momentum > lastWeekMomentum ? temporal.increasing_behaviors.length > 0 : temporal.decreasing_behaviors.length > 0) ? ", and behaviour moved the same way." : "; no matching change in completed work yet, so treat it as unconfirmed."}`,
      evidence: [{ source: "founder_context", detail: `momentum_last_week=${lastWeekMomentum}, momentum_score=${momentum}` }],
      recommended_response: momentum < lastWeekMomentum ? "Assign a smaller high-signal task to restart execution." : "Use the momentum window for a higher-leverage uncomfortable task.",
    }));
  }

  if (temporal.decreasing_behaviors.length > 0 || temporalProfile.sessionLengthTrend === "shrinking") {
    const measured = temporal.decreasing_behaviors.length > 0;
    signals.push(signal({
      now,
      type: "FOUNDER_BEHAVIOR_CHANGE",
      severity: "medium",
      confidence: measured ? 0.65 : 0.5,
      title: "Founder behavior may be changing",
      summary: measured ? `Decreasing behavior: ${temporal.decreasing_behaviors.join(", ")}.` : "Measured session length is trending shorter.",
      evidence: [
        ...(measured ? [] : [{ source: "temporal_profile", detail: "session length trend=shrinking" }]),
        ...(temporalProfile.insight ? [{ source: "temporal_profile", detail: `Related timing pattern (not a measure of session length): ${temporalProfile.insight}` }] : []),
      ],
      recommended_response: "Adjust task size/timing and explicitly test whether the old operating pattern still holds.",
      interpretation_confidence: 0.4,
      alternative_explanations: ["A different time of day rather than a shorter session", "Fewer, larger tasks", "A quiet week"],
    }));
  }

  const staleTasks = tasksInPlay(tasks, milestones, stage).filter((t) => daysBetween(now, t.updated_at ?? t.created_at ?? t.due_date) >= 14);
  if (staleTasks.length > 0 && evidenceRows.length === 0) {
    signals.push(signal({
      now,
      type: "ASSUMPTION_DECAY",
      severity: "medium",
      confidence: 0.6,
      title: "Assumption confidence is decaying",
      summary: "Open work is aging while recent external evidence is missing.",
      evidence: staleTasks.slice(0, 3).map((t) => ({ source: "tasks", detail: `${t.title} has been open/stale for ${daysBetween(now, t.updated_at ?? t.created_at ?? t.due_date)} days` })),
      affected_assumption: project.problem ? `Target users need ${project.problem}` : null,
      recommended_response: "Treat the core assumption as untrusted until today's action produces fresh evidence.",
    }));
  }

  const completionRate = thisWeek.length ? completedThisWeek.length / thisWeek.length : null;
  if (completionRate !== null && thisWeek.length >= 4 && completionRate < 0.4) {
    signals.push(signal({
      now,
      type: "EXECUTION_DEGRADATION",
      severity: "high",
      confidence: confidenceFromCounts(thisWeek.length, 7),
      title: "Execution degradation",
      summary: `Only ${Math.round(completionRate * 100)}% of reflected actions were completed this week.`,
      evidence: [{ source: "reflections", detail: `${completedThisWeek.length}/${thisWeek.length} completed`, window: "7 days" }],
      recommended_response: "Make the next action smaller, clearer, and tied to one evidence-producing outcome.",
    }));
  }

  const cap = input.founderState;
  if (cap && (cap.level === "low" || cap.level === "depleted")) {
    signals.push(signal({
      now,
      type: "LOW_CAPACITY",
      severity: cap.level === "depleted" ? "high" : "medium",
      confidence: cap.confidence,
      title: "A lighter task was selected",
      summary: "Capacity signals at task selection suggest keeping the next action manageable; current fatigue is not assumed.",
      evidence: cap.reasons.filter(r => !isClockCapacityReason(r)).map((r) => ({ source: "founder_state", detail: r })),
      recommended_response: "Keep the task important but small, easy to start and easy to finish. Hold irreversible decisions until rested.",
      interpretation_confidence: cap.source === "self" ? 0.85 : 0.5,
      alternative_explanations: cap.source === "self" ? [] : ["Late hour rather than genuine fatigue", "A hard day that doesn't affect tomorrow"],
    }));
  }

  return signals.sort((a, b) => {
    const sev = { critical: 4, high: 3, medium: 2, low: 1 } as const;
    return sev[b.severity] - sev[a.severity] || b.confidence - a.confidence;
  });
}

export function buildFounderIntelligenceState(rawInput: FounderIntelligenceInput): FounderIntelligenceState {
  // AI Coach replies and prompt fragments are not recommendations; drop them before
  // anything learns from them (see lib/recommendationRows.ts).
  const input: FounderIntelligenceInput = { ...rawInput, learningLogs: (rawInput.learningLogs ?? []).filter(isTodayRecommendation) };
  const now = input.now ?? new Date();
  const founderContext = input.founderContext ?? {};
  const founderMemory = input.founderMemory ?? {};
  const project = input.project ?? {};
  const reflections = input.reflections ?? [];
  const learningLogs = input.learningLogs ?? [];
  const activityEvents = input.activityEvents ?? [];
  const milestones = input.milestones ?? [];
  const tasks = input.tasks ?? [];
  const actionLogs = input.actionLogs ?? [];

  const temporalProfile = buildTemporalProfile(activityEvents, Number(founderContext.timezone_offset ?? 0));
  const taskRecords: TaskRecord[] = reflections.map((r) => ({
    title: String(r.today_action ?? r.note ?? ""),
    completed: r.outcome === "completed" || r.outcome === "done",
    created_at: String(r.created_at ?? now.toISOString()),
    override_reason: r.outcome === "blocked" || r.outcome === "abandoned" ? String(r.blocker ?? r.note ?? "") : null,
  }));
  const executionSignature = buildExecutionSignature(taskRecords, Number(founderContext.momentum_score ?? 50));
  const learnedPatterns = deriveLearnedPatterns(learningLogs);
  const temporal = deriveTemporalCoherence(input);
  const coverage = {
    task_events: tasks.length,
    reflections: reflections.length,
    activity_events: activityEvents.length,
    recommendation_outcomes: learningLogs.filter((row) => row.outcome && row.outcome !== "pending").length,
  };
  const signals = deriveIntelligenceSignals({ input, executionSignature, temporalProfile, learnedPatterns, temporal })
    .map((item) => ({ ...item, coverage }));
  const thisWeek = recentWithin(reflections, now, 7);
  const completedThisWeek = thisWeek.filter((r) => r.outcome === "completed" || r.outcome === "done");
  const skippedThisWeek = thisWeek.filter((r) => ["blocked", "abandoned", "skipped"].includes(String(r.outcome)));
  const stage = String(project.startup_stage ?? founderContext.current_stage ?? "Idea");
  // Milestones for stages the project has not reached are "upcoming", not active or stalled.
  const scopedMilestones = splitMilestones(milestones, stage);
  const activeMilestones = scopedMilestones.inPlay;
  const stalledMilestones = activeMilestones.filter((m) => daysBetween(now, m.updated_at ?? m.created_at) >= 7);
  // Open tasks untouched for 30+ days are history, not pending work (lib/staleTasks.ts).
  const tasksNowInPlay = tasksInPlay(tasks, milestones, stage).filter((t) => !isStaleOpenTask(t, now));
  // FIX (stale placeholder milestone bug): the roadmap seeder
  // (app/api/ai/generate-roadmap/route.ts) creates one milestone per
  // roadmap stage, titled literally "Idea", "Validation", "MVP", "Launch",
  // "Growth". A project's overall stage (project.startup_stage) can
  // advance independently via inferStage() without the founder ever
  // marking that early placeholder card "completed" — so it stays
  // `activeMilestones[0]` (oldest by created_at) forever. That meant
  // current_goal below silently resolved to the literal word "Idea" on
  // projects that had genuinely progressed to Launch/Growth, poisoning
  // every downstream decision-candidate sentence that interpolates
  // current_goal. Prefer a milestone with founder-specific content; only
  // fall back to a placeholder-titled one (then stagePriority) if nothing
  // else is active.
  const ROADMAP_STAGE_PLACEHOLDER_TITLES = new Set(["idea", "validation", "mvp", "launch", "growth", "revenue"]);
  const meaningfulActiveMilestones = activeMilestones.filter(
    (m) => !ROADMAP_STAGE_PLACEHOLDER_TITLES.has(String(m.title ?? "").trim().toLowerCase()),
  );
  const statedPriorities = unique([stagePriority(stage), ...activeMilestones.slice(0, 3).map((m) => m.title)]);
  const observedPriorities = unique(completedThisWeek.map((r) => actionCategory(String(r.today_action ?? r.note ?? ""))));
  const contradictionSignals = signals.filter((s) => s.type === "BEHAVIOR_STRATEGY_CONTRADICTION");

  const activeMilestone = meaningfulActiveMilestones[0] ?? activeMilestones[0] ?? null;
  const focusCounts = new Map<string, number>();
  for (const reflection of completedThisWeek) {
    const category = actionCategory(String(reflection.today_action ?? reflection.note ?? ""));
    focusCounts.set(category, (focusCounts.get(category) ?? 0) + 1);
  }
  const completedTaskRows7d = tasks.filter((task) => { const done = completionTime(task); return task.is_completed && done !== null && (now.getTime() - done) / 86_400_000 <= 7; });
  const taskTimestampCoverage = tasks.some((task) => Boolean(task.updated_at ?? task.completed_at ?? task.created_at));
  const milestoneTimestampCoverage = milestones.some((milestone) => Boolean(milestone.updated_at ?? milestone.created_at));
  const activeMilestoneTimestamp = activeMilestone?.updated_at ?? activeMilestone?.created_at ?? null;
  const alignmentConfidence = clampScore((activeMilestones.length ? 50 : 0) + Math.min(completedThisWeek.length, 5) * 10);
  const executionState: FounderExecutionState = {
    as_of: now.toISOString(),
    scope: { user_id: input.userId, project_id: input.projectId ?? (project.id ? String(project.id) : null) },
    commitments: {
      active_milestone_id: activeMilestone?.id ? String(activeMilestone.id) : null,
      active_milestone: activeMilestone?.title ? String(activeMilestone.title) : null,
      // The existing task contract has no due-date guarantee, so never infer overdue work from creation time.
      overdue_tasks: tasks.filter((task) => !task.is_completed && task.due_date && new Date(task.due_date).getTime() < now.getTime()).length,
      // Tasks from stages already passed (or not yet reached) are not pending work.
      pending_tasks: tasksNowInPlay.length,
    },
    execution: {
      completed_actions_7d: completedThisWeek.length,
      completed_tasks_7d: completedTaskRows7d.length,
      task_velocity_7d: taskTimestampCoverage ? completedTaskRows7d.length : null,
      milestone_velocity_30d: milestoneTimestampCoverage ? milestones.filter((milestone) => milestone.status === "completed" && daysBetween(now, milestone.updated_at ?? milestone.created_at) <= 30).length : null,
      repeated_postponements: distinctByAction(learningLogs.filter((row) => isShownTaskRow(row) && (row.outcome === "overridden" || row.outcome === "ignored"))).length,
      stall_days: activeMilestoneTimestamp ? daysBetween(now, activeMilestoneTimestamp) : null,
      inactivity_days: daysSinceActive(founderContext.last_checkin_date as string | null | undefined, typeof founderContext.days_inactive === "number" ? founderContext.days_inactive : null),
      focus_distribution: Array.from(focusCounts, ([category, count]) => ({ category, count })),
    },
    alignment: { stated_priority: statedPriorities[0] ?? null, observed_priority: observedPriorities[0] ?? null, confidence: alignmentConfidence },
    momentum: {
      score: typeof founderContext.momentum_score === "number" ? founderContext.momentum_score : null,
      trend: computeMomentumTrendFromDelta(founderContext.momentum_score, founderContext.momentum_last_week),
      delta:
        typeof founderContext.momentum_score === "number" && typeof founderContext.momentum_last_week === "number"
          ? founderContext.momentum_score - founderContext.momentum_last_week
          : null,
      streak_days: typeof founderContext.streak === "number" ? effectiveStreak(founderContext.streak, founderContext.last_checkin_date as string | null | undefined) : null,
    },
    coverage,
  };

  // Phase 11 learning loop feedback: intelligence_accuracy is written by
  // lib/learningLoop.ts after each resolved Founder Intelligence prediction.
  // It nudges FounderState.confidence and surfaces as a behavioral trend so
  // the product can visibly "get to know" the founder better over time,
  // instead of confidence being a static function of raw row counts.
  const intelligenceAccuracy = founderContext.intelligence_accuracy as { sample_size?: number; average_match_score?: number; trend?: string } | undefined;
  const accuracySampleSize = Number(intelligenceAccuracy?.sample_size ?? 0);
  const accuracyScore = Number(intelligenceAccuracy?.average_match_score ?? 0);
  const accuracyUpdatedAt = (intelligenceAccuracy as { last_updated_at?: string } | undefined)?.last_updated_at;
  const accuracyAgeDays = accuracyUpdatedAt && !Number.isNaN(new Date(accuracyUpdatedAt).getTime())
    ? Math.floor((now.getTime() - new Date(accuracyUpdatedAt).getTime()) / 86_400_000)
    : null;
  const accuracyAdjustment = accuracySampleSize >= 3 ? Math.round((accuracyScore - 0.5) * 20) : 0;
  const recentReflectionWeight = reflections.reduce((sum, r) => sum + recencyWeight(now, r.created_at, 21), 0);
  const recentActivityWeight = activityEvents.reduce((sum, a) => sum + recencyWeight(now, a.occurred_at, 14), 0);
  const evidenceWeight = weightedCompletedEvidence(reflections, now);

  const resolvedPatterns = resolveStrengthsAndAvoidance({
    strengths: [...(founderMemory.strengths ?? []), ...executionSignature.strengths.map((s) => String(s.category)), ...learnedPatterns.preferred_action_types],
    avoidance: [...sanitizeAvoidanceZones(founderContext.avoidance_zones), ...sanitizeAvoidanceZones(founderMemory.avoidance_zones), ...executionSignature.avoidanceZones.map((s) => String(s.category)), ...learnedPatterns.avoided_action_types],
    records: reflections.map((r) => ({ title: String(r.today_action ?? r.note ?? ""), completed: r.outcome === "completed" || r.outcome === "done" })),
    stats: [...executionSignature.avoidanceZones, ...executionSignature.strengths].map((c) => ({ label: String(c.category), completed: Math.round(c.completionRate * c.totalTasks), total: c.totalTasks })),
  });

  // A platform that is also in the strengths (founder posts and builds there) is not an
  // avoided platform. What they avoid on it is the action type (usually outreach).
  const platformInStrengths = (p: string) => resolvedPatterns.strengths.some((x) => x.toLowerCase().includes(String(p).toLowerCase()));
  const avoidedPlatformsOnly = learnedPatterns.avoided_platforms.filter((p) => !platformInStrengths(p));
  const platformMixed = learnedPatterns.avoided_platforms.filter(platformInStrengths)
    .map((p) => `${p}: finishes posting and building work there but ignores recommendations on it, so the avoidance is likely the action type (such as outreach), not the platform`);

  const founder: FounderState = {
    strengths: resolvedPatterns.strengths,
    avoidance_patterns: resolvedPatterns.avoidance,
    pattern_stats: [...executionSignature.avoidanceZones, ...executionSignature.strengths].map((c) => ({ label: String(c.category), completed: Math.round(c.completionRate * c.totalTasks), total: c.totalTasks })),
    mixed_patterns: [...resolvedPatterns.mixed.map((m) => `${m.label}: ${m.completed} of ${m.total} finished, not enough to call it a strength or an avoidance`), ...platformMixed],
    execution_patterns: unique([executionSignature.signatureSentence, learnedPatterns.patterns_reliable ? `Recommendation completion rate ${Math.round(learnedPatterns.completion_rate * 100)}%` : null], 5),
    operating_windows: unique([temporalProfile.peakProductivityHour != null ? `Best completion hour around ${temporalProfile.peakProductivityHour}:00` : null, temporalProfile.dropoutHour != null ? `Dropout risk around ${temporalProfile.dropoutHour}:00` : null], 4),
    recommendation_acceptance: learnedPatterns.preferred_action_types.map((t) => `Completes ${t} recommendations`),
    recommendation_rejection: unique([...learnedPatterns.avoided_action_types.filter((t) => !resolvedPatterns.strengths.some((x) => x.toLowerCase().includes(t))).map((t) => `Avoids ${String(t).replace(/_/g, " ")} recommendations`), ...avoidedPlatformsOnly.map((p) => `Avoids ${p} recommendations`)], 6),
    behavioral_trends: unique([
      ...temporal.increasing_behaviors.map((b) => `${b} increasing`),
      ...temporal.decreasing_behaviors.map((b) => `${b} decreasing`),
      accuracySampleSize >= 3 && intelligenceAccuracy?.trend === "up" ? "Founder Intelligence predictions are getting more accurate" : null,
      accuracySampleSize >= 3 && intelligenceAccuracy?.trend === "down"
        ? (accuracyAgeDays !== null && accuracyAgeDays > 21
            ? `Founder Intelligence accuracy was last measured ${accuracyAgeDays} days ago (trend then: down), so it needs fresh outcomes before it can be trusted`
            : "Founder Intelligence predictions are slipping — model may be stale")
        : null,
    ], 6),
    confidence: clampScore(
      (learnedPatterns.patterns_reliable ? 25 : 0)
      + Math.min(recentReflectionWeight, 10) * 4
      + Math.min(recentActivityWeight, 20)
      + Math.min(evidenceWeight, 5) * 3
      + accuracyAdjustment,
    ),
    recent_changes: temporal.week_changes.slice(0, 5),
    // Was slice(-5): fine for the old cosmetic "recent corrections" display,
    // too tight once lib/founderMirror.ts started matching corrections to
    // the specific belief they targeted (a founder who's corrected several
    // different beliefs could lose the older ones before they ever get
    // weighted). Widened to 20; decay in founderMirror.ts's Beta-posterior
    // weighting already handles staleness, so this doesn't need a tight cap.
    corrections: Array.isArray(founderMemory.founder_corrections)
      ? founderMemory.founder_corrections
          .slice(-20)
          .filter((item: unknown): item is { belief: string; correction: string; evidence?: string; created_at?: string; belief_key?: string; weight?: number; verified?: boolean; score?: number } =>
            Boolean(item && typeof item === "object" && "correction" in item),
          )
      : [],
  };

  const startup: StartupState = {
    current_goal: meaningfulActiveMilestones[0]?.title ?? stagePriority(stage),
    active_milestones: activeMilestones.map((m) => String(m.title)).slice(0, 5),
    stalled_milestones: stalledMilestones.map((m) => String(m.title)).slice(0, 5),
    current_projects: unique([project.name, project.title], 3),
    evidence: unique(reflections.filter((r) => {
      const completed = r.outcome === "completed" || r.outcome === "done";
      if (!completed) return false;
      return showsUserEvidence({ task: r.today_action, note: r.note, happened: r.what_happened, learned: r.what_learned });
    }).map((r) => String(r.what_learned ?? r.what_happened ?? r.note ?? r.today_action)), 6),
    assumptions: unique([project.problem ? `Target users have this problem: ${project.problem}` : null, project.target_users ? `Target segment: ${project.target_users}` : null], 6),
    risks: signals.filter((s) => ["EVIDENCE_GAP", "GOAL_SLIPPAGE", "ASSUMPTION_DECAY", "BUSYWORK_PATTERN"].includes(s.type)).map((s) => s.summary).slice(0, 6),
    metrics: {
      momentum_score: founderContext.momentum_score ?? null,
      // projects.current_mrr is stored in minor units (pesewas); report the real amount.
      current_mrr: typeof project.current_mrr === "number" ? project.current_mrr / 100 : null,
      current_mrr_currency: "GHS",
      tasks_completed_this_week: completedThisWeek.length,
      reflected_actions_this_week: thisWeek.length,
    },
    strategic_priorities: statedPriorities,
    recent_changes: temporal.week_changes.slice(0, 5),
  };

  const strategy: StrategyState = {
    stated_priorities: statedPriorities,
    observed_priorities: observedPriorities,
    contradictions: contradictionSignals.map((s) => s.summary),
    strategic_drift: signals.filter((s) => s.type === "BUSYWORK_PATTERN" || s.type === "GOAL_SLIPPAGE").map((s) => s.summary),
    // Cannot exceed the alignment confidence: a priority is only as well-confirmed as the
    // observed behaviour that backs it, so the two sections never disagree.
    priority_confidence: Math.min(alignmentConfidence, clampScore((activeMilestones.length ? 40 : 20) + (project.problem ? 20 : 0) + (thisWeek.length ? 20 : 0))),
  };

  // FIX: previously only checked reflections.today_action — a task shown
  // repeatedly but left pending (never reflected on) could never trigger
  // this, which is the exact case the penalty exists to catch. Now also
  // checks recent action_shown values from learningLogs (last 14 days),
  // regardless of outcome, so a repeatedly-suggested-but-unaddressed task
  // gets caught too.
  const recentShownTitles = recentWithin(learningLogs, now, 14)
    .map((r) => String((r as { action_shown?: string }).action_shown ?? ""));
  const repeatedActions = unique(
    [...reflections.map((r) => String(r.today_action ?? "")), ...recentShownTitles]
      .filter((title, _, arr) => title && isRealTaskTitle(title) && arr.filter((x) => x === title).length > 1),
    5,
  );
  const execution: ExecutionState = {
    completed_actions: completedThisWeek.map((r) => tidyStops(String(r.today_action ?? r.note ?? "completed action"))).slice(0, 6),
    skipped_actions: skippedThisWeek.map((r) => String(r.today_action ?? r.note ?? "skipped action")).slice(0, 6),
    delayed_actions: tasksNowInPlay.filter((t) => daysBetween(now, t.updated_at ?? t.created_at ?? t.due_date) >= 7).map((t) => String(t.title)).slice(0, 6),
    repeated_actions: repeatedActions.map(tidyStops),
    outcome_quality: startup.evidence.length ? [`${startup.evidence.length} evidence-producing reflections detected.`] : ["Recent completion does not clearly show external evidence yet."],
    execution_velocity: thisWeek.length ? Math.round((completedThisWeek.length / thisWeek.length) * 100) : 0,
  };

  const reportedBlocker = project.id === input.projectId && project.user_id === input.userId
    ? latestReportedBlocker(reflections, input, now, actionLogs) : null;
  const stateWithoutDecision = {
    execution_state: executionState,
    founder,
    startup,
    strategy,
    execution,
    temporal,
    signals,
    archetype_stats: computeArchetypeStats(learningLogs),
    capacity: input.founderState ?? null,
    agent_evidence: input.agentEvidence ?? null,
    reported_blocker: reportedBlocker,
    source_summary: {
      reflections: reflections.length,
      learning_logs: learningLogs.length,
      activity_events: activityEvents.length,
      milestones: milestones.length,
      tasks: tasks.length,
      action_logs: actionLogs.length,
    },
    generated_at: now.toISOString(),
  };

  const todayDateStr = now.toISOString().slice(0, 10);
  // A decision cached by an older scoring version lacks predicted_success; reusing
  // it would keep showing signal-strength "confidence" as if it were success odds.
  const cachedCandidates = input.cachedDecision?.decision?.candidates ?? [];
  const cacheIsCurrentVersion =
    cachedCandidates.length > 0 && cachedCandidates.every((c) => typeof c.scores?.predicted_success === "number");
  // A decision ranked for a rested founder is wrong for a depleted one, and the reverse.
  const levelKey = (l?: string | null) => (l === "steady" || !l ? "fresh" : l);
  const sameCapacity = levelKey(input.cachedDecision?.decision?.state_level) === levelKey(input.founderState?.level);
  const sameAgentEvidence = (input.cachedDecision?.decision?.agent_key ?? "") === (input.agentEvidence?.key ?? "");
  const cacheScope = input.userId && input.projectId && project.id === input.projectId && project.user_id === input.userId
    ? { user_id: input.userId, project_id: input.projectId }
    : undefined;
  const sameScope = sameDecisionCacheScope(cacheScope, input.cachedDecision?.decision?.cache_scope);
  const recoveryKey = reportedBlocker?.key ?? "";
  const sameRecovery = (input.cachedDecision?.decision?.recovery_key ?? "") === recoveryKey;
  const hasFreshCache = !input.excludeAction && sameAgentEvidence && sameRecovery && input.cachedDecision?.date === todayDateStr && cacheIsCurrentVersion && sameCapacity && sameScope;
  // A cached decision keeps its ranked candidates, but its basis lines quote the
  // signals as they were when it was cached. Rebuild them from the live signals
  // so the report never shows 63 days beside 64, or 30 rejections beside 14.
  const decision = hasFreshCache
    ? refreshDecisionBasis(input.cachedDecision!.decision, stateWithoutDecision.signals, now)
    : buildDecisionState({ ...stateWithoutDecision, decision: { candidates: [], top_candidate: null, decision_basis: [] } }, input.excludeAction);

  return { ...stateWithoutDecision, decision: { ...decision, state_level: input.founderState?.level ?? "fresh", agent_key: input.agentEvidence?.key ?? "", recovery_key: recoveryKey, ...(cacheScope ? { cache_scope: cacheScope } : {}) } };
}

// Uses the same evidence policy as the direct learning reader. Keep Today’s
// existing recency window and only change what contributes an observation.
function computeArchetypeStats(learningLogs: LearningLogRow[]): Record<string, { successes: number; failures: number; recent_successes: number; recent_failures: number }> {
  const byId: Record<string, Array<{ success: boolean; at: number }>> = {};
  for (const row of learningLogs as Array<LearningLogRow & Partial<ArchetypeObservation> & { candidate_id?: string | null; prediction_source?: string | null }>) {
    if (row.prediction_source !== "founder_intelligence") continue;
    const id = row.candidate_id;
    // A row can be completed operationally and still lack an evidence comparison.
    if (!id || row.evidence_match_score == null) continue;
    const success = classifyArchetypeObservation({ ...row, evidence_match_score: row.evidence_match_score });
    if (success === null) continue;
    const rawAt = row.outcome_recorded_at ?? row.created_at;
    const at = rawAt ? new Date(rawAt).getTime() : 0;
    (byId[id] ??= []).push({ success, at: Number.isFinite(at) ? at : 0 });
  }
  const stats: Record<string, { successes: number; failures: number; recent_successes: number; recent_failures: number }> = {};
  for (const [id, rows] of Object.entries(byId)) {
    // Most-recent-first, independent of whatever order learningLogs arrived
    // in — recent_successes/recent_failures must reflect actual recency.
    const sorted = [...rows].sort((a, b) => b.at - a.at);
    const successes = sorted.filter((r) => r.success).length;
    const failures = sorted.length - successes;
    const recentWindow = sorted.slice(0, 5);
    const recent_successes = recentWindow.filter((r) => r.success).length;
    const recent_failures = recentWindow.length - recent_successes;
    stats[id] = { successes, failures, recent_successes, recent_failures };
  }
  return stats;
}

// ── Thompson Sampling primitives ────────────────────────────────────────
// Self-contained — no stats library needed. Standard textbook methods:
// Box-Muller for a normal draw, Marsaglia-Tsang for Gamma, Gamma ratio for
// Beta. Used to sample from each archetype's Beta(successes+1, failures+1)
// posterior at ranking time, rather than ranking by the raw success rate —
// sampling (not the mean) is what gives bandits their explore/exploit
// balance: an archetype with 1 success and 0 failures still occasionally
// loses to one with 20/20, because its posterior is wide, not because it's
// being penalized.
// Seedable RNG: ranking must be reproducible for the same founder/day/exclusion, so a re-render
// or retry cannot flip the top candidate from sampling variance alone. Defaults to Math.random.
let rng: () => number = Math.random;

function seededRng(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) { h = Math.imul(h ^ seed.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  let a = (h ^ (h >>> 16)) >>> 0;
  return () => { // mulberry32
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussianRandom(): number {
  let u = 0, v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function sampleGamma(shape: number): number {
  if (shape < 1) {
    const u = rng();
    return sampleGamma(shape + 1) * Math.pow(u, 1 / shape);
  }
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (let i = 0; i < 100; i++) {
    let x: number, v: number;
    do {
      x = gaussianRandom();
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const u = rng();
    if (u < 1 - 0.0331 * x * x * x * x) return d * v;
    if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
  return d; // fallback — practically unreachable, keeps this total
}

// Exported (unchanged behavior) so other consumers that want the same
// Beta-posterior / Thompson Sampling treatment — e.g. lib/founderMirror.ts
// weighting a belief's confidence by founder corrections — reuse this
// exact primitive instead of a second copy that could quietly drift from it.
export function sampleBeta(alpha: number, beta: number): number {
  const x = sampleGamma(alpha);
  const y = sampleGamma(beta);
  return x / (x + y);
}

// ── Recency decay ────────────────────────────────────────────────────────
// A signal detected once (e.g. REPEATED_AVOIDANCE on day 3) previously kept
// its full confidence forever unless re-detected — so a pattern from three
// weeks ago could still be gating candidate selection and inflating a
// candidate's confidence score today, long after it stopped being true.
// This applies the same shape of fix already proven for momentum (bounded
// EMA instead of an unbounded accumulator) to every signal type: exponential
// half-life decay from detected_at, evaluated against state.generated_at
// (not wall-clock "now" — keeps this deterministic and testable against a
// fixed state snapshot). A signal with an explicit expires_at decays fully
// by that date regardless of the default half-life.
const SIGNAL_HALF_LIFE_DAYS = 10;
const SIGNAL_ACTIVE_THRESHOLD = 0.3;

export function decayedSignalConfidence(signal: IntelligenceSignal, asOf: Date): number {
  const detected = new Date(signal.detected_at).getTime();
  if (!Number.isFinite(detected)) return signal.confidence;
  const daysSince = Math.max(0, (asOf.getTime() - detected) / 86_400_000);
  if (signal.expires_at) {
    const expires = new Date(signal.expires_at).getTime();
    if (Number.isFinite(expires)) {
      const totalSpan = Math.max(1, (expires - detected) / 86_400_000);
      return Math.max(0, signal.confidence * (1 - daysSince / totalSpan));
    }
  }
  return signal.confidence * Math.exp(-Math.LN2 * (daysSince / SIGNAL_HALF_LIFE_DAYS));
}

/**
 * Signals sorted by decayed confidence (freshest/strongest first) with
 * anything that's decayed below SIGNAL_ACTIVE_THRESHOLD dropped entirely.
 * This is what buildDecisionState's gating checks and scoreCandidate's
 * confidence calc should read instead of the raw state.signals array — a
 * signal that's aged out shouldn't gate a candidate into existence or prop
 * up its confidence score just because it was true once.
 */
// Exported read-only: lib/founderMirror.ts uses this so the Founder Mirror's
// "signals" section can never disagree with what actually gates decisions
// here — same decay, same active/expired line, one function.
export function activeSignals(signals: IntelligenceSignal[], asOf: Date): Array<IntelligenceSignal & { decayed_confidence: number }> {
  return signals
    .map((s) => ({ ...s, decayed_confidence: decayedSignalConfidence(s, asOf) }))
    .filter((s) => s.decayed_confidence >= SIGNAL_ACTIVE_THRESHOLD)
    .sort((a, b) => b.decayed_confidence - a.decayed_confidence);
}

/** Says so when the top two are within 3 points, so a tie is never presented as a clear win. */
function closeCallLine(candidates: DecisionCandidate[]): string | null {
  if (candidates.length < 2) return null;
  const [a, b] = candidates;
  if (a.scores.total - b.scores.total > 3) return null;
  const chosenOn = (a.scores.predicted_success_n ?? 0) >= 2 || (b.scores.predicted_success_n ?? 0) >= 2
    ? "Chosen on total score; the track record for each is shown in the scores."
    : "Chosen on total score; neither has enough history to separate them.";
  return `Close call: ${a.id} (${a.scores.total}) vs ${b.id} (${b.scores.total}). ${chosenOn}`;
}

/** Rebuilds only the human-readable basis of a cached decision from the current signals. */
export function refreshDecisionBasis(decision: DecisionState, signals: IntelligenceSignal[], now: Date): DecisionState {
  const live = activeSignals(signals, now).slice(0, 3);
  return {
    ...decision,
    decision_basis: [
      decision.top_candidate ? `Top candidate score: ${decision.top_candidate.scores.total}/100.` : "No candidate ranked.",
      ...(closeCallLine(decision.candidates) ? [closeCallLine(decision.candidates)!] : []),
      ...live.map((s) => `${s.type}: ${s.summary}`),
    ],
  };
}

function scoreCandidate(candidate: Omit<DecisionCandidate, "scores" | "why_it_beats_alternatives">, state: FounderIntelligenceState): DecisionCandidate {
  const agentItem = candidate.evidence;
  const signalTypes = new Set(candidate.supporting_signals);
  const isExternal = /user|customer|interview|feedback|message|call|revenue|pricing|paid|launch|post|publish/i.test(candidate.action);
  const hasAvoidance = signalTypes.has("REPEATED_AVOIDANCE") || signalTypes.has("RECOMMENDATION_REJECTION_PATTERN");
  const hasGoalRisk = signalTypes.has("GOAL_SLIPPAGE");
  const hasEvidenceGap = signalTypes.has("EVIDENCE_GAP") || signalTypes.has("ASSUMPTION_DECAY");
  const repeated = state.execution.repeated_actions.some((a) => a && candidate.action.toLowerCase().includes(a.toLowerCase().slice(0, 24)));
  const founderAvoidsExternal = state.founder.avoidance_patterns.some((p) => /outreach|interview|customer|sales|pricing|revenue/i.test(p));
  const isGenericContinuation = candidate.id === "continue_best_next_task";
  const recovery = candidate.id === BLOCKER_RECOVERY_ID ? state.reported_blocker : null;
  // A finding the founder verified is as strong a reason to act as an open evidence gap; a thin one to re-check is weaker.
  const confirmedFinding = agentItem?.kind === "confirmed";
  const impact = recovery ? 90 : confirmedFinding ? 90 : agentItem ? 70 : isGenericContinuation ? 55 : hasEvidenceGap || hasGoalRisk ? 90 : isExternal ? 75 : 55;
  const urgency = recovery ? 88 : confirmedFinding ? 80 : agentItem ? 55 : isGenericContinuation ? 45 : signalTypes.has("EVIDENCE_GAP") || signalTypes.has("GOAL_SLIPPAGE") ? 90 : signalTypes.has("MOMENTUM_CHANGE") ? 70 : 55;
  const goal_relevance = recovery ? 85 : confirmedFinding ? 78 : isGenericContinuation ? 60 : candidate.action.toLowerCase().includes(String(state.startup.current_goal ?? "").toLowerCase().slice(0, 12)) ? 85 : hasGoalRisk ? 80 : 60;
  const evidence_value = recovery ? 80 : isGenericContinuation ? 45 : isExternal ? 90 : hasEvidenceGap ? 75 : 45;
  const founder_fit = recovery ? 85 : hasAvoidance ? 55 : founderAvoidsExternal && isExternal ? 50 : 75;
  const opportunity_cost = recovery ? 12 : isExternal ? 15 : 35;
  const repetition_penalty = repeated ? 40 : 0;
  const behavioral_correction = recovery ? 65 : isGenericContinuation ? 40 : hasAvoidance || signalTypes.has("BEHAVIOR_STRATEGY_CONTRADICTION") ? 80 : 45;
  const risk_reduction = recovery ? 85 : confirmedFinding ? 85 : agentItem ? 75 : isGenericContinuation ? 50 : hasGoalRisk || hasEvidenceGap || signalTypes.has("ASSUMPTION_DECAY") ? 85 : 55;
  const asOf = new Date(state.generated_at);
  const confidence = recovery ? 85 : agentItem ? Math.round(agentItem.confidence * (agentItem.tier === "decision_grade" ? 100 : agentItem.tier === "supported" ? 90 : 70)) : Math.round(candidate.supporting_signals.reduce((sum, type) => {
    const signal = state.signals.find((s) => s.type === type);
    return sum + (signal ? decayedSignalConfidence(signal, asOf) : 0.5);
  }, 0) / Math.max(1, candidate.supporting_signals.length) * 100);
  // Thompson Sampling: sample this archetype's Beta(successes+1, failures+1)
  // posterior for THIS founder. A new founder or archetype with no resolved
  // history yet samples Beta(1,1) — uniform, so it contributes ~50 on
  // average and doesn't bias ranking either way. As real outcomes accumulate
  // for this founder specifically, an archetype that's actually produced
  // evidence for them pulls its own ranking up over time; one that hasn't
  // pulls down — without any hand-tuned per-founder weight anywhere.
  const archetypeHistory = state.archetype_stats[candidate.id];
  const learned_fit = Math.round(sampleBeta((archetypeHistory?.successes ?? 0) + 1, (archetypeHistory?.failures ?? 0) + 1) * 100);
  // Track-record estimate: the archetype's own resolved outcomes, shrunk toward
  // this founder's overall success rate so two samples cannot swing it wildly.
  const allStats = Object.values(state.archetype_stats);
  const allS = allStats.reduce((n, a) => n + a.successes, 0);
  const allN = allStats.reduce((n, a) => n + a.successes + a.failures, 0);
  const priorMean = allN >= 3 ? allS / allN : 0.45;
  const histN = (archetypeHistory?.successes ?? 0) + (archetypeHistory?.failures ?? 0);
  const predicted_success = Math.round(((((archetypeHistory?.successes ?? 0) + priorMean * 2) / (histN + 2)) * 100));
  // Execution probability is per candidate: the founder's general pace, pulled toward how
  // this kind of action has actually gone for them, and eased for a small first step.
  const paceBase = state.execution.execution_velocity > 70 ? 80 : state.execution.execution_velocity > 40 ? 65 : 45;
  const isMicroStep = candidate.id === "avoidance_microdose" || Boolean(recovery);
  const execution_probability = clampScore(
    (histN >= 2 ? paceBase * 0.5 + predicted_success * 0.5 : paceBase)
    + (isMicroStep ? 5 : 0),
  );
  // A kind of action that has failed for this founder every time is not simply repeated.
  // It stays out of first place unless the mechanism changes (a new candidate id) or the
  // founder picks it. The penalty grows with how many times it failed.
  const failures = archetypeHistory?.failures ?? 0;
  const intervention_penalty = (archetypeHistory?.successes ?? 0) === 0 && failures >= 3
    ? Math.min(40, 20 + (failures - 3) * 5)
    : histN >= 4 && predicted_success < 25 ? 15 : 0;
  // Capacity: a candidate heavier than the founder can carry right now is ranked down,
  // the small first-slice candidate up. Importance is untouched.
  const cap = state.capacity;
  const candidateEffort = ({ [BLOCKER_RECOVERY_ID]: 1, avoidance_microdose: 1, evidence_probe: 2, unstall_goal: 3, continue_best_next_task: 3, agent_finding: 2, agent_recheck: 1, break_test: 2 } as Record<string, number>)[candidate.id] ?? 2;
  const capacity_penalty = cap && (cap.level === "low" || cap.level === "depleted") ? Math.max(0, candidateEffort - cap.effortCap) * 12 + (cap.holdBigDecisions && /pivot|pricing|rewrite|rebuild|shut/i.test(candidate.action) ? 20 : 0) : 0;
  const capacity_boost = cap && (cap.level === "low" || cap.level === "depleted") && candidateEffort === 1 ? 8 : 0;
  const agent_boost = agentItem ? agentRankingBoost(agentItem) : 0;
  const total = clampScore(
    agent_boost + capacity_boost + (recovery ? 5 : 0) - capacity_penalty + impact * 0.16 + urgency * 0.14 + goal_relevance * 0.13 + evidence_value * 0.15 + founder_fit * 0.1 + execution_probability * 0.1 + behavioral_correction * 0.1 + risk_reduction * 0.1 + confidence * 0.08 + learned_fit * 0.12 - opportunity_cost * 0.08 - repetition_penalty * 0.08 - intervention_penalty,
  );
  return {
    ...candidate,
    scores: { impact, urgency, goal_relevance, evidence_value, founder_fit, execution_probability, opportunity_cost, repetition_penalty, behavioral_correction, risk_reduction, confidence, predicted_success, predicted_success_n: histN, intervention_penalty, total },
    why_it_beats_alternatives: recovery ? recovery.rationale : agentItem ? `${agentItem.kind === "recheck" ? "A thin finding from your Agent crew needs a second look before it shapes decisions." : "Backed by an Agent crew finding you confirmed."} ` + `Rests on: ${agentItem.title}.` : `${intervention_penalty > 0 ? `Ranked down: this approach has not worked for you (${archetypeHistory?.successes ?? 0} of ${histN} resolved). ` : ""}Scores highest because it balances ${hasEvidenceGap ? "fresh evidence" : hasGoalRisk ? "goal recovery" : "execution progress"} with founder fit${(archetypeHistory?.successes ?? 0) > 0 ? `, and this approach has worked for you before (${archetypeHistory!.successes} of ${archetypeHistory!.successes + archetypeHistory!.failures} resolved)` : ""} and avoids repeating stale work.`,
  };
}

// Rotating platform pool for candidate templates. Kept in sync with the
// has_platform regex in lib/aiEvaluator.ts ACTION_CHECKS — if that list
// changes, this should change with it. Picking by a stable hash of the
// current goal (rather than always the first option) means two founders
// with different goals don't get the same channel every time, and the
// same founder doesn't get the same channel every day for a repeating signal.
const OUTREACH_PLATFORMS = ["WhatsApp", "email", "Twitter"] as const; // LinkedIn left out while it is blocked for this founder
function pickPlatform(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  return OUTREACH_PLATFORMS[hash % OUTREACH_PLATFORMS.length];
}

export function buildDecisionState(state: FounderIntelligenceState, excludeAction?: string): DecisionState {
  // Same inputs on the same day give the same draw; "replace this task" changes the seed, so it still draws fresh.
  const stats = JSON.stringify(state.archetype_stats ?? {});
  const previous = rng;
  rng = seededRng(`${state.generated_at.slice(0, 10)}|${excludeAction ?? ""}|${state.startup.current_goal ?? ""}|${stats}`);
  try {
    return buildDecisionStateInner(state, excludeAction);
  } finally {
    rng = previous;
  }
}

function buildDecisionStateInner(state: FounderIntelligenceState, excludeAction?: string): DecisionState {
  const candidates: Array<Omit<DecisionCandidate, "scores" | "why_it_beats_alternatives">> = [];
  const currentGoal = state.startup.current_goal ?? "the current startup goal"; // still used as the stable seed below
  // Words pasted into a sentence must be real: placeholders ("Not specified yet") and long half-sentences are dropped.
  const usable = (text: string | null | undefined, max: number): string | null => {
    const t = (text ?? "").replace(/\s+/g, " ").replace(/[.:;,\s]+$/, "").trim();
    return t.length < 3 || t.length > max || /^(?:not specified(?: yet)?|unknown|n\/a|none|tbd|undefined|null)$/i.test(t) ? null : t;
  };
  const goalRef = usable(state.startup.current_goal, 90) ? `"${usable(state.startup.current_goal, 90)}"` : "your current goal";
  const target = usable(state.startup.assumptions.find((a) => a.toLowerCase().includes("target segment"))?.replace(/^Target segment: /, ""), 60) ?? "people who have this problem";
  // Decay-filtered: a signal detected once no longer gates candidate
  // selection forever — see decayedSignalConfidence() above.
  const live = activeSignals(state.signals, new Date(state.generated_at));
  const topSignals = live.slice(0, 5);

  // An explicit recent obstacle deserves a concrete recovery option without waiting for a pattern.
  if (state.reported_blocker && !excludeAction) {
    const recovery = state.reported_blocker;
    candidates.push({
      id: BLOCKER_RECOVERY_ID,
      action: recovery.action,
      rationale: recovery.rationale,
      expected_evidence: recovery.doneWhen,
      supporting_signals: topSignals.filter(s => s.type === "RECOMMENDATION_BLOCKED_PATTERN").map(s => s.type),
    });
  }

  if (live.some((s) => s.type === "EVIDENCE_GAP" || s.type === "ASSUMPTION_DECAY")) {
    const platform = pickPlatform(`evidence_probe:${currentGoal}`);
    candidates.push({
      id: "evidence_probe",
      action: `Message 3 ${target} on ${platform}: ask what they did the last time this problem came up.`,
      rationale: "Fresh evidence is the bottleneck; more internal work will not reduce assumption risk.",
      expected_evidence: "A concrete user/customer response, objection, workflow detail, or commitment signal.",
      supporting_signals: topSignals.filter((s) => s.type === "EVIDENCE_GAP" || s.type === "ASSUMPTION_DECAY" || s.type === "BUSYWORK_PATTERN").map((s) => s.type),
    });
  }

  if (live.some((s) => s.type === "GOAL_SLIPPAGE")) {
    candidates.push({
      id: "unstall_goal",
      action: `Unstall ${goalRef}: finish 1 concrete subtask today and log the specific before/after result — no planning, only a completed artifact.`,
      rationale: "The active goal is aging; the next move should make progress observable rather than broad.",
      expected_evidence: "A task completion plus a specific before/after or user/revenue/learning artifact.",
      supporting_signals: topSignals.filter((s) => s.type === "GOAL_SLIPPAGE" || s.type === "MOMENTUM_CHANGE").map((s) => s.type),
    });
  }

  if (live.some((s) => s.type === "REPEATED_AVOIDANCE" || s.type === "BEHAVIOR_STRATEGY_CONTRADICTION" || s.type === "RECOMMENDATION_REJECTION_PATTERN")) {
    const avoid = state.founder.avoidance_patterns[0] ?? "the avoided work";
    candidates.push({
      id: "avoidance_microdose",
      action: `Spend 15 minutes on the thing you keep putting off: do only its first small step today, then note what happened.`,
      rationale: "The behavioral pattern is now part of the startup bottleneck, not a side issue.",
      expected_evidence: "Whether a smaller version of the avoided action gets started or still gets resisted.",
      supporting_signals: topSignals.filter((s) => s.type === "REPEATED_AVOIDANCE" || s.type === "BEHAVIOR_STRATEGY_CONTRADICTION" || s.type === "RECOMMENDATION_REJECTION_PATTERN").map((s) => s.type),
    });
  }

  // Reviewed Agent crew findings: a verified one can become the task; a thin one becomes a re-check.
  for (const t of agentCandidateTemplates(state.agent_evidence)) candidates.push(t);

  candidates.push({
    id: "continue_best_next_task",
    action: `Advance ${goalRef}: complete 1 highest-priority open task today and name one observable result before calling it done.`,
    rationale: "When signals are mixed, preserve strategic continuity and improve outcome quality.",
    expected_evidence: "A completed task with a named result, blocker, or learning artifact.",
    supporting_signals: topSignals.map((s) => s.type),
  });

  const ranked = candidates
    .filter((candidate) => {
      // FIX (task-repeat bug): drop the candidate template whose generated
      // text matches what the founder just rejected. "continue_best_next_task"
      // has no signal gate and is always pushed above, so there's always at
      // least one remaining candidate to rank even if the excluded one was
      // the only signal-gated one active right now.
      if (!excludeAction) return true;
      return candidate.action.trim().toLowerCase() !== excludeAction.trim().toLowerCase();
    })
    .map((candidate) => scoreCandidate({ ...candidate, supporting_signals: unique(candidate.supporting_signals, 5) as IntelligenceSignalType[] }, state))
    .sort((a, b) => b.scores.total - a.scores.total)
    .slice(0, 4);

  return {
    candidates: ranked,
    top_candidate: ranked[0] ?? null,
    decision_basis: [
      ranked[0] ? `Top candidate score: ${ranked[0].scores.total}/100.` : "No candidate ranked.",
      ...(closeCallLine(ranked) ? [closeCallLine(ranked)!] : []),
      ...topSignals.slice(0, 3).map((s) => `${s.type}: ${s.summary}`),
    ],
  };
}

export function buildFounderIntelligencePromptBlock(state: FounderIntelligenceState): string {
  const topSignals = activeSignals(state.signals, new Date(state.generated_at)).slice(0, 5);
  const candidate = state.decision.top_candidate;
  const lines: string[] = [
    "FOUNDER INTELLIGENCE OS STATE (structured, deterministic signals — treat as factual state, not prose decoration):",
    `Current goal: ${state.startup.current_goal ?? "unknown"}`,
    `Founder strengths: ${state.founder.strengths.join(", ") || "not enough evidence"}`,
    `Founder avoidance: ${state.founder.avoidance_patterns.join(", ") || "not enough evidence"}`,
    `Observed priorities: ${state.strategy.observed_priorities.join(", ") || "none observed this week"}`,
    `Stated priorities: ${state.strategy.stated_priorities.join(", ") || "unknown"}`,
  ];
  if (state.temporal.week_changes.length) {
    lines.push(`Recent change: ${state.temporal.week_changes.slice(0, 2).join(" ")}`);
  }
  if (topSignals.length) {
    lines.push("Top machine-readable signals (confidence shown is recency-decayed, not the original detection confidence):");
    for (const s of topSignals) {
      lines.push(`- ${s.type} [${s.severity}, ${Math.round(s.decayed_confidence * 100)}%]: ${s.summary} Recommended response: ${s.recommended_response}`);
    }
  }
  if (candidate) {
    lines.push("Deterministic top candidate before LLM refinement:");
    lines.push(`- Action: ${candidate.action}`);
    lines.push(`- Score: ${candidate.scores.total}/100; why it beats alternatives: ${candidate.why_it_beats_alternatives}`);
    lines.push(`- Expected evidence: ${candidate.expected_evidence}`);
  }
  lines.push("INSTRUCTION: Use the top candidate and signals as the decision basis unless the user's fresh context clearly contradicts them. If changing the action, explain which signal changed the ranking.");
  if (candidate?.id === BLOCKER_RECOVERY_ID) {
    lines.push("RECOVERY: Preserve the goal but choose a small concrete action with a measurable artifact. Do not invent an external channel, existing contacts, customer responses, resolved access, or paid resources; the mission requirements still apply.");
  } else {
    lines.push("SCHEMA REQUIREMENT (non-negotiable, overrides candidate wording if they conflict): the final TASK line must name a specific number and a specific platform or channel (WhatsApp, LinkedIn, email, Twitter, phone, in person, Slack, etc). If the top candidate's action is abstract or missing either, do NOT copy its phrasing — keep its intent but make it concrete.");
  }
  return lines.join("\n");
}

export function summarizeFounderIntelligenceForClient(state: FounderIntelligenceState) {
  const cofounderJudgment = buildCofounderJudgment(state);
  return {
    generated_at: state.generated_at,
    current_goal: state.startup.current_goal,
    top_signals: state.signals.slice(0, 4).map((s) => ({
      type: s.type,
      severity: s.severity,
      confidence: s.confidence,
      title: s.title,
      summary: s.summary,
      evidence: s.evidence.slice(0, 3),
      recommended_response: s.recommended_response,
    })),
    what_changed: state.temporal.week_changes.slice(0, 3),
    founder_model: {
      strengths: state.founder.strengths.slice(0, 5),
      avoidance_patterns: state.founder.avoidance_patterns.slice(0, 5),
      operating_windows: state.founder.operating_windows.slice(0, 3),
      confidence: state.founder.confidence,
      corrections: state.founder.corrections,
    },
    strategy: {
      stated_priorities: state.strategy.stated_priorities.slice(0, 4),
      observed_priorities: state.strategy.observed_priorities.slice(0, 4),
      contradictions: state.strategy.contradictions.slice(0, 3),
    },
    decision: {
      top_candidate: state.decision.top_candidate,
      alternatives: buildSwapOptions(state.decision.top_candidate, state.decision.candidates.slice(1)),
      basis: state.decision.decision_basis,
    },
    cofounder_judgment: cofounderJudgment,
    capacity: state.capacity ? { level: state.capacity.level, // The 'it's late' line depends on the clock, and this result is cached for the day, so the page works it out live instead.
      note: stateNote({ ...state.capacity, lateNight: false }), hold_big_decisions: state.capacity.holdBigDecisions, max_minutes: state.capacity.maxMinutes } : null,
    source_summary: state.source_summary,
  };
}

export async function loadFounderIntelligence(
  supabase: SupabaseLike,
  userId: string,
  projectId?: string,
  preloaded: Partial<FounderIntelligenceInput> = {},
): Promise<FounderIntelligenceState> {
  const now = preloaded.now ?? new Date();
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  const fourteenDaysAgo = new Date(now.getTime() - 14 * 86_400_000).toISOString();

  try {
    const [contextRes, memoryRes, projectRes, milestonesRes, tasksRes, reflectionsRes, learningRes, activityRes, actionLogsRes] = await Promise.allSettled([
      preloaded.founderContext !== undefined ? Promise.resolve({ data: preloaded.founderContext }) : supabase.from("founder_context").select("*").eq("user_id", userId).maybeSingle(),
      preloaded.founderMemory !== undefined ? Promise.resolve({ data: preloaded.founderMemory }) : supabase.from("founder_memory").select("*").eq("user_id", userId).maybeSingle(),
      preloaded.project !== undefined ? Promise.resolve({ data: preloaded.project }) : projectId ? supabase.from("projects").select("*").eq("id", projectId).eq("user_id", userId).maybeSingle() : Promise.resolve({ data: null }),
      preloaded.milestones !== undefined ? Promise.resolve({ data: preloaded.milestones }) : projectId ? supabase.from("milestones").select("*").eq("project_id", projectId).eq("user_id", userId).order("created_at", { ascending: true }).limit(20) : Promise.resolve({ data: [] }),
      preloaded.tasks !== undefined ? Promise.resolve({ data: preloaded.tasks }) : supabase.from("tasks").select("*").eq("user_id", userId).order("updated_at", { ascending: false }).limit(80),
      // CROSS-PROJECT CONTAMINATION FIX: previously filtered only by
      // user_id — a founder with multiple projects (or a Break My Startup
      // run on an unrelated custom idea) had every other project's
      // reflections/tasks/action-outcomes pulled into this project's
      // signal derivation. Same bug class as todayPersonalisationContext.ts
      // reintroduced here independently since this module
      // queries the same tables from scratch. An unassigned reflection
      // is not evidence about a selected project. Keep legacy non-reflection
      // history where it is already explicitly supported. When projectId is absent,
      // use the owner-scoped history for idea-only contexts.
      preloaded.reflections !== undefined
        ? Promise.resolve({ data: preloaded.reflections })
        : (projectId
            ? supabase.from("reflections").select("*").eq("user_id", userId).eq("project_id", projectId).gte("created_at", thirtyDaysAgo).order("created_at", { ascending: false }).limit(80)
            : supabase.from("reflections").select("*").eq("user_id", userId).gte("created_at", thirtyDaysAgo).order("created_at", { ascending: false }).limit(80)),
      preloaded.learningLogs !== undefined
        ? Promise.resolve({ data: preloaded.learningLogs })
        : (projectId
            ? supabase.from("reflexion_learning_log").select("*").eq("user_id", userId).or(`project_id.eq.${projectId},project_id.is.null`).gte("created_at", thirtyDaysAgo).order("created_at", { ascending: false }).limit(50)
            : supabase.from("reflexion_learning_log").select("*").eq("user_id", userId).gte("created_at", thirtyDaysAgo).order("created_at", { ascending: false }).limit(50)),
      preloaded.activityEvents !== undefined ? Promise.resolve({ data: preloaded.activityEvents }) : supabase.from("activity_log").select("event_type, occurred_at, metadata").eq("user_id", userId).gte("occurred_at", thirtyDaysAgo).order("occurred_at", { ascending: false }).limit(500),
      preloaded.actionLogs !== undefined
        ? Promise.resolve({ data: preloaded.actionLogs })
        : (projectId
            ? supabase.from("action_logs").select("*").eq("user_id", userId).or(`project_id.eq.${projectId},project_id.is.null`).gte("created_at", fourteenDaysAgo).order("created_at", { ascending: false }).limit(80)
            : supabase.from("action_logs").select("*").eq("user_id", userId).gte("created_at", fourteenDaysAgo).order("created_at", { ascending: false }).limit(80)),
    ]);

    const data = <T>(res: PromiseSettledResult<{ data: T }>, fallback: T): T => res.status === "fulfilled" ? (res.value.data ?? fallback) : fallback;

    const founderContextRow = data(contextRes as PromiseSettledResult<{ data: Record<string, any> | null }>, null);
    const todayDateStr = now.toISOString().slice(0, 10);
    const cachedDecisionRaw = founderContextRow?.decision_cache;
    const cachedDecisionDate = founderContextRow?.decision_cache_date;
    // One decision authority: only treated as usable if it's dated today.
    // A cache from yesterday (or earlier) is stale — new day, new sample.
    const cachedDecision = cachedDecisionRaw && cachedDecisionDate
      ? { decision: cachedDecisionRaw as DecisionState, date: String(cachedDecisionDate).slice(0, 10) }
      : null;

    const agentEvidence = preloaded.agentEvidence !== undefined ? preloaded.agentEvidence : await loadAgentEvidence(supabase, userId, projectId, now);

    const result = buildFounderIntelligenceState({
      userId,
      projectId: projectId ?? null,
      founderContext: founderContextRow,
      founderMemory: data(memoryRes as PromiseSettledResult<{ data: Record<string, any> | null }>, null),
      project: data(projectRes as PromiseSettledResult<{ data: Record<string, any> | null }>, null),
      milestones: data(milestonesRes as PromiseSettledResult<{ data: Array<Record<string, any>> }>, []),
      tasks: data(tasksRes as PromiseSettledResult<{ data: Array<Record<string, any>> }>, []),
      reflections: data(reflectionsRes as PromiseSettledResult<{ data: Array<Record<string, any>> }>, []),
      learningLogs: data(learningRes as PromiseSettledResult<{ data: LearningLogRow[] }>, []),
      activityEvents: data(activityRes as PromiseSettledResult<{ data: SessionEvent[] }>, []),
      actionLogs: data(actionLogsRes as PromiseSettledResult<{ data: Array<Record<string, any>> }>, []),
      now,
      agentEvidence,
      excludeAction: preloaded.excludeAction,
      cachedDecision,
      founderState: preloaded.founderState ?? null,
    });

    // Cache miss (no same-day cache, or excludeAction forced a fresh
    // compute) — write the newly-sampled decision back so the NEXT caller
    // today (Today's own retry, Coach, any other surface) reads this same
    // committed decision instead of drawing its own sample. Fire-and-forget:
    // never adds latency to the response this decision is already part of.
    const wasFreshCompute = preloaded.excludeAction || cachedDecision?.date !== todayDateStr ||
      result.decision.state_level !== cachedDecision?.decision?.state_level ||
      (result.decision.recovery_key ?? "") !== (cachedDecision?.decision?.recovery_key ?? "") ||
      !sameDecisionCacheScope(result.decision.cache_scope, cachedDecision?.decision?.cache_scope);
    if (preloaded.writeDecisionCache !== false && wasFreshCompute && result.decision.cache_scope) {
      Promise.resolve(
        supabase.from("founder_context").update({
          decision_cache: result.decision,
          decision_cache_date: todayDateStr,
        }).eq("user_id", userId),
      ).catch(() => {});
    }

    return result;
  } catch (err) {
    logError("founderIntelligence/loadFounderIntelligence", err, { userId, projectId });
    return buildFounderIntelligenceState({ ...preloaded, now });
  }
}
