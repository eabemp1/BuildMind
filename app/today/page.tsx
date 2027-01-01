"use client";

import { inferProjectProblem } from "@/lib/today/problemPhrase";
import { plainStage, stageBand } from "@/lib/stages";
import { FinishExtras } from "@/components/today/FinishExtras";
import { lessonFor } from "@/lib/today/lesson";
import { classifyAiFailure, type AiFailure } from "@/lib/aiFailure";
import FollowUpCard from "@/components/today/FollowUpCard";
import WeeklyNote from "@/components/today/WeeklyNote";
import PathCard from "@/components/today/PathCard";
import EnergyCheck from "@/components/today/EnergyCheck";
import TrackedLinks from "@/components/today/TrackedLinks";
import { inferSource, needsTrackedLink } from "@/lib/linkNudge";
import { prepKindFor } from "@/lib/prep/kinds";
import { interviewStarterHref } from "@/lib/work/interviewStarter";
import { newActionInstance } from "@/lib/actionId";
import { commitAlternativeSwap } from "@/lib/today/swapCommit";
import { useTodayDraft, workHrefFor } from "@/lib/today/useTodayDraft";
import { draftLabel, type DraftShape } from "@/lib/today/draftLine";
import { moodFor, MOOD_META, isCalm, nextTick } from "@/lib/today/mood";
import MoodStrip from "@/components/today/MoodStrip";
import RadarToday from "@/components/radar/RadarToday";
import StatusTicker from "@/components/today/StatusTicker";
import RadarBar, { useRadarSignal, markUndone } from "@/components/today/RadarBar";
import RadarItemCard from "@/components/radar/RadarItemCard";
import EveningCloseout from "@/components/today/EveningCloseout";
import TomorrowCarry from "@/components/today/TomorrowCarry";
import CompanionBrief from "@/components/companion/CompanionBrief";
import ReplaceWithReason from "@/components/today/ReplaceWithReason";
import { Suspense, useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import { createClient } from "@/lib/supabase/client";
import type { User } from "@supabase/supabase-js";
import { scopedTodayCache, readTodayBehavior, readLocalTodayState } from "@/lib/today/reentryCache";
import { cohereTodayPresentation } from "@/lib/today/channelCoherence";
import { selectActiveProject, useActiveProjectId, useProjectSummariesQuery, queryKeys, useFounderScorecardQuery } from "@/lib/queries";
import { useQueryClient } from "@tanstack/react-query";
import TodayCommandCenter from "@/components/today/TodayCommandCenter";
import TodayConnectorSuggestion from "@/components/today/TodayConnectorSuggestion";
import { statedMinutes, timeLabel } from "@/lib/today/minutes";
import { acceptBriefingReply } from "@/lib/briefingReply";
import TaskAudience from "@/components/today/TaskAudience";
import { computeStartupScore } from "@/lib/buildmind";
import { computeScoreDelta, applyScoreDelta, getXP, recordScore } from "@/lib/scoring";
import { getStoredStreak, recordTaskCompletion, syncStreakFromServer } from "@/lib/plan";
import { observeTaskEvent } from "@/lib/founderMemory";
import { usePlan } from "@/lib/usePlan";
import { syncUrgencyFromServer } from "@/lib/urgency";
import { updateAchievementStats, checkAndUnlockAchievements, getAchievementStats, xpToLevel, getTotalXP } from "@/lib/achievements";
import { notifyReflectPending } from "@/lib/notifications";
import { trackFunnelStep } from "@/lib/onboarding-analytics";
import BuildMindLoader from "@/components/BuildMindLoader";
import MorningBriefingModal from "@/components/MorningBriefingModal";
import RecoveryModeCard from "@/components/RecoveryModeCard";
import { BlockerInsightCard } from "@/components/BlockerInsightCard";
import { PaywallMoment } from "@/components/PaywallMoment";
import { Clock, CheckCircle2, Copy, Check, Flame, Brain, Sparkles, AlertCircle, TrendingUp, Zap, ArrowRight, Trophy } from "lucide-react";
import { storage } from "@/lib/storage";
import { persistBehaviorState } from "@/lib/userBehaviorState";
import { LoopNarrative } from "@/components/LoopNarrative";
import { broadcastTabEvent, useTabSync } from "@/lib/tabSync";
import { sanitizeOutput } from "@/lib/sanitizeOutput";
import { getArchetypeDisplay } from "@/lib/founderArchetypeDisplay";
import { linkifyChannels } from "@/lib/linkifyChannels";
import GhostGoalBanner from "@/components/GhostGoalBanner";
import ReckoningPill from "@/components/ReckoningPill";
import { recordOverride } from "@/lib/founderContext";
import { truncateChars } from "@/lib/textTruncate";
import type { MorningBriefing } from "@/lib/founderContext";
import { IntelligencePanel, type TodayIntelligenceSummary } from "./components/IntelligencePanel";
import { WhatChangedCard } from "./components/WhatChangedCard";
import { RisksGapsCard } from "./components/RisksGapsCard";
import { RiskInterrupt } from "./components/RiskInterrupt";
import { ChurnRiskInterrupt } from "./components/ChurnRiskInterrupt";
import { SignalCaptureForm } from "./components/SignalCaptureForm";
import { SignalHistoryList } from "./components/SignalHistoryList";
import { shouldTriggerRiskInterrupt, type ChurnRiskAssessment } from "@/lib/riskSignals";
import { ContextAlignmentCard } from "./components/ContextAlignmentCard";
import { IntelligenceUnavailableCard } from "./components/IntelligenceUnavailableCard";
import { useUIMode } from "@/lib/uiMode";
import Fold from "@/components/today/Fold";
import RecoverySkipPilot from "@/components/today/RecoverySkipPilot";
import { buildWhyThis, whyThisMarkdown } from "@/lib/whyThis";
import { UIModeToggle } from "@/components/ui/UIModeToggle";
import { RadialGauge } from "@/components/charts/RadialGauge";
import { FounderBrief, summarizeFounderBrief } from "./components/FounderBrief";
import { EvidenceMilestonePanel } from "./components/EvidenceMilestonePanel";
import { EVIDENCE_CUE_PREF } from "@/lib/evidenceCue";
import { PendingCheckInReceipt, lookupCheckInReceipt, type PendingTodayCheckIn } from "./components/PendingCheckInReceipt";

type Outcome = "completed" | "blocked" | "partial" | "learned";

const DONE_HEADLINE: Record<Outcome, string> = {
  completed: "Done. That was a real step.",
  partial: "Good start. Partly done still counts.",
  learned: "You learned something. That counts.",
  blocked: "Blocked is useful to know.",
};
type ReflexionMeta = {
  verdict: string;
  criticPersona: string;
  rationale: string;
  loopRan: boolean;
  pipeline?: string;
  passedCritic: boolean;
  lastReflectionUsed: boolean;
  lastReflectionSummary?: string;
  wasHardFallback?: boolean;
  hardFallbackReasons?: string[];
};

// ── Milestone Break interstitial (fires after milestone/stage change) ────────
type MilestoneBreakResult = {
  // NOTE: "stalling" is not yet emitted by app/api/ai/milestone-break/route.ts
  // (which only produces "milestone_complete" | "stage_transition" today).
  // Client-side is ready for a future stalled-milestone detector; until the
  // server emits it, this branch never renders.
  trigger: "milestone_complete" | "stage_transition" | "stalling";
  triggerLabel: string;
  brutal_points: [string, string, string];
  recommended_action: string;
  generated_at: string;
};

// One colour per kind of work, so the page itself says what sort of day this is.
function missionAccent(_kind?: string): string {
  // The page mood (app/globals.css [data-mood]) sets --bm-accent per kind.
  return "var(--bm-accent)";
}

type ActionData = {
  action: string;
  message: string;
  why: string;
  time: string;
  destKey?: string;
  isAI: boolean;
  reflexion?: ReflexionMeta;
  // log_row_id from recordActionShown — closes the learning loop via reflexion-outcome
  log_row_id?: string;
  difficulty?: "light" | "focused" | "deep"; // From app/api/ai/today-action's response
  // Confidence as a branch — when true, action/why were composed with
  // explicit evidence-gathering framing instead of a confident directive.
  // See CONFIDENCE NOTICE in app/api/ai/today-action/stream/route.ts.
  isLowConfidence?: boolean;
  // Founder Intelligence OS (Phase 10) — layered above the existing action,
  // never required for the card to render. See app/today/components/IntelligencePanel.tsx.
  intelligence?: TodayIntelligenceSummary;
  // Mission planner (lib/todayMission.ts): what kind of work today is, and why.
  missionKind?: string;
  missionLabel?: string;
  missionReasons?: string[];
  doneWhen?: string;
  firstStep?: string;
  hasDraft?: boolean;
  groundedIn?: Array<{ title: string; url: string }>;
  /** Set when Radar replaced the generated task with an opportunity's next move. */
  radarItemId?: string;
  /** Set when this is a test the founder chose in Break My Startup: the stable id of that choice (analysis:test). */
  pinId?: string;
};

type CachedTodayAction = {
  date?: string;
  projectId?: string;
  stage?: string;
  data?: ActionData;
  generatedAt?: string;
  instance?: string;
};

type DebtSuppression = {
  debtSuppressed: true;
  debtCategory?: string | null;
  debtMessage: string;
  interventionHint?: string;
  stage?: string;
};

function isActionData(value: unknown): value is ActionData {
  if (!value || typeof value !== "object") return false;
  const data = value as Partial<ActionData>;
  return (
    typeof data.action === "string" &&
    typeof data.message === "string" &&
    typeof data.why === "string" &&
    typeof data.time === "string"
  );
}

function sanitizeVisibleText(value: string): string {
  return value
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/<think>[\s\S]*$/gi, "")
    .replace(/^[\s\S]*<\/think>/gi, "")
    .replace(/[•→⇒➜➔]/g, "-")
    .replace(/[—–]/g, "-")
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/\u2026/g, "...")
    .trim();
}

function sanitizeActionData(data: ActionData): ActionData | null {
  const action = sanitizeVisibleText(data.action);
  const message = sanitizeVisibleText(data.message);
  const why = sanitizeVisibleText(data.why);
  if (!action || !message || !why) return null;
  // One time for the task: if the sentence states minutes, every surface shows that number.
  return {
    ...data,
    action,
    message,
    why,
    time: timeLabel(action, data.time),
    reflexion: data.reflexion
      ? { ...data.reflexion, rationale: sanitizeVisibleText(data.reflexion.rationale) || why }
      : data.reflexion,
  };
}

function unwrapActionPayload(payload: unknown): ActionData | null {
  if (!payload || typeof payload !== "object") return null;
  const maybePayload = payload as { data?: unknown };
  const candidate = isActionData(maybePayload.data) ? maybePayload.data : payload;
  return isActionData(candidate) ? sanitizeActionData({ ...candidate, isAI: true }) : null;
}

function unwrapDebtPayload(payload: unknown): DebtSuppression | null {
  if (!payload || typeof payload !== "object") return null;
  const maybePayload = payload as { data?: unknown };
  const candidate = (maybePayload.data && typeof maybePayload.data === "object") ? maybePayload.data : payload;
  const data = candidate as Partial<DebtSuppression>;
  if (data.debtSuppressed === true && typeof data.debtMessage === "string") {
    return {
      debtSuppressed: true,
      debtCategory: data.debtCategory ?? null,
      debtMessage: sanitizeVisibleText(data.debtMessage),
      interventionHint: typeof data.interventionHint === "string" ? sanitizeVisibleText(data.interventionHint) : undefined,
      stage: typeof data.stage === "string" ? data.stage : undefined,
    };
  }
  return null;
}

// ── Stored reflection shape (from bm_today_action written by /reflect) ──────
type StoredReflection = {
  action: string;
  outcome: Outcome;
  note?: string;
  confidence?: number;
  witnessed?: string; // acknowledgment line from app/reflect — surfaced here too, not just on /reflect
};

// ── Fallback actions (used when API is unavailable) ──────────────────────────
const DESTINATIONS: Record<string, { icon: string; label: string; url?: string }[]> = {
  idea:       [{ icon: "𝕏", label: "Twitter / X", url: "https://twitter.com/intent/tweet" }, { icon: "🧵", label: "Indie Hackers", url: "https://www.indiehackers.com" }, { icon: "💬", label: "r/startups", url: "https://reddit.com/r/startups/submit" }, { icon: "📱", label: "Text 3 people" }],
  validation: [{ icon: "𝕏", label: "Twitter / X", url: "https://twitter.com/intent/tweet" }, { icon: "🧵", label: "Indie Hackers", url: "https://www.indiehackers.com" }, { icon: "💼", label: "LinkedIn DM" }, { icon: "📱", label: "WhatsApp" }],
  prototype:  [{ icon: "🚀", label: "Product Hunt", url: "https://www.producthunt.com" }, { icon: "𝕏", label: "Twitter / X", url: "https://twitter.com/intent/tweet" }, { icon: "🧵", label: "Indie Hackers", url: "https://www.indiehackers.com" }, { icon: "🎥", label: "Loom → share" }],
  mvp:        [{ icon: "🚀", label: "Product Hunt", url: "https://www.producthunt.com" }, { icon: "𝕏", label: "Twitter / X", url: "https://twitter.com/intent/tweet" }, { icon: "🧵", label: "Indie Hackers", url: "https://www.indiehackers.com" }, { icon: "💬", label: "WhatsApp" }],
  launch:     [{ icon: "🚀", label: "Product Hunt", url: "https://www.producthunt.com/posts/new" }, { icon: "𝕏", label: "Twitter / X", url: "https://twitter.com/intent/tweet" }, { icon: "🧵", label: "Indie Hackers", url: "https://www.indiehackers.com/post" }, { icon: "📰", label: "Hacker News", url: "https://news.ycombinator.com/submit" }],
  // FIX: no "growth" key existed here, so DESTINATIONS[aiAction?.destKey ?? stageKey] ?? DESTINATIONS.idea
  // silently fell back to idea-stage sharing channels (Reddit r/startups, "text 3 people")
  // for a founder who is already past launch and working on retention.
  growth:     [{ icon: "📞", label: "Call directly" }, { icon: "📧", label: "Email personally" }, { icon: "💼", label: "LinkedIn" }, { icon: "𝕏", label: "Twitter DM" }],
  revenue:    [{ icon: "📞", label: "Call directly" }, { icon: "📧", label: "Email personally" }, { icon: "💼", label: "LinkedIn" }, { icon: "𝕏", label: "Twitter DM" }],
};

const STATIC_ACTIONS: Record<string, { action: string; message: string; why: string; time: string; destKey: string }> = {
  idea:       { action: "Talk to 5 people who have this problem before writing any code.", message: "Hey, quick question — what's your biggest challenge with [your problem area]? I'm researching it and would love 10 minutes.", why: "Every assumption you have about your user is probably wrong. Conversations cost nothing to invalidate them.", time: "2 hours", destKey: "idea" },
  validation: { action: "Send this outreach message to 10 potential users today.", message: "Hey — I'm building something for people who struggle with [problem]. What do you currently do when [problem] happens? Not pitching, just learning.", why: "The Mom Test: ask about their life, not your idea. You'll get honest answers that way.", time: "1–2 hours", destKey: "validation" },
  prototype:  { action: "Record a 3-minute Loom walkthrough and send it to 5 people today.", message: "Hey — I've built a rough prototype for [problem]. Would you watch a 3-minute demo and tell me what confuses you most? Brutal honesty only.", why: "Dropbox got 75K signups from a demo video before writing any backend code. Ship something real.", time: "Under 2 hours", destKey: "prototype" },
  mvp:        { action: "Send your working link to one warm contact before end of day.", message: "Hey — I've been building [product] to solve [problem]. It's rough but working. Would you try it for 10 minutes and tell me what breaks?", why: "The version they see today teaches you more than 3 more days of polishing. Ship it.", time: "30 minutes", destKey: "mvp" },
  launch:     { action: "Post on Product Hunt this week — imperfect listing beats no listing.", message: "We just launched [product] on Product Hunt — it [solves problem] for [target users]. Would love your support and brutal feedback: [link]", why: "You don't need to be ready. You need to be visible.", time: "3 hours to prepare", destKey: "launch" },
  // FIX: no "growth" key existed here, so buildContextualStaticAction()'s
  // STATIC_ACTIONS[stageKey] ?? STATIC_ACTIONS.idea silently fell back to
  // "Talk to 5 people who have this problem before writing any code" for a
  // founder already past launch — the AI-unavailable fallback path was
  // telling a Growth-stage founder to re-do Idea-stage validation.
  growth:     { action: "Call one churned user today — not to win them back, to understand why they left.", message: "Hey [name] — I noticed you stopped using [product]. No sales pitch. I just want to understand what didn't work so I can fix it. 10 minutes?", why: "Retention beats acquisition. Every churn conversation tells you more than another week of dashboards.", time: "1 hour", destKey: "growth" },
  revenue:    { action: "Call one churned user today — not to win them back, to understand why they left.", message: "Hey [name] — I noticed you stopped using [product]. No sales pitch. I just want to understand what didn't work so I can fix it. 10 minutes?", why: "Churn analysis conversations are the highest-leverage activity at revenue stage.", time: "1 hour", destKey: "revenue" },
};

function inferProjectAudience(targetUsers: string, productName: string, description = "", problem = ""): string {
  if (targetUsers.trim()) return targetUsers.trim();
  const haystack = `${productName} ${description} ${problem}`.toLowerCase();
  if (/(consent|privacy|gdpr|compliance|audit)/.test(haystack)) return "data privacy officers or compliance managers";
  if (/(fintech|payment|bank|invoice|accounting|finance)/.test(haystack)) return "finance operators or fintech founders";
  if (/(health|clinic|patient|medical)/.test(haystack)) return "healthcare operators";
  if (/(school|student|teacher|course|learning)/.test(haystack)) return "education operators";
  if (/(shop|commerce|store|retail)/.test(haystack)) return "e-commerce operators";
  return productName.trim() ? `${productName.trim()} target users` : "people in your target segment";
}


function buildContextualStaticAction(
  stageKey: string,
  productName: string,
  targetUsers: string,
  problem: string,
  description: string,
): { action: string; message: string; why: string; time: string; destKey: string } {
  const base = STATIC_ACTIONS[stageKey] ?? STATIC_ACTIONS.idea;
  const audience = inferProjectAudience(targetUsers, productName, description, problem);
  const problemDesc = inferProjectProblem(problem, productName, description);
  return {
    ...base,
    action: `Message 3 ${audience} today - ask about ${problemDesc}, not your idea.`,
    message: `Hi [Name], quick question - I'm researching ${problemDesc} for ${audience}. How are you handling this today, and what is the most frustrating part? I'd value 10 minutes of honest context.`,
    why: `This gives ${productName || "your startup"} real evidence from ${audience} instead of another internal guess.`,
  };
}

const OUTCOME_CHIPS: { id: Outcome; label: string; description: string; color: string; bg: string; border: string }[] = [
  { id: "completed", label: "Completed",         description: "Task fully executed as planned.",        color: "var(--bm-text)",  bg: "var(--bm-bg4)", border: "var(--bm-border3)" },
  { id: "partial",   label: "Partly done",       description: "Incomplete but made progress.",          color: "var(--bm-text)",  bg: "var(--bm-bg4)", border: "var(--bm-border3)" },
  { id: "blocked",   label: "Blocked",           description: "Faced obstacles or issues.",             color: "var(--bm-text)",  bg: "var(--bm-bg4)", border: "var(--bm-border3)" },
  { id: "learned",   label: "Learned something", description: "Didn't execute, but gained a real insight.", color: "var(--bm-text)",  bg: "var(--bm-bg4)", border: "var(--bm-border3)" },
];


// ── Week-one projections — shown in done state on first session ───────────────
const WEEK_ONE_MILESTONES: Record<string, { day: number; milestone: string }[]> = {
  idea: [
    { day: 2, milestone: "You'll have talked to at least 2 real people about your idea — more signal than a week of research." },
    { day: 4, milestone: "BuildMind will have detected your first avoidance pattern and started routing around it." },
    { day: 7, milestone: "You'll have a validated problem statement or evidence it needs changing. Either outcome is the right one." },
  ],
  validation: [
    { day: 2, milestone: "First user commitment recorded — time, money, or workflow change." },
    { day: 4, milestone: "Pattern detected: which type of user responds faster." },
    { day: 7, milestone: "Enough signal to decide whether to build or pivot the value proposition." },
  ],
  mvp: [
    { day: 2, milestone: "Working link in front of at least one real user." },
    { day: 4, milestone: "First friction point documented — the bug or confusion users hit first." },
    { day: 7, milestone: "You'll know whether retention is possible at this quality level." },
  ],
  launch: [
    { day: 2, milestone: "At least one distribution channel tested with real copy." },
    { day: 4, milestone: "Conversion data from the first 10 visitors." },
    { day: 7, milestone: "Enough CAC data to know if the channel is viable." },
  ],
  growth: [
    { day: 2, milestone: "One churned user interviewed — more insight than 50 analytics dashboards." },
    { day: 4, milestone: "Retention pattern surfaced: when users leave and why." },
    { day: 7, milestone: "Single biggest lever identified. BuildMind will focus every task on it." },
  ],
  revenue: [
    { day: 2, milestone: "Revenue leak mapped — where the biggest drop-off in acquisition-to-payment is." },
    { day: 4, milestone: "One pricing conversation completed." },
    { day: 7, milestone: "A testable hypothesis about the biggest revenue constraint." },
  ],
};

// ── Outcome colour helpers ───────────────────────────────────────────────────
const OUTCOME_META: Record<Outcome, { icon: string; label: string; color: string }> = {
  completed: { icon: "✓", label: "Completed",         color: "var(--bm-text2)" },
  partial:   { icon: "–", label: "Partly done",       color: "var(--bm-text2)" },
  blocked:   { icon: "!", label: "Blocked",           color: "var(--bm-text2)" },
  learned:   { icon: "i", label: "Learned something", color: "var(--bm-text2)" },
};

/**
 * Fill the outreach script template with real project values so founders
 * can copy and send immediately without editing brackets.
 */
function hydrateScript(
  template: string,
  productName: string,
  targetUsers: string,
  problem: string,
): string {
  return template
    .replace(/\[product\]/gi, productName || "[product]")
    .replace(/\[ProductName\]/g, productName || "[product]")
    .replace(/\[your product\]/gi, productName || "[your product]")
    .replace(/\[target users\]/gi, targetUsers || "[target users]")
    .replace(/\[problem\]/gi, problem || "[problem]")
    .replace(/\[your problem area\]/gi, problem || "[your problem area]")
    .replace(/\[Problem\]/g, problem || "[problem]");
}

function inferAudienceFromAction(action: string, fallback: string): string {
  if (fallback.trim()) return fallback.trim();
  const match = action.match(/\b(?:to|with)\s+(?:\d+\s+)?(.+?)(?:\s+(?:on|via|today|who|and|while|before|after)|\s+[—-]|[.,]|$)/i);
  return match?.[1]?.trim() || "people in your target segment";
}

function inferTopicFromAction(action: string, problem: string, productName: string): string {
  if (problem.trim()) return problem.trim();
  const about = action.match(/\b(?:about|around|with)\s+(.+?)(?:[.,]|[—-]|\s+today|\s+before|\s+after|$)/i);
  if (about?.[1]?.trim()) return about[1].trim();
  return productName.trim() ? `${productName.trim()} and the problem it solves` : "this workflow";
}

function isGenericDraft(message: string): boolean {
  return /\b(this problem|your problem area|potential users|\[problem\]|\[target users\]|\[your product\])\b/i.test(message);
}

function buildPersonalizedDraftFromAction(action: string, message: string, productName: string, targetUsers: string, problem: string): string {
  const hydrated = hydrateScript(message, productName, targetUsers, problem);
  const audience = inferAudienceFromAction(action, targetUsers);
  const topic = inferTopicFromAction(action, problem, productName);
  const base = !isGenericDraft(hydrated)
    ? hydrated
    : `Hi [Name], quick question - I'm researching ${topic} for ${audience}. How are you handling this today, and what is the most frustrating part? I'd value 10 minutes of honest context.`;
  return base;
}

function useIsMobile() {
  const [isMobile, setIsMobile] = useState(() => typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches);
  useEffect(() => {
    const query = window.matchMedia("(max-width: 767px)");
    const update = () => setIsMobile(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return isMobile;
}

// ── Greeting based on time of day ────────────────────────────────────────────
function getGreeting(): string {
  const h = new Date().getHours();
  if (h < 12) return "Good morning";
  if (h < 17) return "Good afternoon";
  return "Good evening";
}

function localDayKey(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function daysSince(date?: string | null): number {
  if (!date) return 0;
  const created = new Date(date).getTime();
  if (!Number.isFinite(created)) return 0;
  return Math.max(0, Math.floor((Date.now() - created) / (24 * 60 * 60 * 1000)));
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

/** The authenticated owner is established before admitting any scoped project or cached card.
 * Sign-out/account changes unmount the entire private Today tree, including pending requests. */
function TodayProjectScope() {
  const [owner, setOwner] = useState<User | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [authRetry, setAuthRetry] = useState(0);
  useEffect(() => {
    const supabase = createClient();
    let live = true, sequence = 0, expected: string | null | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const verify = () => {
      const n = ++sequence;
      void supabase.auth.getUser().then(({ data, error }) => {
        if (!live || n !== sequence) return;
        const user = !error && data.user && (expected === undefined || expected === data.user.id) ? data.user : null;
        if (user) { expected = user.id; storage.onSignIn(user.id); }
        setOwner(user); setAuthChecked(true);
      }).catch(() => { if (live && n === sequence) { setOwner(null); setAuthChecked(true); } });
    };
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      const next = session?.user?.id ?? null;
      if (expected === undefined && event === "INITIAL_SESSION") { expected = next; return; }
      if (expected === next) return;
      expected = next; ++sequence; clearTimeout(timer);
      setOwner(null); setAuthChecked(!next);
      if (next) timer = setTimeout(verify, 0); // do not fetch inside the Auth lock
    });
    verify();
    return () => { live = false; ++sequence; clearTimeout(timer); subscription.unsubscribe(); };
  }, [authRetry]);
  if (!owner) return <div className="mx-auto max-w-[820px] p-6" role={authChecked ? "alert" : "status"}>{authChecked ? <>Could not verify your account. <button className="bm-readable-control" onClick={() => { setAuthChecked(false); setAuthRetry(n => n + 1); }}>Retry</button></> : "Checking your account…"}</div>;
  return <TodayOwnedProjectScope key={owner.id} owner={owner} />;
}
function TodayOwnedProjectScope({ owner }: {owner: User}) {
  const { data: summaries = [], isLoading, isError, refetch } = useProjectSummariesQuery(owner.id);
  const activeProjectId = useActiveProjectId();
  const [dayKey, setDayKey] = useState(() => localDayKey());
  useEffect(() => {
    const sync = () => setDayKey(localDayKey());
    const timer = setInterval(sync, 30_000);
    window.addEventListener("focus", sync); document.addEventListener("visibilitychange", sync);
    return () => { clearInterval(timer); window.removeEventListener("focus", sync); document.removeEventListener("visibilitychange", sync); };
  }, []);
  const project = useMemo(() => activeProjectId ? summaries.find(item => item.id === activeProjectId) ?? null : selectActiveProject(summaries, null), [summaries, activeProjectId]);
  if (isError && !summaries.length) return <div role="alert" className="mx-auto max-w-[820px] p-6">Could not load your project. <button className="bm-readable-control" onClick={() => void refetch()}>Retry</button></div>;
  return <TodayContent key={JSON.stringify([owner.id, project?.id, project?.startup_stage, dayKey])} owner={owner} dayKey={dayKey} summaries={summaries} project={project} activeProjectId={project?.id ?? null} isLoading={isLoading} />;
}

function TodayContent({ owner, dayKey, summaries, project, activeProjectId, isLoading }: {
  owner: User; dayKey: string;
  summaries: NonNullable<ReturnType<typeof useProjectSummariesQuery>["data"]>;
  project: ReturnType<typeof selectActiveProject>;
  activeProjectId: string | null;
  isLoading: boolean;
}) {
  const isMobile = useIsMobile();
  const router = useRouter();
  const searchParams = useSearchParams();
  const isFirstSession = searchParams.get("first_session") === "true";
  const queryClient = useQueryClient();
  const { plan, isLoading: planLoading } = usePlan();
  const [uiMode, setUIMode] = useUIMode();
  const [copied, setCopied] = useState(false);
  const [shared, setShared] = useState(false);
  const [selectedChannel, setSelectedChannel] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(() => readLocalTodayState(localStorage, owner.id).checkinDay === dayKey);
  const [evidenceCueEnabled,setEvidenceCueEnabled]=useState(false);
  const [saveError, setSaveError] = useState("");
  const [doneInfo, setDoneInfo] = useState<{ outcome: Outcome | null; first: boolean }>({ outcome: null, first: false });
  const [streak, setStreak] = useState(0);
  // Ref guard — prevents iOS double-tap from firing handleCheckIn twice
  const checkInFired = useRef(false);
  const [pendingTodayCheckIn, setPendingTodayCheckIn] = useState<PendingTodayCheckIn | null>(null);
  const [confirmingPending, setConfirmingPending] = useState(false);
  const [pendingReceiptMessage, setPendingReceiptMessage] = useState("");
  // Opened from the notification's "Done" button: ask once, never mark anything silently.
  const quickDoneRequested = searchParams.get("quickdone") === "1";
  const [quickDoneOpen, setQuickDoneOpen] = useState(false);
  const accountCreatedAt = owner.created_at ?? null;
  const accountAgeDays = daysSince(accountCreatedAt);
  // A founder in their first days with nothing finished yet sees the task and nothing else.
  const firstRun = accountCreatedAt !== null && accountAgeDays < 3 && (project?.tasksCompleted ?? 0) === 0;
  const executionScriptRef = useRef<HTMLDivElement | null>(null);
  // The "How did it go?" card sits below the task. A button that follows the founder until they reach it
  // means nobody has to hunt for the check-in.
  const [checkinEl, setCheckinEl] = useState<HTMLDivElement | null>(null);
  const [checkinInView, setCheckinInView] = useState(false);
  // The floating reflect button waits until the founder has scrolled, so it never sits on the first-screen controls.
  const [scrolledPastFold, setScrolledPastFold] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolledPastFold(window.scrollY > 320);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  useEffect(() => {
    if (!checkinEl || typeof IntersectionObserver === "undefined") { setCheckinInView(false); return; }
    const io = new IntersectionObserver(([e]) => setCheckinInView(e.isIntersecting), { threshold: 0.25 });
    io.observe(checkinEl);
    return () => io.disconnect();
  }, [checkinEl]);
  const actionCardRef = useRef<HTMLDivElement | null>(null);
  const userId = owner.id;
  const pendingStorageKey = userId && project?.id ? `bm_pending_today_checkin_${userId}_${project.id}` : null;
  useEffect(() => {
    setPendingTodayCheckIn(pendingStorageKey ? storage.getJSON<PendingTodayCheckIn | null>(pendingStorageKey, null) : null);
    setPendingReceiptMessage("");
  }, [pendingStorageKey]);
  const meta = owner.user_metadata ?? {};
  const displayName = (meta.full_name as string) || (meta.name as string) || owner.email?.split("@")[0] || null;
  // Founder archetype — light presence on the daily page (see /memory for
  // the full explanation). This is one query for one string array, kept
  // deliberately separate from the big data-loading effects below so it
  // can't interfere with task loading if it ever fails.
  const [archetypeTags, setArchetypeTags] = useState<string[]>([]);
  const [stageNudge, setStageNudge] = useState<{
    currentStage: string; nextStage: string; projectId: string | null;
    completed: number; total: number;
    tier: "checklist_only" | "ready"; evidenceFilled: number | null; evidenceTotal: number | null;
    reason: string;
  } | null>(null);
  // Page-coherence: XP/level chip in the always-visible header, so leveling
  // up feels like a consequence of using Today rather than a fact you only
  // discover by remembering Achievements exists as a separate page.
  const [levelInfo, setLevelInfo] = useState<{ level: number; title: string } | null>(null);

  // AI-personalised action state
  const [aiAction, setAiAction] = useState<ActionData | null>(null);
  // Only a verified owner and selected project can see this read-only saved title.
  // It is never an execution/check-in identity until authoritative reads succeed.
  const [savedPreview, setSavedPreview] = useState<ActionData | null>(() => {
    if (!project?.id) return null;
    const scope = { ownerId: userId, projectId: project.id, stage: project.startup_stage ?? "Idea", day: dayKey };
    const local = readLocalTodayState<ActionData>(localStorage, userId);
    return scopedTodayCache(local.cache, scope, isActionData, local)?.data ?? null;
  });
  // Radar: always-on status, and the takeover when something cannot wait (lib/radar/urgency.ts).
  const radar = useRadarSignal(project?.id ?? null);
  // Radar keeps its own bar only when there is something to act on (set-up needed, due soon, or it took over the task).
  // The quiet states, watching or empty, become one line in the status ticker.
  const radarNeedsBar = radar.setup || radar.signal.level === "takeover" || radar.signal.level === "soon" || Boolean(aiAction?.radarItemId);
  const radarQuiet = radarNeedsBar || radar.items === null ? null
    : radar.signal.level === "watching" ? { text: `Radar watching · ${radar.signal.tracked} tracked`, href: "/radar", cta: "Open" }
    : { text: "Radar is empty. Add a grant, event, meeting or person and it will start shaping Today.", href: "/radar", cta: "Add one" };
  const [radarOriginal, setRadarOriginal] = useState<ActionData | null>(null);
  const [recentOutcomes, setRecentOutcomes] = useState<Array<{ action_shown: string; outcome: string; outcome_note: string | null; evidence_match_score: number | null; outcome_recorded_at: string | null }>>([]);
  const [debtSuppression, setDebtSuppression] = useState<DebtSuppression | null>(null);
  const [aiUsage, setAiUsage] = useState<{ monthlyUsed: number; monthlyLimit: number; unlimited: boolean } | null>(null);
  const [actionLoading, setActionLoading] = useState(false);
  // False until the saved-task checks (or generation) have finished once, so the baseline never flashes first.
  const [actionChecked, setActionChecked] = useState(false);
  const [replacingTask, setReplacingTask] = useState(false);
  const [swapStatus, setSwapStatus] = useState<"pending" | "unconfirmed" | null>(null);
  const swapInFlight = useRef(false);
  const scopeMounted = useRef(false);
  useLayoutEffect(() => {
    scopeMounted.current = true;
    return () => { scopeMounted.current = false; };
  }, []);
  const swapView = useRef({ aiAction, userId, projectId: project?.id, actionLoading, replacingTask });
  useLayoutEffect(() => {
    swapView.current = { aiAction, userId, projectId: project?.id, actionLoading, replacingTask };
  }, [aiAction, userId, project?.id, actionLoading, replacingTask]);
  // FIX (task-repeat bug): holds the task text just rejected via "Replace
  // this task" so the next generation call can tell the server to exclude
  // it. A ref (not state) since it only needs to be read inside the
  // generation effect, not trigger a re-render on its own.
  const lastRejectedActionRef = useRef<string | null>(null);
  const lastSwapRef = useRef<{ reason: string | null; mode: string } | null>(null);
  const [forceActionRefresh, setForceActionRefresh] = useState(0);
  const [retryAction, setRetryAction] = useState(0);
  // Progressive streaming label — shows which agent is currently running
  const [streamLabel, setStreamLabel] = useState<string | null>(null);
  // True only when BOTH the SSE stream and the JSON fallback fail to
  // produce a real action — i.e. actionData is about to silently fall back
  // to STATIC_ACTIONS with no signal to the founder. Distinct from
  // actionData.isAI === false, which also covers the (fine) low-confidence
  // calibration case.
  const [aiFetchFailed, setAiFetchFailed] = useState(false);
  const [aiFailure, setAiFailure] = useState<AiFailure | null>(null);
  useEffect(() => {
    if (!quickDoneRequested || !aiAction?.action) return;
    let doneToday = false;
    try { doneToday = Boolean(storage.get(`bm_task_done_${localDayKey()}`)); } catch { /* ask anyway */ }
    if (!doneToday) setQuickDoneOpen(true);
  }, [quickDoneRequested, aiAction?.action]);
  // Last real (isAI: true) action this session produced — used only for
  // "Use last recommendation" on the unavailable screen. Not persisted;
  // if nothing has succeeded yet this session, the button doesn't render.
  const lastGoodActionRef = useRef<ActionData | null>(null);

  // Milestone Break interstitial — fires after milestone/stage change
  const [milestoneBreak, setMilestoneBreak] = useState<MilestoneBreakResult | null>(null);
  const [milestoneBreakDismissed, setMilestoneBreakDismissed] = useState(false);

  // Stage eligibility is a review prompt, never an automatic mutation.
  const [transitionEligible, setTransitionEligible] = useState<{
    current_stage: string; next_stage: string; completed: number; total: number;
    tier: "checklist_only" | "ready"; evidenceFilled: number | null; evidenceTotal: number | null;
    reason: string;
  } | null>(null);

  // Editable draft — pre-filled with real project values
  const [draftMessage, setDraftMessage] = useState<string | null>(null);

  // Yesterday's stored reflection — drives the causal thread UI

  // Pattern detection — surfaces after check-in
  const [activePattern, setActivePattern] = useState<{ signal: string; message: string; severity: string } | null>(null);

  // Morning briefing
  const [briefingAvailable, setBriefingAvailable] = useState(false);
  const [morningBriefing, setMorningBriefing] = useState<MorningBriefing | null>(null);
  const [showBriefingModal, setShowBriefingModal] = useState(false);
  // What the briefing fetch for the open project came back with. Anything but "ready" shows a notice, never another project's text.
  const [briefingStatus, setBriefingStatus] = useState<"idle" | "loading" | "ready" | "stale" | "failed">("idle");
  const [briefingTry, setBriefingTry] = useState<{ n: number; refresh: boolean; projectId?: string }>({ n: 0, refresh: false });

  // Recovery Mode — shown when founder has 3+ days of momentum decay,
  // or when a churn-risk signal cluster crosses shouldTriggerRiskInterrupt()
  // (lib/riskSignals.ts). recoveryActive gates RecoveryModeCard (the
  // ongoing active state); riskAssessment + the dismiss flag gate
  // ChurnRiskInterrupt (the one-time detection prompt).
  const [recoveryProjectId, setRecoveryProjectId] = useState<string | null>(null);
  const [recoveryOfferProjectId, setRecoveryOfferProjectId] = useState<string | null>(null);
  const recoveryActive = Boolean(project?.id && recoveryProjectId === project.id);
  const [momentumScoreForTicker, setMomentumScoreForTicker] = useState<number | null>(null);
  const [riskAssessment, setRiskAssessment] = useState<ChurnRiskAssessment | null>(null);
  const [riskInterruptDismissed, setRiskInterruptDismissed] = useState(false);
  const [signalHistoryRefreshKey, setSignalHistoryRefreshKey] = useState(0);
  const [blockerInsight, setBlockerInsight] = useState<{
    id: string; title: string; body: string; action_redirect: string | null;
  } | null>(null);
  const [recoveryChecked, setRecoveryChecked] = useState(false);

  // Momentum decay banner — shown when score dropped 5+ pts this week
  const [decayDrop, setDecayDrop] = useState<number | null>(null);
  const [decayDismissed, setDecayDismissed] = useState(false);

  // Cognitive load — founder reports their capacity today
  const [cogLoad, setCogLoad] = useState<"low" | "normal" | "high" | null>(null);
  const [cogLoadSaved, setCogLoadSaved] = useState(false);

  // Push permission prompt — shown once after first check-in complete
  const [showPushPrompt, setShowPushPrompt] = useState(false);

  // Win attribution

  useEffect(() => {
    fetch("/api/ai/usage-status", { cache: "no-store" })
      .then(r => r.ok ? r.json() : null)
      .then((d: { ok?: boolean; monthlyUsed?: number; monthlyLimit?: number; unlimited?: boolean } | null) => {
        // FIX: previously `d.monthlyLimit ?? 30` silently rendered a fabricated
        // "30 remaining" banner whenever the response was missing fields —
        // indistinguishable from a real 30-remaining state. Now only trust the
        // response when it explicitly succeeded AND returned real numbers;
        // otherwise leave aiUsage as null so the banner stays hidden rather
        // than showing a made-up number.
        if (d && d.ok && typeof d.monthlyUsed === "number" && typeof d.monthlyLimit === "number") {
          setAiUsage({ monthlyUsed: d.monthlyUsed, monthlyLimit: d.monthlyLimit, unlimited: d.unlimited ?? false });
        } else if (d && !d.ok) {
          console.warn("[usage-status] request succeeded but returned an error payload:", d);
        }
      })
      .catch(() => {});

    // "What happened last time" — cheap, read-only, no AI call. See
    // app/api/founder-context/recent-outcomes/route.ts.
    fetch("/api/founder-context/recent-outcomes", { cache: "no-store" })
      .then(r => r.ok ? r.json() : null)
      .then((d: { ok?: boolean; outcomes?: typeof recentOutcomes } | null) => {
        if (d?.ok && Array.isArray(d.outcomes)) setRecentOutcomes(d.outcomes);
      })
      .catch(() => {});

    // The morning briefing is fetched per project: see the effect keyed to project?.id below.

    // ── Restore saved cognitive load from today ─────────────────────────────
    const todayKey = new Date().toISOString().slice(0, 10);
    const savedCogLoad = typeof localStorage !== "undefined"
      ? localStorage.getItem(`bm_cog_load_${todayKey}`) as "low" | "normal" | "high" | null
      : null;
    if (savedCogLoad) { setCogLoad(savedCogLoad); setCogLoadSaved(true); }
  }, []);

  // Recovery evidence is scoped to the selected project; ignore delayed responses after switching.
  const selectedRecoveryProjectId = project?.id;
  const recoveryProjectRef = useRef(selectedRecoveryProjectId);
  recoveryProjectRef.current = selectedRecoveryProjectId;
  useEffect(() => {
    if (!selectedRecoveryProjectId) return;
    let current=true;
    fetch(`/api/recovery-mode?projectId=${encodeURIComponent(selectedRecoveryProjectId)}`,{cache:"no-store"})
      .then(r=>r.ok?r.json():null).then(d=>{
        if(!current||!d?.ok)return;
        setRecoveryProjectId(d.recoveryActive && d.projectId===selectedRecoveryProjectId?selectedRecoveryProjectId:null);
        setRecoveryOfferProjectId(d.offerInactivityRecovery?selectedRecoveryProjectId:null);
        if(typeof d.momentumScore==="number"){
          setMomentumScoreForTicker(d.momentumScore);
          setDecayDrop(!d.recoveryActive&&d.momentumScore<50?50-d.momentumScore:null);
        }
      }).catch(()=>{}).finally(()=>{if(current)setRecoveryChecked(true);});
    return()=>{current=false;};
  },[selectedRecoveryProjectId]);

  // ── Morning briefing — project-scoped. It makes claims about one project (stage, gap, risk), so it is
  // cleared when the open project changes and a late reply for the previous project is dropped.
  const briefingProjectId = project?.id;
  const openProjectRef = useRef(briefingProjectId);
  openProjectRef.current = briefingProjectId;
  useEffect(() => {
    let cancelled = false;
    setMorningBriefing(null);
    setBriefingAvailable(false);
    setShowBriefingModal(false);
    setBriefingStatus("idle");
    // Fetch dismiss date first (fast), then briefing (slow — may generate)
    // Wrapped in async IIFE since useEffect callbacks cannot be async directly.
    //
    // FIX: skip entirely on a user's first session. isFirstSession existed
    // but was previously only used for copy tweaks — the briefing modal fired
    // regardless, showing a brand-new user a "morning briefing" with zero
    // real history to summarize, stacked on top of their first task and the
    // push-permission prompt below. All within ~1.5s of landing on mobile.
    if (!isFirstSession && briefingProjectId) void (async () => {
      const today = new Date().toISOString().slice(0, 10);

      // Step 1: check server dismiss state immediately (fast DB read)
      let serverDismissedToday = false;
      try {
        const memRes = await fetch("/api/founder-memory", { cache: "no-store", credentials: "include" });
        if (memRes.ok) {
          const mem = await memRes.json() as { data?: { briefing_dismissed_date?: string } } | null;
          serverDismissedToday = mem?.data?.briefing_dismissed_date === today;
        }
      } catch { /* non-fatal */ }

      // Step 2: if already dismissed today, skip the briefing fetch entirely
      if (serverDismissedToday || cancelled) return;

      // Step 3: fetch briefing (may trigger AI generation — can take several seconds)
      setBriefingStatus("loading");
      try {
        const briefingRes = await fetch(`/api/morning-briefing?projectId=${encodeURIComponent(briefingProjectId)}&dayKey=${localDayKey()}${briefingTry.refresh && briefingTry.projectId === briefingProjectId ? "&refresh=1" : ""}`, { cache: "no-store" });
        const body = await briefingRes.json() as { ok?: boolean; stale?: boolean; data?: MorningBriefing | null; upgradePrompt?: boolean };

        // A reply for a project that is no longer open is dropped (cancelled), never shown.
        if (cancelled) return;
        // Only a briefing written for this project and day is shown. Otherwise say so, never another project's text.
        if (briefingRes.status === 200 && body?.ok && body?.data && acceptBriefingReply(openProjectRef.current, briefingProjectId, body.data)) {
          setMorningBriefing(body.data);
          setBriefingAvailable(true);
          setShowBriefingModal(true);
          setBriefingStatus("ready");
        } else if (briefingRes.status === 200 && body?.stale) {
          setBriefingStatus("stale");
        } else if (briefingRes.status === 403 && body?.upgradePrompt === true) {
          setBriefingAvailable(true);
          setShowBriefingModal(true);
          setBriefingStatus("idle");
        } else {
          setBriefingStatus("failed");
        }
      } catch { if (!cancelled) setBriefingStatus("failed"); }
    })();
    return () => { cancelled = true; };
  }, [briefingProjectId, isFirstSession, briefingTry]);

  // ── Churn risk check — project-scoped, so it re-runs when the active
  // project changes. Drives ChurnRiskInterrupt (see lib/riskSignals.ts). ──
  useEffect(() => {
    if (!project?.id) { setRiskAssessment(null); return; }
    const todayKey = new Date().toISOString().slice(0, 10);
    const dismissedKey = `bm_risk_interrupt_dismissed_${project.id}_${todayKey}`;
    setRiskInterruptDismissed(storage.get(dismissedKey) === "1");

    fetch(`/api/risk-signals?projectId=${encodeURIComponent(project.id)}`, { cache: "no-store" })
      .then(r => r.ok ? r.json() : null)
      .then((d: { ok?: boolean; assessment?: ChurnRiskAssessment } | null) => {
        if (d?.ok && d.assessment) setRiskAssessment(d.assessment);
      })
      .catch(() => {});
  }, [project?.id]);

  // Founder archetype — isolated fetch, doesn't gate or block anything else on this page.
  useEffect(() => {
    if (!userId) return;
    const supabase = createClient();
    Promise.resolve(
      supabase.from("founder_memory").select("personality_tags").eq("user_id", userId).maybeSingle(),
    )
      .then(({ data }) => {
        if (Array.isArray(data?.personality_tags)) setArchetypeTags(data.personality_tags as string[]);
      })
      .catch(() => {});
  }, [userId]);

  // Stage-transition nudge — isolated fetch, same non-blocking pattern as
  // the archetype badge above. Reads founder_context.pending_stage_transition,
  // which lib/server/stageTransition.ts's single canonical detector keeps
  // current (written after every task completion and every reflection —
  // see that file's header comment). Previously this only surfaced on the
  // project page, requiring a visit there to discover it existed at all.
  useEffect(() => {
    if (!userId) return;
    const supabase = createClient();
    Promise.resolve(
      supabase.from("founder_context").select("pending_stage_transition").eq("user_id", userId).maybeSingle(),
    )
      .then(({ data }) => {
        const pending = (data as { pending_stage_transition?: {
          project_id?: string; current_stage?: string; recommended_stage?: string | null;
          stage_milestones_completed?: number; stage_milestones_total?: number;
          readiness_tier?: string; evidence_filled?: number | null; evidence_total?: number | null;
          reason?: string;
        } | null } | null)?.pending_stage_transition;
        if (pending?.recommended_stage) {
          setStageNudge({
            currentStage: pending.current_stage ?? "",
            nextStage: pending.recommended_stage,
            projectId: pending.project_id ?? null,
            completed: pending.stage_milestones_completed ?? 0,
            total: pending.stage_milestones_total ?? 0,
            tier: pending.readiness_tier === "ready" ? "ready" : "checklist_only",
            evidenceFilled: pending.evidence_filled ?? null,
            evidenceTotal: pending.evidence_total ?? null,
            reason: pending.reason ?? "",
          });
        }
      })
      .catch(() => {});
  }, [userId]);

  // Level chip — client-only read (localStorage XP, now server-verified
  // before ever being committed there per the achievements fix, so this is
  // trustworthy without its own network round-trip). Re-reads whenever an
  // achievement toast fires so leveling up updates the header live.
  useEffect(() => {
    const read = () => {
      try { setLevelInfo(xpToLevel(getTotalXP())); } catch {}
    };
    read();
    window.addEventListener("storage", read);
    window.addEventListener("bm_achievement_unlocked", read);
    return () => {
      window.removeEventListener("storage", read);
      window.removeEventListener("bm_achievement_unlocked", read);
    };
  }, []);

  useEffect(() => {
    let live = true;
    syncStreakFromServer().then(s => { if (live) setStreak(s); }).catch(() => { if (live) setStreak(getStoredStreak()); });
    syncUrgencyFromServer().catch(() => {});
    persistBehaviorState({ tz_offset_minutes: -new Date().getTimezoneOffset() }, userId).catch(() => {});
    fetch("/api/blocker-insight").then(r => r.json()).then((json: { data?: { id: string; title: string; body: string; action_redirect: string | null } | null }) => {
      if (live && json?.data) setBlockerInsight(json.data);
    }).catch(() => {});
    return () => { live = false; };
  }, [userId]);

  // Fetch personalised action from AI once we have project data
  useEffect(() => {
    const abortController = new AbortController();
    const { signal } = abortController;

    void (async () => {
    if (!project) return;
    const projectId = project.id;
    if (!userId || !projectId) return;
    setActionChecked(false);
    setActionLoading(false);
    setAiFetchFailed(false);
    if (forceActionRefresh > 0) { setAiAction(null); setSavedPreview(null); setDebtSuppression(null); lastGoodActionRef.current = null; }

    // ── Fetch pending milestone-break interstitial ──────────────────────────
    // Stored by /api/ai/milestone-break in founder_memory.pending_milestone_break
    // (see migration 20260521000001_founder_memory_weekly_loop.sql). Must fetch
    // /api/founder-memory here, not /api/founder-context — the founder_context
    // table has no such column, and its route even mis-lists this field as a
    // boolean (app/api/founder-context/route.ts:65), so this fetch could never
    // have found the real value.
    fetch("/api/founder-memory", { cache: "no-store", signal })
      .then(r => r.ok ? r.json() : null)
      .then((ctx: { data?: { pending_milestone_break?: string } } | null) => {
        if (signal.aborted || !ctx?.data?.pending_milestone_break) return;
        try {
          const breakData = JSON.parse(ctx.data.pending_milestone_break) as MilestoneBreakResult;
          // Only show if generated within the last 24 hours and not already dismissed
          const age = Date.now() - new Date(breakData.generated_at).getTime();
          const dismissKey = `bm_milestone_break_dismissed_${breakData.generated_at}`;
          if (age < 24 * 60 * 60 * 1000 && !storage.get(dismissKey)) {
            setMilestoneBreak(breakData);
          }
        } catch { /* malformed */ }
      })
      .catch(() => {});

    const today = dayKey;
    const currentStage = project.startup_stage ?? "Idea";
    const cacheKey = `bm_today_action_cache_${userId}`;
    const timeKey = `bm_today_action_cache_ts_${userId}`;
    const scope = { ownerId: userId, projectId, stage: currentStage, day: today };
    const checkinKey = `bm_checkin_done_date_${userId}`;
    const forceRefresh = forceActionRefresh > 0;
    const local = readLocalTodayState<ActionData>(localStorage, userId);
    const {cache: localCache, reflectionTime: lastReflectionTime, cacheTime: cachedAt} = local;
    const checkedIn = () => readLocalTodayState<ActionData>(localStorage, userId).checkinDay === today;
    const current = () => !signal.aborted && localDayKey() === today && localStorage.getItem("bm_active_user_id") === userId;
    if (done || checkedIn()) {
      setSavedPreview(null); setDone(true);
      try {
        const state = await readTodayBehavior<{ in_app_evidence_cue?: boolean; today_action?: StoredReflection }>(signal, userId);
        if (!current()) return;
        setEvidenceCueEnabled(state.in_app_evidence_cue === true);
        if (state.today_action?.outcome) storage.setJSON("bm_today_action", state.today_action);
      } catch { /* completed day remains completed; do not generate */ }
      return;
    }
    // Show the last saved title now, not after the network pin lookup. No controls
    // are enabled for this preview, and a new pin/check-in always takes priority.
    const preview = scopedTodayCache(localCache, scope, isActionData, { reflectionTime: lastReflectionTime, cacheTime: cachedAt, force: forceRefresh });
    setSavedPreview(preview?.data ?? null);
    type Behavior = { checkin_done_date?: string; today_action?: StoredReflection; today_action_cache?: CachedTodayAction | null; in_app_evidence_cue?: boolean };
    const [stateResult, pinResult] = await Promise.allSettled([
      readTodayBehavior<Behavior>(signal, userId),
      fetch(`/api/today/pinned?project=${encodeURIComponent(projectId)}&expectedOwner=${encodeURIComponent(userId)}`, { cache: "no-store", signal }).then(async r => {
        if (!r.ok) throw Error("Pin unavailable");
        const j = await r.json(); if (j?.ok !== true || !("pin" in j)) throw Error("Pin unavailable");
        return j.pin;
      }),
    ]);
    if (!current()) return;
    if (stateResult.status !== "fulfilled") {
      // Unknown check-in/cache is not an empty cache: never spend AI or
      // resurrect a recommendation from a failed read.
      setSavedPreview(null); setAiFailure(classifyAiFailure({ offline: typeof navigator !== "undefined" && !navigator.onLine })); setAiFetchFailed(true); return;
    }
    const state = stateResult.value;
    setEvidenceCueEnabled(state.in_app_evidence_cue === true);
    if (state.today_action?.outcome) storage.setJSON("bm_today_action", state.today_action);
    if (state.checkin_done_date === today || checkedIn()) {
      storage.set(checkinKey, today); storage.set("bm_checkin_done_date", today);
      storage.remove(cacheKey); storage.remove(timeKey);
      setSavedPreview(null); setDone(true); return;
    }
    const chosen = pinResult.status === "fulfilled" ? pinResult.value : null;
    setPin(chosen ?? null);
    if (chosen?.test) {
      const pct = typeof chosen.predictedHold === "number" ? ` (rated about ${Math.round(chosen.predictedHold * 100)}% likely to hold)` : "";
      const data: ActionData = { action: chosen.test, message: "", why: `You chose this from your Break My Startup teardown${pct}: "${chosen.title}".`, time: "", isAI: true, pinId: chosen.actionId, ...(chosen.provenWrongIf ? {doneWhen:`The assumption is wrong if: ${chosen.provenWrongIf}`} : {}) };
      setSavedPreview(null); setAiAction(data); setAiFetchFailed(false); lastGoodActionRef.current = data; return;
    }
    if (pinResult.status !== "fulfilled") { setSavedPreview(null); setAiFailure(classifyAiFailure({})); setAiFetchFailed(true); return; }
    const serverCache = state.today_action_cache;
    const sameInstance = Boolean(serverCache?.instance && serverCache.instance === localCache?.instance && serverCache.data?.action === localCache?.data?.action);
    const confirmedCache = scopedTodayCache(serverCache, scope, isActionData, { reflectionTime: lastReflectionTime, cacheTime: sameInstance ? cachedAt : 0, force: forceRefresh });
    if (confirmedCache) {
      // The server is authoritative, including the exact receipt identity/instance.
      // Only the presentation preview was optimistic; do not overwrite the row.
      storage.setJSON(cacheKey, confirmedCache);
      const ts = Date.parse(confirmedCache.generatedAt ?? ""); if (Number.isFinite(ts)) storage.set(timeKey, String(ts));
      const data = { ...confirmedCache.data, isAI: true };
      setAiAction(data); setSavedPreview(null); setAiFetchFailed(false); lastGoodActionRef.current = data; return;
    }
    setSavedPreview(null); storage.remove(cacheKey); storage.remove(timeKey);
    if (!current() || checkedIn()) { if (checkedIn()) setDone(true); return; }
    // Clear only the explicitly rejected cache on an actual requested refresh.
    // Do not delete another project's server cache on normal re-entry.
    if (forceRefresh && state.today_action_cache?.projectId === projectId && state.today_action_cache?.date === today) await persistBehaviorState({ today_action_cache: null }, userId).catch(() => {});
    if (!current() || checkedIn()) { if (checkedIn()) setDone(true); return; }
    setActionLoading(true);

    const pendingMilestones = project.pendingMilestones ?? [];
    const pendingTasks = project.pendingTasks ?? [];

    const requestBody = JSON.stringify({
      userId,
      projectId,
      stage: currentStage,
      pendingMilestones,
      pendingTasks,
      completionRate: project.completion_rate ?? 0,
      // FIX (task-repeat bug): tells the server which task was just
      // rejected via "Replace this task" so buildDecisionState() can
      // exclude it from candidate ranking instead of re-picking it.
      clientHour: new Date().getHours(),
      excludeAction: lastRejectedActionRef.current ?? undefined,
      swap: lastRejectedActionRef.current ? (lastSwapRef.current ?? undefined) : undefined,
      // The server stamps the cached task with THIS day key so the cache check
      // above (local day) and the server's stamp can never disagree (lib/dayKey.ts).
      dayKey: today,
    });

    // ── Streaming path (SSE) ─────────────────────────────────────────────────
    // Uses /api/ai/today-action/stream for progressive token delivery.
    // Cuts perceived latency from 15–20s to "instant with words appearing."
    // Falls back to the non-streaming JSON route on any SSE failure.
    let streamSucceeded = false;
    try {
      const streamRes = await fetch("/api/ai/today-action/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: requestBody,
        signal,
      });

      if (streamRes.ok && streamRes.body) {
        const reader = streamRes.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        outer: while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          if (!current() || checkedIn()) { reader.cancel(); if (checkedIn()) setDone(true); break; }
          buffer += decoder.decode(value, { stream: true });

          const parts = buffer.split("\n\n");
          buffer = parts.pop() ?? "";

          for (const part of parts) {
            const eventMatch = part.match(/^event:\s*(\S+)/m);
            const dataMatch  = part.match(/^data:\s*(.+)/m);
            if (!eventMatch || !dataMatch) continue;
            const event = eventMatch[1];
            let payload: unknown;
            try { payload = JSON.parse(dataMatch[1]); } catch { continue; }

            // Surface agent progress so the UI shows live step labels
            if ((event === "agent_a" || event === "agent_b" || event === "agent_c") && payload && typeof payload === "object") {
              const p = payload as { status?: string; label?: string };
              if (p.status === "running" && p.label) {
                setStreamLabel(p.label);
              }
            }

            if (event === "done" && payload && typeof payload === "object") {
              const p = payload as Record<string, unknown>;
              const debtData = unwrapDebtPayload(p);
              if (debtData && current() && !checkedIn()) {
                setDebtSuppression(debtData);
                setAiAction(null);
                setStreamLabel(null);
                streamSucceeded = true;
                break outer;
              }
              const actionData = unwrapActionPayload(p);
              if (!actionData) break outer;
              if (current() && !checkedIn()) {
                setAiAction(actionData);
                setAiFetchFailed(false);
                lastGoodActionRef.current = actionData;
                setStreamLabel(null);
                // FIX (task-repeat bug): clear the rejection once a new
                // action has actually been generated — otherwise this same
                // task text would stay excluded forever, including on
                // tomorrow's fresh generation.
                lastRejectedActionRef.current = null;
                const cacheValue = { date: today, projectId, stage: currentStage, data: actionData, instance: newActionInstance(), generatedAt: new Date().toISOString() };
                const nowTs = Date.now().toString();
                storage.setJSON(cacheKey, cacheValue);
                if (userId) storage.set(`bm_today_action_cache_ts_${userId}`, nowTs);
                persistBehaviorState({ today_action_cache: cacheValue }, userId);
              }
              streamSucceeded = true;
              break outer;
            }
            if (event === "error") break outer;
          }
        }
      }
    } catch { /* SSE unavailable — fall through to JSON fallback */ }

    // ── JSON fallback ────────────────────────────────────────────────────────
    if (!streamSucceeded && current() && !checkedIn()) {
      // FIX (first-load "Intelligence not available"): a single transient
      // failure on first load (session/cookies still settling, the stream
      // having just generated and cached server-side, a cold function) used
      // to flip straight to the failure card, while navigating away and back
      // succeeded via the server cache. Now we retry with backoff and re-check
      // the server cache before declaring failure. Aborted runs never set it.
      const applyAction = (actionData: NonNullable<ReturnType<typeof unwrapActionPayload>>) => {
        setDebtSuppression(null);
        setAiAction(actionData);
        setAiFetchFailed(false);
        lastGoodActionRef.current = actionData;
        lastRejectedActionRef.current = null;
        const cacheValue = { date: today, projectId, stage: currentStage, data: actionData, instance: newActionInstance(), generatedAt: new Date().toISOString() };
        storage.setJSON(cacheKey, cacheValue);
        if (userId) storage.set(`bm_today_action_cache_ts_${userId}`, Date.now().toString());
        persistBehaviorState({ today_action_cache: cacheValue }, userId);
      };
      const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
      let resolved = false;
      const delays = [0, 1500, 3500];
      let lastFailure: AiFailure | null = null;
      for (let attempt = 0; attempt < delays.length && !resolved; attempt++) {
        if (delays[attempt]) await sleep(delays[attempt]);
        if (signal.aborted) return;
        try {
          // Before a second model request, the stream may already have saved
          // an action, or the founder may have checked in on another device.
          const sc = await readTodayBehavior<Behavior>(signal, userId);
          if (!current()) return;
          if (sc.checkin_done_date === today || checkedIn()) { setDone(true); return; }
          const c = scopedTodayCache(sc.today_action_cache, scope, isActionData, { reflectionTime: lastReflectionTime });
          // A forced replacement must not adopt the exact rejected cache if
          // it is still present after an ambiguous response.
          if (c && (!forceRefresh || c.instance !== serverCache?.instance || c.data.action !== serverCache?.data?.action)) {
            storage.setJSON(cacheKey, c);
            const ts = Date.parse(c.generatedAt ?? ""); if (Number.isFinite(ts)) storage.set(timeKey, String(ts));
            setDebtSuppression(null); setAiAction({ ...c.data, isAI: true }); setAiFetchFailed(false);
            lastGoodActionRef.current = { ...c.data, isAI: true }; resolved = true; break;
          }
          const r = await fetch("/api/ai/today-action", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: requestBody,
            signal,
          });
          if (!r.ok) {
            const body = await r.json().catch(() => null);
            lastFailure = classifyAiFailure({ status: r.status, message: typeof body?.error === "string" ? body.error : null });
            // A limit or an expired session does not clear by retrying straight away.
            if (!lastFailure.retryable) break;
            continue;
          }
          const json = await r.json();
          if (signal.aborted) return;
          if (!current() || checkedIn()) { if (checkedIn()) setDone(true); return; }
          const actionData = unwrapActionPayload(json);
          const debtData = unwrapDebtPayload(json);
          if (json?.success && debtData) {
            setDebtSuppression(debtData);
            setAiAction(null);
            resolved = true;
          } else if (json?.success && actionData) {
            applyAction(actionData);
            resolved = true;
          }
        } catch {
          if (signal.aborted) return;
          lastFailure = classifyAiFailure({ offline: typeof navigator !== "undefined" && navigator.onLine === false });
        }
      }
      if (signal.aborted) return;
      if (!resolved) { setAiFailure(lastFailure); setAiFetchFailed(true); }
      setActionLoading(false);
      return;
    }

    if (!signal.aborted) setActionLoading(false);
    })().catch(() => { if (!signal.aborted) { setAiFailure(classifyAiFailure({})); setAiFetchFailed(true); setActionLoading(false); } }).finally(() => { if (!signal.aborted && project?.id && userId) setActionChecked(true); });

    return () => { abortController.abort(); };
    // FIX (Sept 22, 2026 — stream requests never appearing in Vercel logs at
    // all, only the JSON fallback showing up): this depended on the whole
    // `project` OBJECT, not project?.id. project comes from
    // useMemo(() => selectActiveProject(summaries, activeProjectId), [summaries, activeProjectId])
    // — its stability rides entirely on whether `summaries` (a React Query
    // result) returns a referentially stable array between fetches. Any
    // background refetch (window refocus is the common one — very
    // plausible on mobile, where switching apps and coming back happens
    // constantly) produces a new `summaries` array even when nothing
    // meaningful changed, which produces a new `project` object via
    // useMemo, which re-ran this effect, which aborted whatever stream
    // request was in flight — often before it got far enough to register
    // as a real logged invocation at all. That's consistent with what was
    // actually observed: /stream never showing up in logs, while the
    // faster JSON fallback (POST /api/ai/today-action) did.
    //
    // Genuine content changes (task completion, milestone changes) don't
    // need project-object-identity to trigger a refresh — they already go
    // through the explicit forceActionRefresh counter (see
    // setForceActionRefresh calls elsewhere in this file), so narrowing
    // this to project?.id doesn't silently drop that behavior; it removes
    // an accidental, fragile trigger that was never the intended mechanism.
  }, [project?.id, userId, dayKey, done, forceActionRefresh, retryAction]);

  useEffect(() => {
    if (replacingTask && !actionLoading && (aiAction || debtSuppression)) {
      setReplacingTask(false);
    }
  }, [actionLoading, aiAction, debtSuppression, replacingTask]);

  // FIX: was calling getXP() directly (local storage), independent of the
  // same canonical scorecard reports/overview/project-detail now all read
  // from — the confirmed root cause of momentum/score disagreeing across
  // pages. `streak` here is left as this page's own local state
  // (unchanged) since it's already kept in sync elsewhere in this file;
  // only xp needed correcting.
  const { data: scorecard } = useFounderScorecardQuery();
  useEffect(() => {
    if (typeof scorecard?.xp === "number") { try { setLevelInfo(xpToLevel(scorecard.xp)); } catch { /* keep local level */ } }
  }, [scorecard?.xp]);
  const score = project ? computeStartupScore({
    ...project,
    momentum_score: scorecard?.momentum ?? project.momentum_score,
    xp: scorecard?.xp ?? 0,
    streak,
  }) : 0;
  const stageKey = project?.startup_stage?.toLowerCase() ?? "idea";

  // Resolved project strings for template hydration
  const productName = project?.name ?? project?.title ?? "";
  const targetUsers = project?.target_users ?? "";
  const problem = project?.problem ?? "";
  const projectDescription = project?.description ?? "";

  // ── Multi-tab synchronization ─────────────────────────────────────────────
  // React to state changes made in other open tabs so they don't submit
  // a duplicate check-in after seeing a stale uncompleted form.
  useTabSync((event) => {
    if (event.type === "checkin_done") {
      const today = localDayKey();
      if (event.date === today && readLocalTodayState(localStorage, userId).checkinDay === today) { setSavedPreview(null); setDone(true); }
    }
    if (event.type === "streak_updated") {
      setStreak(event.streak);
    }
    if (event.type === "plan_updated") {
      window.dispatchEvent(new Event("bm_plan_changed"));
    }
    if (event.type === "reflection_done") {
      // Invalidate cache so the next visit to Today shows a fresh action
      if (userId && event.date === dayKey && readLocalTodayState(localStorage, userId).reflectionTime > 0) {
        setSavedPreview(null); setAiAction(null); setActionChecked(false); setRetryAction(n => n + 1);
      }
    }
  });

  // REC 2.4: stage transition challenge
  useEffect(() => {
    if (!project?.id || !project.startup_stage) return;
    const storageKey = `bm_last_stage_${project.id}`;
    const lastStage = storage.get(storageKey);
    const currentStage = project.startup_stage;

    if (lastStage && lastStage !== currentStage) {
      fetch("/api/ai/stage-transition-challenge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          previousStage: lastStage,
          currentStage,
          triggerType: "stage_transition",
        }),
      }).catch(() => {});
      // Also fire milestone-break on stage transition — stores result for Today page interstitial
      fetch("/api/ai/milestone-break", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          previousStage: lastStage,
          currentStage,
          triggerType: "stage_transition",
        }),
      }).catch(() => {});
    }
    storage.set(storageKey, currentStage);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project?.id, project?.startup_stage]);

  const staticAction = buildContextualStaticAction(stageKey, productName, targetUsers, problem, projectDescription);
  const actionData = aiFetchFailed ? null : debtSuppression && !aiAction
    ? {
        action: "Name the execution debt before taking another task.",
        message: `${debtSuppression.debtMessage}\n\n${debtSuppression.interventionHint ?? "Answer the direct question honestly, then decide whether to continue or change the plan."}`,
        why: "Because the repeated avoidance pattern now matters more than another generic task.",
        time: "10 minutes",
        isAI: true,
      }
    : (actionLoading || !actionChecked) && !aiAction
      ? null  // never show static fallback while a saved or AI task may still arrive
      : aiAction ?? { ...staticAction, isAI: false };
  // Legacy cached copy may contain conflicting channel or selection-time language.
  // Render a coherent clone only; raw actionData remains the receipt, Work and swap identity.
  const presentationData = actionData ? cohereTodayPresentation(actionData) : null;
  const presentationPreview = savedPreview ? cohereTodayPresentation(savedPreview) : null;
  const presentationRationale = actionData ? cohereTodayPresentation({ ...actionData, why: actionData.reflexion?.rationale ?? actionData.why }).why : "";
  const checkInScope = JSON.stringify([
    userId, project?.id, actionData?.action ?? "", aiAction?.log_row_id ?? null,
    actionData?.intelligence?.recommendation_id ?? null,
  ]);
  const earlierCheckIn = pendingTodayCheckIn
    && (pendingTodayCheckIn.scope !== checkInScope || pendingTodayCheckIn.dayKey !== localDayKey())
    ? pendingTodayCheckIn : null;
  const destinations = DESTINATIONS[aiAction?.destKey ?? stageKey] ?? DESTINATIONS.idea;

  // Memoize MobileCheckin visibility — avoids calling storage.get() on every
  // render (including each keystroke in the note textarea) and prevents the
  // React Strict Mode double-invoke side-effect in the render phase.
  const checkinSlot = useMemo(() => {
    const h = new Date().getHours();
    const today = localDayKey();
    const morningKey = `bm_morning_checkin_${today}`;
    const eveningKey = `bm_evening_checkin_${today}`;
    if (h >= 6 && h < 10 && !storage.get(morningKey)) return { type: "morning" as const, key: morningKey };
    if (h >= 18 && h < 22 && !storage.get(eveningKey)) return { type: "evening" as const, key: eveningKey };
    return null;
  // Re-evaluate once per hour is sufficient; userId dependency ensures it
  // re-runs after storage namespace is initialized for the current user.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  // The evening closeout stays available below the task, never hides it.
  const isEveningSurfaced = checkinSlot?.type === "evening" && !firstRun;

  const OUTREACH_KEYWORDS = ["dm", "message", "send", "email", "outreach", "call", "text", "reach out", "post", "tweet", "share"];
  const isOutreachAction = actionData ? OUTREACH_KEYWORDS.some(kw =>
    actionData?.action.toLowerCase().includes(kw) || actionData?.message.toLowerCase().includes(kw)
  ) : false;
  // Build / analyze / pricing / unblock / reset days have no outreach draft, so
  // they get a "how to do it" panel instead of a message box and channel picker.
  const noDraft = presentationData?.hasDraft === false || !presentationData?.message;
  // The Today screen reshapes itself around the kind of work the task is. When
  // BuildMind has prepared work for it, a link opens that work in the Work page, and the
  // generic message box and channel picker (which only make sense for outreach)
  // step aside.
  const prepKind = actionData?.action ? prepKindFor(actionData.action, actionData.missionKind ?? null) : null;
  // Everything that opens the prepared work goes to the Work page, on this task.
  // A test pinned from Break My Startup keeps steering Today until it is resolved or released. This lets the founder let it go.
  const [pin, setPin] = useState<{ predictionId: string; testId: string; title: string } | null>(null);
  const [pinBusy, setPinBusy] = useState(false);
  async function releasePin() {
    if (!pin || pinBusy) return;
    setPinBusy(true);
    try {
      const res = await fetch("/api/break-predictions/choose", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ predictionId: pin.predictionId, testId: pin.testId, choose: false, seq: Date.now() }) });
      if (res.ok) { setPin(null); setForceActionRefresh((v) => v + 1); }
    } finally { setPinBusy(false); }
  }
  // One line saying why today's task matters now, from the founder's own records. Empty when there is no real reason.
  const [whyNowLine, setWhyNowLine] = useState<string | null>(null);
  const [whyNowLink, setWhyNowLink] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    fetch(`/api/today/why-now${activeProjectId ? `?project=${activeProjectId}` : ""}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (live) { setWhyNowLine(typeof j?.line === "string" ? j.line : null); setWhyNowLink(typeof j?.href === "string" ? j.href : null); } })
      .catch(() => {});
    return () => { live = false; };
  }, [activeProjectId]);

  // Says on the button whether BuildMind has already drafted this task. Read-only: it never starts a draft.
  // Today's saved draft for the task on screen, tagged to that exact task so a replaced task can never link the old one's draft.
  const draftTask = actionData?.action ?? null;
  const draftMk = actionData?.missionKind ?? null;
  const draftShape = useTodayDraft({ task: draftTask, missionKind: draftMk, projectId: activeProjectId, day: localDayKey(), instance: aiAction ?? null });
  // Everything that opens the prepared work goes to the Work page, on this exact project and, when one is found for this task, this
  // exact draft. Today has no channel choice it can trust (the older picker below is not saved anywhere), so none is passed.
  const workHref = workHrefFor(actionData, activeProjectId, draftShape);
  const mood = moodFor(actionData?.missionKind, prepKind);
  // Active mood layer (lib/today/mood.ts): focus engages the page, calm moods fold the extras away,
  // and every mood change replays the entrance.
  const [timerRunning, setTimerRunning] = useState(false);
  const [moodTick, setMoodTick] = useState(0);
  const lastMood = useRef(mood);
  useEffect(() => { if (lastMood.current !== mood) { lastMood.current = mood; setMoodTick(nextTick); } }, [mood]);
  const engaged = timerRunning;
  const calm = isCalm(mood, false);
  // The prepared work lives on the Work page (/work); Today only links to it.
  // The old "Execution draft/script" card was a second text box for the same message, so it is gone.
  const hideLegacy = Boolean(actionData?.action);
  const criticalSignal = actionData?.intelligence?.top_signals.find((signal) => signal.severity === "critical");
  // The first critical risk has its own alert; keep any additional critical
  // signals in the detailed risks list rather than silently dropping them.
  const supportingSignals = actionData?.intelligence?.top_signals.filter((signal) => signal !== criticalSignal) ?? [];

  // Hydrate draft with real project values on action change
  useEffect(() => {
    if (!presentationData || noDraft) { setDraftMessage(null); return; }
    setDraftMessage(buildPersonalizedDraftFromAction(presentationData.action, presentationData.message, productName, targetUsers, problem));
  }, [presentationData?.action, presentationData?.message, noDraft, productName, targetUsers, problem]);

  function handleCopy() {
    if (!presentationData || noDraft) return;
    navigator.clipboard.writeText(draftMessage ?? presentationData.message).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); });
  }

  async function handleShareMessage() {
    if (!presentationData || noDraft) return;
    const text = draftMessage ?? presentationData.message;
    const nav = window.navigator as {
      share?: (data: ShareData) => Promise<void>;
      clipboard?: { writeText: (value: string) => Promise<void> };
    };
    try {
      if (typeof nav.share === "function") {
        await nav.share({ text });
      } else {
        await nav.clipboard?.writeText(text);
      }
      setShared(true);
      setTimeout(() => setShared(false), 2000);
    } catch {}
  }

  // ── Cognitive load save ────────────────────────────────────────────────────
  const handleCogLoad = useCallback((level: "low" | "normal" | "high") => {
    // Show the selected button highlighted for a beat before the card
    // collapses — otherwise cogLoadSaved flips true in the same render as
    // the click and the card unmounts before the tap registers visually.
    setCogLoad(level);
    const todayKey = new Date().toISOString().slice(0, 10);
    try { localStorage.setItem(`bm_cog_load_${todayKey}`, level); } catch {}
    fetch("/api/founder-context", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cognitive_load: level }),
    }).catch(() => {});
    setTimeout(() => setCogLoadSaved(true), 350);
  }, []);

  // ── Push permission request ────────────────────────────────────────────────
  const requestPushPermission = useCallback(async () => {
    setShowPushPrompt(false);
    if (typeof window === "undefined" || !("Notification" in window)) return;
    try {
      const perm = await Notification.requestPermission();
      if (perm === "granted" && "serviceWorker" in navigator) {
        const reg = await navigator.serviceWorker.ready;
        const vapidKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
        if (!vapidKey) return;
        const sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: vapidKey,
        });
        await fetch("/api/push/subscribe", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ subscription: sub }),
        });
      }
    } catch { /* non-fatal */ }
  }, []);

  // Radar takeover: a tracked opportunity that cannot wait replaces today's generated task.
  // Deterministic (urgency.ts), reversible ("Keep my usual task"), and applied once per item per day.
  useEffect(() => {
    const s = radar.signal;
    if (s.level !== "takeover" || !s.item || !aiAction || aiAction.radarItemId || done || actionLoading || replacingTask) return;
    const item = s.item;
    setRadarOriginal(aiAction);
    setAiAction({
      ...aiAction,
      action: s.task,
      why: `${s.headline}. ${item.fit.reasons[0] ?? "It fits what you are building."}`,
      message: "",
      hasDraft: false,
      time: "25 min",
      missionKind: "radar",
      missionLabel: "Radar",
      missionReasons: [s.headline],
      firstStep: s.task.split(/(?<=[.!?])\s+/)[0] ?? s.task,
      doneWhen: item.type === "program" ? "The application is submitted, or saved as a draft you can finish in one sitting." : item.type === "person" ? "The message is sent and the next follow-up date is set." : "It is on your calendar and your prep is written down.",
      radarItemId: item.id,
      isAI: true,
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [radar.signal, aiAction, done, actionLoading]);

  const undoRadarTakeover = useCallback(() => {
    const id = aiAction?.radarItemId;
    if (id) markUndone(id);
    if (radarOriginal) setAiAction(radarOriginal);
    setRadarOriginal(null);
    radar.reload();
  }, [aiAction?.radarItemId, radarOriginal, radar]);

  /** "Can't get there" / "No time" on a Radar event: dismiss it, remember why, and give the founder their usual task back. */
  const cantAttendRadar = useCallback(async (reason: "place" | "time") => {
    const id = radar.signal.item?.id;
    if (!id) return;
    try { await fetch("/api/radar", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, cant_attend: reason }) }); } catch { /* the undo below still protects today */ }
    undoRadarTakeover();
  }, [radar.signal.item?.id, undoRadarTakeover]);

  const handlePreTaskReplace = useCallback(async (swap?: { reason: string | null; mode: string }) => {
    lastSwapRef.current = swap ?? { reason: null, mode: "alternative" };
    setReplacingTask(true);
    // FIX (task-repeat bug): capture what's being rejected BEFORE it's
    // cleared below, so the next generation call can tell the server to
    // exclude it — see lastRejectedActionRef declaration for why.
    lastRejectedActionRef.current = aiAction?.action ?? null;
    // Fire override signal best-effort — do NOT block the task refresh on it
    recordOverride("Not the right task right now").catch(() => {});
    // Write skip signal to founder_memory so coach knows what this founder avoids
    if (aiAction?.action) {
      observeTaskEvent(aiAction.action, "skipped").catch(() => {});
    }
    // Replacing a Radar task means the founder said no to it for today: do not take over again.
    if (aiAction?.radarItemId) { markUndone(aiAction.radarItemId); setRadarOriginal(null); }
    // Always clear cache and fetch a new task regardless of plan or API response
    setActionChecked(false);
    setAiAction(null);
    setDebtSuppression(null);
    setStreamLabel("Fetching a better-fit task...");
    storage.remove(`bm_today_action_cache_${userId}`);
    storage.remove(`bm_today_action_cache_ts_${userId}`);
    setForceActionRefresh((value) => value + 1);
    // Note: setReplacingTask(false) is handled by the action fetch completion
  }, [userId, aiAction, markUndone]);

  async function handleAcknowledgeDebt() {
    if (!project?.id || !userId) return;
    setActionLoading(true);
    try {
      const response = await fetch("/api/ai/today-action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId,
          projectId: project.id,
          stage: project.startup_stage ?? "Idea",
          pendingMilestones: project.pendingMilestones ?? [],
          pendingTasks: project.pendingTasks ?? [],
          completionRate: project.completion_rate ?? 0,
          acknowledgeDebt: true,
        }),
      });
      const json = await response.json();
      const nextAction = unwrapActionPayload(json);
      if (json?.success && nextAction) {
        setDebtSuppression(null);
        setAiAction(nextAction);
      }
    } catch {
      // Keep the debt card visible if generation fails.
    } finally {
      setActionLoading(false);
    }
  }

  async function handleSwapAlternative(alt: NonNullable<TodayIntelligenceSummary["decision"]["alternatives"]>[number]) {
    if (!aiAction || !userId || !project?.id || actionLoading || replacingTask || submitting || checkInFired.current || swapInFlight.current) return;
    const original = aiAction.radarItemId ? radarOriginal : aiAction;
    if (!original || original.pinId) return;
    const projectId = project.id;
    const dayKey = localDayKey();
    const cacheKey = `bm_today_action_cache_${userId}`;
    const getLocal = () => storage.getJSON<(CachedTodayAction & { instance?: string }) | null>(cacheKey, null);
    const cached = getLocal();
    const originalInstance = cached?.projectId === projectId && cached.date === dayKey &&
      cached.data?.action === original.action ? cached.instance ?? null : null;
    const stillCurrent = () => {
      const current = swapView.current;
      const local = getLocal();
      const cacheChanged = local?.instance !== cached?.instance || local?.date !== cached?.date ||
        local?.projectId !== cached?.projectId || local?.data?.action !== cached?.data?.action;
      return scopeMounted.current && current.aiAction === aiAction && current.userId === userId && current.projectId === projectId &&
        !current.actionLoading && !current.replacingTask && dayKey === localDayKey() && !cacheChanged;
    };

    swapInFlight.current = true;
    setSwapStatus("pending");
    try {
      const result = await commitAlternativeSwap(
        { projectId, dayKey, action: alt.action.trim(), originalInstance },
        () => fetch("/api/founder-context/swap-action", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            candidate: { action: alt.action },
            projectId,
            originalInstance,
            dayKey,
            swap: { rejected: original.action, mode: alt.swap_mode ?? "alternative", reason: "no_motivation", minutes: alt.minutes ?? null },
          }),
        }),
        stillCurrent,
        (committed) => {
          // A confirmed swap is detached from the rejected recommendation.
          // Only carry the display fields, never the cache's decision metadata.
          const { action, message, why, time } = committed.data;
          const replacement: ActionData = { action, message, why, time, isAI: true };
          storage.setJSON(cacheKey, committed);
          storage.set(`bm_today_action_cache_ts_${userId}`, String(Date.parse(committed.generatedAt)));
          if (aiAction.radarItemId) { markUndone(aiAction.radarItemId); setRadarOriginal(null); }
          setAiAction(current => current === aiAction ? replacement : current);
          lastGoodActionRef.current = replacement;
        },
      );
      setSwapStatus(result === "unconfirmed" ? "unconfirmed" : null);
    } finally {
      swapInFlight.current = false;
    }
  }

  async function confirmEarlierCheckIn(pending: PendingTodayCheckIn) {
    if (!pendingStorageKey || confirmingPending || pending.projectId !== project?.id) return;
    setConfirmingPending(true);
    setPendingReceiptMessage("");
    const result = await lookupCheckInReceipt(pending);
    if (result === "saved") {
      storage.remove(pendingStorageKey);
      setPendingTodayCheckIn(previous => previous?.operationId === pending.operationId ? null : previous);
      setSaveError("");
      setPendingReceiptMessage(`Your ${pending.dayKey} check-in was saved. Checking did not count it again. Your current task is unchanged.`);
    } else {
      setPendingReceiptMessage(result === "missing"
        ? "There’s no saved receipt for that check-in yet. Checking did not record anything."
        : "We couldn’t check the receipt. Try again.");
    }
    setConfirmingPending(false);
  }

  async function handleCheckIn(selectedOutcome: Outcome, onSaved?: () => void) {
    // Ref guard: prevents iOS double-tap from firing this twice before state updates
    if (checkInFired.current || swapInFlight.current || swapStatus !== null || !userId || !project?.id || !actionData?.action || actionLoading || aiFetchFailed) { setSubmitting(false); return; }
    checkInFired.current = true;
    setSubmitting(true);
    setSaveError("");
    try {
      // Save first. Nothing is shown as done, counted, or stored as finished until the server confirms it.
      let serverStreak: number | null = null;
      let firstFinished = false;
      let tcRes: Response | null = null;
      const request = {
        stage: project?.startup_stage ?? "Idea",
        projectId: project?.id,
        taskTitle: actionData?.action ?? "",
        outcome: selectedOutcome,
        log_row_id: aiAction?.log_row_id ?? null,
        recommendation_id: actionData?.intelligence?.recommendation_id ?? null,
      };
      const attemptScope = checkInScope;
      const currentDay = localDayKey();
      const stored = pendingStorageKey
        ? storage.getJSON<PendingTodayCheckIn | null>(pendingStorageKey, null)
        : null;
      let pending = stored ?? (pendingTodayCheckIn?.projectId === request.projectId ? pendingTodayCheckIn : null);
      if (pending && (pending.scope !== attemptScope || pending.dayKey !== currentDay)) {
        // Never replace an unresolved earlier operation with the new task.
        setPendingTodayCheckIn(pending);
        setSaveError("Confirm or dismiss the earlier check-in below before recording this task.");
        return;
      }
      if (!pending && pendingStorageKey && request.projectId && request.taskTitle) {
        pending = { ...request, projectId: request.projectId, scope: attemptScope, operationId: crypto.randomUUID(), dayKey: currentDay, createdAt: Date.now() };
        storage.setJSON(pendingStorageKey, pending);
        setPendingTodayCheckIn(pending);
      }
      if (pending && pending.outcome !== selectedOutcome) {
        setSaveError(`The earlier “${pending.outcome === "partial" ? "partly done" : pending.outcome}” check-in may already be saved. Retry that choice to confirm it first.`);
        return;
      }
      const checkinDay = pending?.dayKey ?? currentDay;
      try {
        tcRes = await fetch("/api/founder-context/task-complete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...request, stage: pending?.stage ?? request.stage, dayKey: checkinDay, operationId: pending?.operationId }),
        });
      } catch { tcRes = null; }
      const tcData = tcRes?.ok ? await tcRes.json().catch(() => null) : null;
      if (!tcData?.ok) {
        setSaveError("We couldn’t confirm your check-in. Retry the same answer to confirm it without counting it twice.");
        return;
      }
      if (pending && pendingStorageKey) {
        setPendingTodayCheckIn(null);
        storage.remove(pendingStorageKey);
      }
      // The exact original receipt is persisted. A project/stage switch must not
      // let its late client-side acknowledgement clear or overwrite the new
      // view's cached action, or navigate away from that view.
      if (!scopeMounted.current) return;
      // Don't replace the new day's task/Reflection snapshot with an old receipt.
      if (checkinDay !== localDayKey()) {
        setSaveError(`Your ${checkinDay} check-in is saved. It was not counted for today.`);
        return;
      }

      // Confirmed. Only a finished task counts as a completion; blocked and skipped are recorded but not counted.
      if (selectedOutcome === "completed") {
        recordTaskCompletion();
        if (!storage.get("bm_first_task_completed_tracked")) {
          trackFunnelStep("first_task_completed");
          storage.set("bm_first_task_completed_tracked", "1");
        }
      }
      const todayKey = `bm_task_done_${checkinDay}`;
      storage.set(todayKey, "1");
      storage.set(`bm_task_outcome_${checkinDay}`, selectedOutcome);

      // A finished Radar task moves the item forward, so it stops taking over tomorrow.
      const rid = aiAction?.radarItemId;
      const ritem = radar.signal.item;
      if (rid && ritem?.id === rid && selectedOutcome === "completed") {
        const patch: Record<string, unknown> = ritem.type === "program" ? { status: "applied" }
          : ritem.type === "person" ? { last_contacted_at: new Date().toISOString(), next_follow_up_at: null }
          : { status: "attending" };
        void fetch("/api/radar", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: rid, ...patch }) }).catch(() => {});
      }

      {
        {
          if (tcData.tasksCompletedTotal != null) {
            const localTotal = parseInt(storage.get("bm_tasks_completed_total") ?? "0", 10) || 0;
            const resolved = Math.max(tcData.tasksCompletedTotal, localTotal);
            storage.set("bm_tasks_completed_total", String(resolved));
            firstFinished = selectedOutcome === "completed" && resolved <= 1;
          }
          if (typeof tcData.streak === "number") {
            serverStreak = tcData.streak;
            storage.setStreak(tcData.streak);
            if (tcData.lastCheckinDate) storage.setLastCheckinDate(tcData.lastCheckinDate);
          }
          if (tcData.pattern?.signal) {
            setActivePattern(tcData.pattern);
          }
          if (tcData.xp != null) {
            storage.set("bm_xp", String(tcData.xp));
          }
          // The sidebar Cofounder Pulse shows momentum/streak/"done today" from the
          // same snapshot. Without this it kept the pre-completion numbers until a
          // full reload, so it disagreed with this page right after a check-in.
          try { window.dispatchEvent(new CustomEvent("bm:pulse-refresh")); } catch { /* non-fatal */ }
        }
      }

      if (selectedOutcome === "completed") {
        const stats = getAchievementStats();
        updateAchievementStats({
          ...stats,
          checkInsDone: (stats.checkInsDone ?? 0) + 1,
        });
        checkAndUnlockAchievements();
      }
      notifyReflectPending();

      const todayDate = checkinDay;
      const todayActionState = {
        action: actionData?.action ?? "",
        outcome: selectedOutcome,
        note: "",
        confidence: 3,
        recommendation_id: actionData?.intelligence?.recommendation_id ?? null,
        // Day-stamped so /reflect can tell THIS check-in's task apart from a
        // stale snapshot left over from an earlier day (see app/reflect/page.tsx).
        date: todayDate,
      };
      storage.setJSON("bm_today_action", todayActionState);
      onSaved?.();
      if (userId) {
        storage.remove(`bm_today_action_cache_${userId}`);
        storage.remove(`bm_today_action_cache_ts_${userId}`);
      }
      await persistBehaviorState({
        today_action: todayActionState,
        checkin_done_date: todayDate,
        today_action_cache: null,
      }, userId);
      setDoneInfo({ outcome: selectedOutcome, first: firstFinished });
      setDone(true);

      // Show push permission prompt if not already granted
      if (typeof window !== "undefined" && "Notification" in window && Notification.permission === "default") {
        setTimeout(() => setShowPushPrompt(true), 1500);
      }

      if (userId) {
        storage.set(`bm_checkin_done_date_${userId}`, todayDate);
        storage.set(`bm_has_seen_today_${userId}`, "1");
      }
      storage.set("bm_checkin_done_date", todayDate);

      if (userId && project) {
        try {
          const delta = computeScoreDelta(selectedOutcome, 3);
          // Start from the stored EXECUTION score. Falling back to the composite startup
          // score (`score`) put a different metric into this column for founders with no
          // execution score yet, and the whole chart then jumped scales.
          const currentScore = project.execution_score ?? 0;
          const newScore = pending && typeof tcData.executionScore === "number"
            ? tcData.executionScore
            : applyScoreDelta(currentScore, delta);
          if (!pending) {
            const supabase = createClient();
            await supabase
              .from("projects")
              .update({ execution_score: newScore })
              .eq("id", project.id)
              .eq("user_id", userId);
          }
          const newComputedScore = Math.min(100, Math.max(0, newScore));
          recordScore(newComputedScore);
          void queryClient.invalidateQueries({ queryKey: queryKeys.projectSummaries });
          void queryClient.invalidateQueries({ queryKey: queryKeys.overviewRoot });

          // ── Stage-transition eligibility ────────────────────────────────────
          fetch("/api/project/level-up", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ project_id: project.id }),
          }).then(r => r.ok ? r.json() : null)
            .then((d: {
              eligible?: boolean; tier?: string; current_stage?: string; next_stage?: string;
              stage_progress?: { completedMilestones: number; totalMilestones: number };
              readiness?: { evidence?: { filledSlots: number; totalSlots: number } | null; headline?: string; detail?: string };
            } | null) => {
              if (d?.eligible && d.current_stage && d.next_stage) {
                setTransitionEligible({
                  current_stage: d.current_stage,
                  next_stage: d.next_stage,
                  completed: d.stage_progress?.completedMilestones ?? 0,
                  total: d.stage_progress?.totalMilestones ?? 0,
                  tier: d.tier === "ready" ? "ready" : "checklist_only",
                  evidenceFilled: d.readiness?.evidence?.filledSlots ?? null,
                  evidenceTotal: d.readiness?.evidence?.totalSlots ?? null,
                  reason: [d.readiness?.headline, d.readiness?.detail].filter(Boolean).join(" "),
                });
              }
            }).catch(() => {});

          // ── Update ghost goal progress ──────────────────────────────────────
          // FIX: this call previously sent only current_score. The route's
          // `increment_tasks_done` flag existed but nothing ever set it, so
          // Ghost Goals' tasks_done stayed at whatever POST /api/weekly-goal
          // last reset it to (0) forever — the confirmed cause of "Ghost
          // Goals didn't increment" / "don't know where it's getting tasks
          // from" (it wasn't getting them from anywhere; the number was
          // static). Today's check-in is the one place a task is actually
          // completed, so this is the one place that should set the flag.
          if (!pending) fetch("/api/weekly-goal", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              project_id:           project.id,
              current_score:        newComputedScore,
              increment_tasks_done: selectedOutcome !== "blocked",
            }),
          }).catch(() => {});
        } catch {}
      }

      if (userId && !pending) {
        try {
          await fetch("/api/founder-context", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              tasks_accepted_this_week_increment: 1,
              days_inactive: 0,
              last_active: localDayKey(),
            }),
          });
        } catch {}
      }

      // ── Learning loop closure moved server-side ───────────────────────────
      // Used to fire a separate, unawaited POST /api/ai/reflexion-outcome
      // here so recordActionOutcome() would run (recordActionShown() alone
      // doesn't record what happened, only that something was shown). That
      // call was never awaited and never checked for success — any
      // navigation or network hiccup in this window could silently drop it,
      // which is the confirmed cause of completions not showing up in this
      // week's count even though the founder genuinely completed the task.
      // app/api/founder-context/task-complete/route.ts now calls
      // recordActionOutcome() itself, inside the request this code already
      // awaits above (`await fetch(...task-complete)`), so it can't be
      // dropped the same way. Nothing else to do here.

      // ── Write to founder_memory (avoidance_zones / strengths) ─────────────
      // This is the missing call that was designed but never wired.
      // observeTaskEvent() atomically appends to avoidance_zones when skipped
      // and to strengths when completed, so the AI Coach can mirror the founder's
      // actual behavioral patterns instead of returning empty arrays.
      if (aiAction?.action) {
        const observeOutcome =
          selectedOutcome === "completed" ? "completed" :
          selectedOutcome === "partial"   ? "completed" : // partial counts as a strength signal
          "skipped";
        observeTaskEvent(
          aiAction.action,
          observeOutcome,
        ).catch(() => {}); // client-side, best-effort
      }

      // ── Streak ────────────────────────────────────────────────────────────
      // Earned only when the server accepts a completed action (task-complete
      // above). If that call failed nothing was counted, so the display keeps
      // the last server-confirmed value instead of inventing one locally.
      const newStreak = serverStreak ?? streak;
      setStreak(newStreak);

      // Notify other open tabs so they show the done state immediately
      const todayBroadcast = checkinDay;
      broadcastTabEvent({ type: "checkin_done", date: todayBroadcast });
      broadcastTabEvent({ type: "streak_updated", streak: newStreak });

    } finally { setSubmitting(false); checkInFired.current = false; }
  }

  if (isLoading) return (
    <div className="mx-auto max-w-[820px] px-6 py-7">
      <div className="mb-6 space-y-3 border-b border-[var(--bm-border)] pb-5">
        <div className="h-3 w-28 animate-pulse rounded-lg bg-[var(--bm-bg3)]" />
        <div className="h-7 w-3/5 animate-pulse rounded-lg bg-[var(--bm-bg3)]" />
        <div className="h-4 w-2/5 animate-pulse rounded-lg bg-[var(--bm-bg3)]" />
      </div>
      <div className="space-y-4">
        <div className="h-48 animate-pulse rounded-[var(--r-xl)] border border-[var(--bm-border)] bg-[var(--bm-bg2)]" />
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="h-28 animate-pulse rounded-[var(--r-xl)] border border-[var(--bm-border)] bg-[var(--bm-bg2)]" />
          <div className="h-28 animate-pulse rounded-[var(--r-xl)] border border-[var(--bm-border)] bg-[var(--bm-bg2)]" />
        </div>
      </div>
    </div>
  );

  // ── No active project — genuinely empty, not a silently-sparse page.
  // `project` is derived from `summaries` (useProjectSummariesQuery); if
  // loading finished and nothing resolved, either the founder has no
  // projects yet or none is marked active. Real distinction, real routes —
  // no invented copy. ──
  if (!isLoading && !project) {
    return (
      <div style={{ maxWidth: 460, margin: "0 auto", padding: isMobile ? "60px 16px" : "100px 24px", textAlign: "center" }}>
        <p style={{ fontFamily: "'DM Mono', monospace", fontSize: 10, color: "var(--bm-text4)", textTransform: "uppercase", letterSpacing: "0.1em", margin: "0 0 8px" }}>
          Daily briefing
        </p>
        <h1 style={{ fontSize: 16, fontWeight: 700, color: "var(--bm-text)", margin: "0 0 10px" }}>
          No active plan detected
        </h1>
        <p style={{ fontSize: 13, color: "var(--bm-text3)", lineHeight: 1.6, margin: "0 0 20px" }}>
          {summaries.length > 0
            ? "You have projects, but none is currently active. Pick one to get today's task."
            : "BuildMind generates daily recommendations once you have an active project with tasks or milestones."}
        </p>
        {/* Both cases route to /projects — Create Project is currently a
            modal there (no standalone /projects/new route exists yet), so
            this is a real link either way, not a guess. */}
        <a
          href="/projects"
          style={{
            display: "inline-block", padding: "10px 20px", borderRadius: 8,
            border: "1px solid var(--bm-accent-bd)", background: "var(--bm-accent)",
            color: "var(--bm-bg)", fontSize: 13, fontWeight: 700, textDecoration: "none",
          }}
        >
          {summaries.length > 0 ? "Choose a project" : "Create a plan"}
        </a>
      </div>
    );
  }

  // ── Recovery Mode active — takes priority over everything else on this
  // page (milestone breaks included): "Normal recommendations paused
  // until this is resolved" is the whole point, matching the Figma copy.
  // Covers both triggers (inactivity decay + churn risk) — see
  // components/RecoveryModeCard.tsx for how it tells them apart. ──
  if (recoveryActive || (project?.id && recoveryOfferProjectId === project.id)) {
    return (
      <div style={{ maxWidth: 820, margin: "0 auto", padding: "24px 24px" }}>
        <RecoveryModeCard
          key={project!.id}
          projectId={project!.id}
          offerInactivityRecovery={!recoveryActive}
          onComplete={() => {
            if (recoveryProjectRef.current !== project!.id) return;
            setRecoveryProjectId(null); setRecoveryOfferProjectId(null);
            storage.set(`bm_risk_interrupt_dismissed_${project!.id}_${new Date().toISOString().slice(0,10)}`,"1");
            setRiskInterruptDismissed(true);
          }}
          onDismiss={() => {
            if (recoveryProjectRef.current !== project!.id) return;
            setRecoveryProjectId(null); setRecoveryOfferProjectId(null);
            storage.set(`bm_risk_interrupt_dismissed_${project!.id}_${new Date().toISOString().slice(0,10)}`,"1");
            setRiskInterruptDismissed(true);
          }}
        />
      </div>
    );
  }

  // ── Risk Interrupt — the detection moment for a churn-risk signal
  // cluster (lib/riskSignals.ts). Shown once per project per day unless
  // dismissed; choosing "Begin recovery" activates Recovery Mode above. ──
  if (project?.id && riskAssessment && shouldTriggerRiskInterrupt(riskAssessment) && !riskInterruptDismissed) {
    const dismissedKey = `bm_risk_interrupt_dismissed_${project.id}_${new Date().toISOString().slice(0, 10)}`;
    return (
      <ChurnRiskInterrupt
        assessment={riskAssessment}
        onBeginRecovery={async () => {
          const res = await fetch("/api/recovery-mode", {
            method:"POST", headers:{"Content-Type":"application/json"},
            body:JSON.stringify({trigger:"risk",projectId:project.id}),
          });
          const d=await res.json();
          if(!res.ok) throw new Error(typeof d.error==="string"?d.error:"Recovery could not start.");
          if(d.projectId!==project.id||!d.missionId) throw new Error("Recovery was not confirmed.");
          if(recoveryProjectRef.current===project.id) setRecoveryProjectId(project.id);
        }}
        onDismiss={() => {
          storage.set(dismissedKey, "1");
          setRiskInterruptDismissed(true);
        }}
      />
    );
  }

  // ── Milestone Break interstitial — mandatory checkpoint after milestone/stage change, or a stalled milestone ──
  if (milestoneBreak && !milestoneBreakDismissed) {
    const isStalling = milestoneBreak.trigger === "stalling";
    return (
      <div style={{ maxWidth: 560, margin: "0 auto", padding: isMobile ? "40px 16px" : "80px 24px" }}>
        <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4 }}>
          {/* Header */}
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 28 }}>
            <div style={{ width: 32, height: 32, borderRadius: 8, background: isStalling ? "var(--bm-amber)" : "var(--bm-red)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
              <AlertCircle size={16} color={isStalling ? "#000" : "#fff"} />
            </div>
            <div>
              <p style={{ fontSize: 10, fontWeight: 700, color: "var(--bm-text3)", textTransform: "uppercase", letterSpacing: "0.08em", margin: 0 }}>
                {isStalling ? "Still open" : "Mandatory checkpoint"}
              </p>
              <p style={{ fontSize: 14, fontWeight: 700, color: "var(--bm-text)", margin: 0, lineHeight: 1.3 }}>
                {isStalling
                  ? `Still working on: ${sanitizeOutput(milestoneBreak.triggerLabel)}`
                  : `You just completed: ${sanitizeOutput(milestoneBreak.triggerLabel)}`}
              </p>
            </div>
          </div>

          <p style={{ fontSize: 13, color: "var(--bm-text2)", lineHeight: 1.6, marginBottom: 24 }}>
            {isStalling
              ? "This has been open longer than expected. No judgment — some milestones just run long. Here's what's likely actually going on."
              : "Before you move to the next milestone, here's what could still kill this."}
          </p>

          {/* 3 brutal points */}
          <div style={{ display: "flex", flexDirection: "column", gap: 10, marginBottom: 24 }}>
            {milestoneBreak.brutal_points.map((point, i) => (
              <motion.div
                key={i}
                initial={{ opacity: 0, x: -8 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: 0.1 + i * 0.08 }}
                style={{
                  display: "flex",
                  alignItems: "flex-start",
                  gap: 10,
                  paddingTop: 2,
                  paddingBottom: 2,
                }}
              >
                <span style={{ width: 6, height: 6, borderRadius: "50%", background: "var(--bm-red)", marginTop: 6, flexShrink: 0 }} />
                <p style={{ fontSize: 13, color: "var(--bm-text2)", margin: 0, lineHeight: 1.6 }}>{sanitizeOutput(point)}</p>
              </motion.div>
            ))}
          </div>

          {/* Recommended action */}
          <div style={{ background: "var(--bm-bg2)", border: "1px solid var(--bm-border)", borderRadius: 12, padding: "16px 18px", marginBottom: 24 }}>
            <p style={{ fontSize: 10, fontWeight: 700, color: "var(--bm-text3)", textTransform: "uppercase", letterSpacing: "0.08em", margin: "0 0 8px" }}>Recommended action before continuing</p>
            <p style={{ fontSize: 13, color: "var(--bm-text)", fontWeight: 500, margin: 0, lineHeight: 1.6 }}>→ {sanitizeOutput(milestoneBreak.recommended_action)}</p>
          </div>

          {/* Acknowledge button */}
          <button
            onClick={() => {
              const dismissKey = `bm_milestone_break_dismissed_${milestoneBreak.generated_at}`;
              // Optimistically dismiss in UI, revert if server fails
              setMilestoneBreakDismissed(true);
              storage.set(dismissKey, "1");
              fetch("/api/founder-memory", {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ pending_milestone_break: null }),
              }).catch(() => {
                // Server PATCH failed — keep the local dismiss flag so the
                // interstitial doesn't reappear mid-session, but clear the
                // storage key so it re-shows on hard reload (server is source of truth).
                storage.remove(dismissKey);
              });
            }}
            style={{
              width: "100%", padding: "14px 0", borderRadius: 12, border: "none",
              background: "var(--bm-text)", color: "var(--bm-bg)",
              fontSize: 14, fontWeight: 700, cursor: "pointer", fontFamily: "inherit",
            }}
          >
            I've acknowledged this — continue to today's task →
          </button>
        </motion.div>
      </div>
    );
  }

  // ── Done state ────────────────────────────────────────────────────────────
  if (done) {
    return (
      <div style={{ maxWidth: 560, margin: "0 auto", padding: isMobile ? "36px 0" : "60px 24px", textAlign: "center" }}>
        <motion.div initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}>
          <div style={{ width: 64, height: 64, borderRadius: "50%", background: doneInfo.outcome === "blocked" ? "var(--bm-bg2)" : "var(--bm-green-dim)", border: doneInfo.outcome === "blocked" ? "1px solid var(--bm-border)" : "1px solid var(--bm-green-bd)", display: "flex", alignItems: "center", justifyContent: "center", margin: "0 auto 20px" }}>
            <CheckCircle2 size={28} color={doneInfo.outcome === "blocked" ? "var(--bm-text3)" : "var(--bm-green)"} />
          </div>
          <h2 style={{ fontSize: isMobile ? 20 : 22, fontWeight: 800, color: "var(--bm-text)", letterSpacing: "-0.03em", marginBottom: 10 }}>
            {doneInfo.outcome === "blocked" ? DONE_HEADLINE.blocked : doneInfo.first ? "First task done." : doneInfo.outcome ? DONE_HEADLINE[doneInfo.outcome] : "Checked in for today."}
          </h2>
          <p style={{ fontSize: 14, color: "var(--bm-text3)", marginBottom: isFirstSession ? 16 : 20, lineHeight: 1.6 }}>
            {doneInfo.outcome === "blocked"
              ? "The task was not done. Tomorrow's task starts from what got in the way."
              : doneInfo.first
              ? "Most people never get this far. Tomorrow's task starts from what you just did."
              : "Tomorrow's task starts from what you just did."}
            {displayName ? ` See you tomorrow, ${displayName.split(" ")[0]}.` : ""}
          </p>

          {/* ── First-session: 7-day projection ── */}
          {isFirstSession && (() => {
            const sk = (project?.startup_stage ?? "Idea").toLowerCase();
            const milestones = WEEK_ONE_MILESTONES[sk] ?? WEEK_ONE_MILESTONES.idea;
            return (
              <motion.div
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.3 }}
                style={{ background: "var(--bm-bg2)", border: "1px solid var(--bm-border)", borderRadius: 14, padding: "18px 20px", marginBottom: 20, textAlign: "left" }}
              >
                <div style={{ fontSize: 10, fontWeight: 700, color: "var(--bm-text3)", textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 14 }}>
                  If you do this every day — week 1 for a {project?.startup_stage ?? "Idea"} stage founder
                </div>
                {milestones.map((m, i) => (
                  <div key={i} style={{ display: "flex", gap: 12, alignItems: "flex-start", paddingBottom: i < milestones.length - 1 ? 10 : 0, marginBottom: i < milestones.length - 1 ? 10 : 0, borderBottom: i < milestones.length - 1 ? "1px solid var(--bm-border)" : "none" }}>
                    <span style={{ fontSize: 11, color: "var(--bm-text4)", fontFamily: "monospace", paddingTop: 1, flexShrink: 0, minWidth: 36 }}>Day {m.day}</span>
                    <span style={{ fontSize: 13, color: "var(--bm-text2)", lineHeight: 1.5 }}>{m.milestone}</span>
                  </div>
                ))}
              </motion.div>
            );
          })()}

          <FinishExtras
            startup={project?.name ?? project?.title ?? ""}
            band={stageBand(project?.startup_stage)}
            outcome={doneInfo.outcome}
            tasksCompleted={Math.max(1, parseInt(storage.get("bm_tasks_completed_total") ?? "0", 10) || 0)}
          />

          {activePattern && (
            <div style={{ marginBottom: 20, textAlign: "left" }}>
              <PaywallMoment
                trigger={plan === "free" ? "pattern" : "pattern"}
                patternMessage={activePattern.message}
                onDismiss={() => setActivePattern(null)}
              />
            </div>
          )}



          <div style={{ display: "flex", flexDirection: isMobile ? "column" : "row", gap: 10, justifyContent: "center" }}>
            <button onClick={() => window.location.assign("/reflect")} style={{ padding: "12px 20px", borderRadius: 10, border: "none", background: "var(--grad-primary)", color: "white", fontSize: 13, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}>{storage.get(`bm_reflect_done_${new Date().toISOString().slice(0, 10)}`) === "1" ? "Open today's reflection" : "Reflect on today →"}</button>
            <button onClick={() => router.push("/overview")} style={{ padding: "12px 20px", borderRadius: 10, border: "1px solid var(--bm-border)", background: "transparent", color: "var(--bm-text2)", fontSize: 13, cursor: "pointer", fontFamily: "inherit" }}>View full dashboard</button>
          </div>
          {userId && activeProjectId && <div style={{textAlign:"left",marginTop:16}}>
            <EvidenceMilestonePanel userId={userId} projectId={activeProjectId} checkinDone={evidenceCueEnabled} />
          </div>}
        </motion.div>

        <div style={{ marginTop: 24, padding: "14px 18px", background: "rgba(99,102,241,0.06)", border: "1px solid rgba(99,102,241,0.18)", borderRadius: 12, textAlign: "center" }}>
          <p style={{ fontSize: 12, color: "var(--bm-text3)", margin: "0 0 10px" }}>Know a founder who needs this?</p>
          <div style={{ display: "flex", gap: 8, justifyContent: "center", flexWrap: "wrap" }}>
            <button onClick={() => router.push("/invite")} style={{ padding: "7px 14px", borderRadius: 8, border: "1px solid var(--bm-border)", background: "var(--bm-bg3)", color: "var(--bm-text2)", fontSize: 12, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}>
              Invite a founder →
            </button>
            <button onClick={() => router.push("/progress")} style={{ padding: "7px 14px", borderRadius: 8, border: "1px solid var(--bm-border)", background: "transparent", color: "var(--bm-text3)", fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}>
              Share this week's progress
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ── Greeting line ─────────────────────────────────────────────────────────
  const firstName = displayName?.split(" ")[0] ?? null;
  const greetingLine = firstName
    ? `${getGreeting()}, ${firstName}`
    : getGreeting();

  const isDayOneColdStart = accountAgeDays <= 1 && streak === 0 && !done;
  const weekOneStageKey = (project?.startup_stage ?? "Idea").toLowerCase();
  const weekOneMilestones = WEEK_ONE_MILESTONES[weekOneStageKey] ?? WEEK_ONE_MILESTONES.idea;
  const weekOneTarget = weekOneMilestones[weekOneMilestones.length - 1]?.milestone ?? WEEK_ONE_MILESTONES.idea[2].milestone;
  const weekOneStartDate = accountCreatedAt ? new Date(accountCreatedAt) : new Date();
  const weekOneDays = Array.from({ length: 7 }, (_, index) => {
    const date = addDays(weekOneStartDate, index);
    const key = localDayKey(date);
    const completed = Boolean(storage.get(`bm_task_done_${key}`) || storage.get(`bm_checkin_done_date_${userId}`) === key || storage.get("bm_checkin_done_date") === key);
    return {
      day: index + 1,
      completed,
      active: index === Math.min(6, Math.max(0, accountAgeDays)),
    };
  });

  // Only existing owner/project-scoped facts populate the compact brief.
  // The full original context cards remain available through its disclosure.
  const founderBrief = summarizeFounderBrief({
    project: project?.name ?? project?.title,
    stage: project?.startup_stage ? plainStage(project.startup_stage) : null,
    intelligence: actionData?.intelligence,
    lowConfidence: actionData?.isLowConfidence,
    hasContext: Boolean(project || getArchetypeDisplay(archetypeTags) || stageNudge || transitionEligible),
  });

  return (
    <div className="today-mood" data-mood={mood} data-tick={moodTick} data-engaged={engaged ? "true" : "false"} data-calm={calm && !engaged ? "true" : "false"} style={{ maxWidth: founderBrief ? "1120px" : "var(--mood-max, 920px)", width: "100%", minWidth: 0, boxSizing: "border-box", margin: "0 auto", padding: isMobile ? "0 2px 28px" : "20px 8px 48px", overflowX: "clip", paddingBottom: !checkinInView && !done && actionData?.action ? 96 : undefined }}>

      {/* Task-first top of page. Only the Lite/Pro toggle lives here: streak, momentum,
          stage progress and the weekly picture are in the Morning Briefing and the
          Cofounder Pulse, so repeating them above the task was noise. */}
      <motion.div
        initial={{ opacity: 0, y: -6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25 }}
        style={{ marginBottom: 14 }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, marginBottom: 10 }}>
          <MoodStrip mood={mood} engaged={engaged} />
          {firstRun ? null : <UIModeToggle mode={uiMode} onChange={setUIMode} />}
        </div>

      </motion.div>

      {debtSuppression && !aiAction && (
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          style={{
            background: "var(--bm-bg2)",
            border: "1px solid var(--bm-border)",
            borderRadius: 12,
            padding: isMobile ? 18 : 22,
            marginBottom: 14,
          }}
        >
          <div style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
            <AlertCircle size={20} color="var(--bm-red)" style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              <div style={{ fontSize: 10, color: "var(--bm-text3)", textTransform: "uppercase", letterSpacing: "0.08em", fontFamily: "'DM Mono', monospace", marginBottom: 8 }}>
                Execution debt
              </div>
              <p style={{ color: "var(--bm-text)", fontSize: isMobile ? 15 : 16, lineHeight: 1.45, margin: "0 0 10px" }}>
                {sanitizeOutput(debtSuppression.debtMessage)}
              </p>
              {debtSuppression.interventionHint && (
                <p style={{ color: "var(--bm-text2)", fontSize: 13, lineHeight: 1.55, margin: "0 0 14px" }}>
                  {debtSuppression.interventionHint}
                </p>
              )}
              <button
                onClick={() => void handleAcknowledgeDebt()}
                disabled={actionLoading}
                style={{
                  border: "1px solid var(--bm-red-bd)",
                  background: "var(--bm-red-dim)",
                  color: "var(--bm-red)",
                  borderRadius: 8,
                  padding: "9px 12px",
                  cursor: actionLoading ? "default" : "pointer",
                  fontSize: 13,
                  fontFamily: "inherit",
                }}
              >
                {actionLoading ? "Generating..." : "I understand - give me today's task"}
              </button>
            </div>
          </div>
        </motion.div>
      )}

      {/* Brief is a compact companion, never a competing block above the task.
          Its mobile disclosure opens below both recommendation and check-in. */}
      <FounderBrief summary={founderBrief} task={<>
      <section aria-label="Today's recommendation">
      {!actionData && presentationPreview && !aiFetchFailed ? (
        <div data-testid="today-saved-preview" role="status" aria-live="polite" style={{marginBottom:14,padding:isMobile?"18px 16px":"24px 20px",border:"1px solid var(--bm-border2)",borderRadius:12,background:"var(--bm-bg2)"}}>
          <p style={{margin:"0 0 8px",fontSize:12,color:"var(--bm-text3)"}}>Saved recommendation · checking for updates</p>
          <h2 style={{margin:"0 0 8px",fontSize:isMobile?22:28,lineHeight:1.25,fontWeight:750,color:"var(--bm-text)",overflowWrap:"anywhere"}}>{sanitizeOutput(presentationPreview.action)}</h2>
          <p style={{margin:0,fontSize:14,color:"var(--bm-text2)"}}>{sanitizeOutput(presentationPreview.why)}</p>
        </div>
      ) : !actionData && !aiFetchFailed ? (
        /* Loading skeleton — shown while AI fetch is in flight */
        /* Never shows generic task; waits for the real personalised task */
        <div role="status" aria-busy="true"
          style={{
            padding: 1,
            borderRadius: 12,
            background: "var(--bm-border2)",
            marginBottom: 14,
          }}
        >
          <div style={{ background: "var(--bm-bg2)", borderRadius: 11, padding: isMobile ? "20px" : "28px 30px 24px" }}>
            {/* Meta row skeleton */}
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 6, marginBottom: 20, textAlign: "center" }}>
              <div className="animate-spin" style={{ width: 22, height: 22, borderRadius: "50%", border: "2px solid var(--bm-border2)", borderTopColor: "var(--bm-accent)" }} />
              <span style={{ fontSize: 13, color: "var(--bm-text2)" }}>{streamLabel ?? "Preparing your decision brief..."}</span>

            </div>

            {/* Primary action skeleton */}
            <div style={{ background: "var(--bm-bg)", border: "1px solid var(--bm-border)", borderRadius: 10, padding: isMobile ? "16px" : "18px", marginBottom: 14 }}>
              <div style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
                <div style={{ width: 26, height: 26, borderRadius: 6, background: "var(--bm-bg3)", flexShrink: 0, animation: "bm-pulse 1.4s ease-in-out infinite" }} />
                <div style={{ flex: 1 }}>
                  <div style={{ height: 10, width: 100, borderRadius: 4, background: "var(--bm-bg3)", marginBottom: 12, animation: "bm-pulse 1.4s ease-in-out infinite" }} />
                  <div style={{ height: 28, width: "90%", borderRadius: 6, background: "var(--bm-bg3)", marginBottom: 8, animation: "bm-pulse 1.4s ease-in-out infinite 0.05s" }} />
                  <div style={{ height: 28, width: "70%", borderRadius: 6, background: "var(--bm-bg3)", marginBottom: 10, animation: "bm-pulse 1.4s ease-in-out infinite 0.1s" }} />
                  <div style={{ height: 14, width: "80%", borderRadius: 4, background: "var(--bm-bg3)", animation: "bm-pulse 1.4s ease-in-out infinite 0.15s" }} />
                </div>
              </div>
            </div>

            {/* Rationale skeleton */}
            <div style={{ background: "var(--bm-bg3)", border: "1px solid var(--bm-border)", borderRadius: 10, padding: "14px 16px", marginBottom: 18 }}>
              <div style={{ height: 10, width: 120, borderRadius: 4, background: "var(--bm-bg4)", marginBottom: 10, animation: "bm-pulse 1.4s ease-in-out infinite" }} />
              <div style={{ height: 14, width: "95%", borderRadius: 4, background: "var(--bm-bg4)", marginBottom: 6, animation: "bm-pulse 1.4s ease-in-out infinite 0.05s" }} />
              <div style={{ height: 14, width: "80%", borderRadius: 4, background: "var(--bm-bg4)", animation: "bm-pulse 1.4s ease-in-out infinite 0.1s" }} />
            </div>

            {/* Draft skeleton */}
            <div style={{ background: "var(--bm-bg3)", border: "1px solid var(--bm-border)", borderRadius: 10, padding: "14px 16px" }}>
              <div style={{ height: 10, width: 110, borderRadius: 4, background: "var(--bm-bg4)", marginBottom: 12, animation: "bm-pulse 1.4s ease-in-out infinite" }} />
              <div style={{ height: 80, borderRadius: 9, background: "var(--bm-bg4)", animation: "bm-pulse 1.4s ease-in-out infinite 0.1s" }} />
            </div>
          </div>
        </div>
      ) : aiFetchFailed && !actionLoading ? (
        <IntelligenceUnavailableCard
          lastSuccessAt={userId ? (() => {
            const ts = storage.get(`bm_today_action_cache_ts_${userId}`);
            return ts ? Number(ts) : null;
          })() : null}
          hasLastRecommendation={!!lastGoodActionRef.current}
          failure={aiFailure}
          onRetry={() => { setActionChecked(false); setAiFetchFailed(false); setAiFailure(null); setRetryAction(v => v + 1); }}
          onUseLastRecommendation={() => {
            if (lastGoodActionRef.current) setAiAction(lastGoodActionRef.current);
            setAiFetchFailed(false);
          }}
          onContinueBaseline={userId ? () => setAiFetchFailed(false) : undefined}
          projectId={project?.id}
        />
      ) : actionData ? (
        <>
        {quickDoneOpen && actionData && (
          <div role="group" aria-label="Confirm today's task is done" style={{ background: "var(--bm-bg2)", border: "1px solid var(--bm-border)", borderRadius: 12, padding: "12px 14px", marginBottom: 12 }}>
            <div style={{ fontSize: 13, color: "var(--bm-text)", fontWeight: 600, marginBottom: 4 }}>Did you finish today&apos;s task?</div>
            <div style={{ fontSize: 12, color: "var(--bm-text3)", lineHeight: 1.45, marginBottom: 10, overflowWrap: "anywhere" }}>{presentationData!.action}</div>
            {saveError && <p role="alert" style={{ fontSize: 12, color: "var(--bm-red, #E5484D)", lineHeight: 1.45, margin: "0 0 10px" }}>{saveError}</p>}
            <div style={{ display: "flex", gap: 8 }}>
              <button
                type="button"
                disabled={submitting || swapStatus !== null}
                onClick={() => {
                  if (submitting || swapStatus !== null) return;
                  setSubmitting(true);
                  // Same rule as the outcome buttons: open the reflection only after the server confirms the save,
                  // and carry the project the task was for.
                  void handleCheckIn("completed", () => {
                    window.location.assign(`/reflect?outcome=completed${project?.id ? `&project=${project.id}` : ""}`);
                  }).catch(() => { setSubmitting(false); });
                }}
                style={{ minHeight: 40, padding: "0 14px", borderRadius: 8, border: "none", background: "var(--bm-accent)", color: "#151109", fontSize: 13, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}
              >
                {submitting ? "Recording..." : "Yes, done"}
              </button>
              <button type="button" onClick={() => setQuickDoneOpen(false)} style={{ minHeight: 40, padding: "0 14px", borderRadius: 8, border: "1px solid var(--bm-border2)", background: "transparent", color: "var(--bm-text2)", fontSize: 13, cursor: "pointer", fontFamily: "inherit" }}>Not yet</button>
            </div>
          </div>
        )}
        <motion.div
        ref={actionCardRef}
        initial={false}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.08 }}
        style={{
          marginBottom: 14,
          }}
      >
        <div style={{ padding: isMobile ? "4px 2px 0" : "8px 0 0" }}>

          <div
            id="today-action"
            style={{
              scrollMarginTop: 16,
              marginBottom: "var(--space-4)",
              display: "block",
              minWidth: 0,
            }}
          >
            {pin && (
              <p style={{ margin: "0 0 var(--space-2)", fontSize: "var(--text-sm)", color: "var(--bm-text2)" }}>
                Pinned from Break My Startup: {pin.title}{" "}
                <button type="button" onClick={() => void releasePin()} disabled={pinBusy} style={{ background: "none", border: "none", padding: 0, minHeight: 44, color: "var(--bm-text)", textDecoration: "underline", cursor: "pointer", font: "inherit" }}>
                  {pinBusy ? "Releasing…" : "Not this one"}
                </button>
              </p>
            )}
            <TodayCommandCenter
              action={linkifyChannels(sanitizeOutput(presentationData!.action))}
              lowConfidence={actionData.isLowConfidence}
              rationale={[sanitizeOutput(presentationRationale), lessonFor(actionData.missionKind, accountAgeDays, project?.tasksCompleted ?? 0)].filter(Boolean).join(" ")}
              whyMore={whyThisMarkdown(buildWhyThis({ isAI: actionData.isAI, isLowConfidence: actionData.isLowConfidence, reflexion: actionData.reflexion, intelligence: actionData.intelligence }))}
              expectedEvidence={actionData.intelligence?.decision?.top_candidate?.expected_evidence}
              kicker={actionData.missionLabel}
              accent={missionAccent(actionData.missionKind)}
              reasons={presentationData!.missionReasons}
              executeLabel={draftLabel(draftShape)}
              whyNow={whyNowLine}
              whyNowHref={whyNowLink}
              onExecute={() => router.push(workHref)}
              actionTitle={presentationData?.action ? sanitizeOutput(presentationData.action) : null}
              timeText={actionData?.action && statedMinutes(actionData.action) ? `${statedMinutes(actionData.action)} min` : (actionData?.time ?? null)}
              done={done}
              reflected={storage.get(`bm_reflect_done_${new Date().toISOString().slice(0, 10)}`) === "1"}
              streak={streak}
              firstStep={presentationData?.firstStep ?? null}
              onEngage={setTimerRunning}
            />
            {activeProjectId && prepKind === "validation_kit" && !done && !actionLoading && !replacingTask && (
              <button type="button" onClick={()=>router.push(interviewStarterHref(activeProjectId))} style={{display:"block",marginTop:8,minHeight:44,border:"1px solid var(--bm-border2)",borderRadius:9,background:"transparent",color:"var(--bm-text)",fontSize:"var(--text-sm)",fontWeight:600,padding:"8px 12px",cursor:"pointer"}}>Start a customer interview</button>
            )}
            {userId && activeProjectId && aiAction?.action && !done && !actionLoading && !replacingTask && !aiAction.radarItemId && (
              <TodayConnectorSuggestion userId={userId} projectId={activeProjectId} task={sanitizeOutput(presentationData!.action)} />
            )}

          </div>



          {/* Meta row — simplified */}
          <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "4px 10px", marginBottom: 12 }}>
            {project?.startup_stage && (
              <span className="bm-badge bm-badge-accent" style={{ textTransform: "uppercase", letterSpacing: "0.06em" }}>
                {plainStage(project.startup_stage)}
              </span>
            )}
            {/teardown/i.test(`${actionData?.action ?? ""} ${actionData?.why ?? ""}`) && (
              <span style={{ fontSize: "var(--text-xs)", color: "var(--bm-text2)" }}>From your teardown</span>
            )}
            {actionData.isAI && !actionLoading && (
              <span style={{ fontSize: "var(--text-xs)", color: "var(--bm-text2)" }}>Uses your project history</span>
            )}
            {actionLoading && (
              <span style={{ fontSize: "var(--text-xs)", color: "var(--bm-text3)", display: "flex", alignItems: "center", gap: "var(--space-2)" }}>
                <span style={{ display: "inline-block", width: 6, height: 6, borderRadius: "50%", background: "var(--bm-accent)", opacity: 0.6, animation: "bm-pulse 1.2s ease-in-out infinite" }} />
                {sanitizeOutput(streamLabel ?? "Calibrating...")}
              </span>
            )}
            {!actionData.isAI && !actionLoading && (
              <span style={{ fontSize: "var(--text-xs)", color: "var(--bm-text3)", fontStyle: "italic" }}>
                Baseline objective
              </span>
            )}
            <span style={{ fontSize: "var(--text-xs)", color: "var(--bm-text3)", display: "flex", alignItems: "center", gap: "var(--space-1)", marginLeft: "auto" }}>
              {actionData.difficulty && (
                <span className="bm-badge" style={{
                  fontWeight: 700,
                  textTransform: "capitalize",
                  color: actionData.difficulty === "deep" ? "var(--bm-red)" : actionData.difficulty === "light" ? "var(--bm-green)" : "var(--bm-text3)",
                  background: actionData.difficulty === "deep" ? "rgba(224,85,85,0.12)" : actionData.difficulty === "light" ? "rgba(74,184,176,0.12)" : "var(--bm-bg3)",
                  border: `1px solid ${actionData.difficulty === "deep" ? "rgba(224,85,85,0.3)" : actionData.difficulty === "light" ? "rgba(74,184,176,0.3)" : "var(--bm-border)"}`,
                }}>
                  {actionData.difficulty}
                </span>
              )}
            </span>
          </div>

          {project?.id && (
            <TaskAudience projectId={project.id} projectName={productName || "your project"} targetUsers={targetUsers} onChanged={() => { storage.remove(`bm_today_action_cache_${userId}`); setForceActionRefresh((n) => n + 1); }} />
          )}
          {!done && !actionLoading && (
            <div className="mood-dim">
            <ReplaceWithReason
              taskText={actionData.action ?? ""}
              projectId={project?.id ?? null}
              busy={replacingTask}
              onReplace={handlePreTaskReplace}
            />
            </div>
          )}

          {/* Script instruction (only when there is no prepared work to show instead) */}
          {!prepKind && <div style={{
            display: "flex", alignItems: "center", gap: "var(--space-2)", marginBottom: "var(--space-3)",
            padding: "var(--space-2) var(--space-3)", borderRadius: "var(--r-lg)",
            background: "var(--bm-bg3)", border: "1px solid var(--bm-border)",
          }}>
            <div>
              <p style={{ fontSize: "var(--text-sm)", fontWeight: 700, color: "var(--bm-text)", margin: "0 0 1px" }}>
                {isOutreachAction ? "Prepare the message" : "Prepare the script"}
              </p>
              <p style={{ fontSize: "var(--text-xs)", color: "var(--bm-text3)", margin: 0 }}>
                {isOutreachAction
                  ? "Project context is pre-filled. Adjust only what improves clarity."
                  : "Use the script as written unless the context is wrong."}
              </p>
            </div>
          </div>}

          {/* Supplementary context — the rationale text itself now lives
              only in DecisionBrief's "Why now" section above (line ~2533);
              this used to repeat the identical paragraph a second time
              under "Strategic rationale" right below it. Kept here: the
              genuinely additional bits that aren't in DecisionBrief. */}
          {(actionData.reflexion?.lastReflectionUsed || actionData.reflexion?.wasHardFallback || uiMode === "pro") && (
            <div style={{ background: "var(--bm-bg3)", border: "1px solid var(--bm-border)", borderRadius: "var(--r-xl)", padding: isMobile ? "var(--space-4)" : "var(--space-4) var(--space-4)", marginBottom: "var(--space-5)" }}>
              <div style={{ fontSize: "var(--text-xs)", fontWeight: 400, color: "var(--bm-text3)", textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: "var(--space-2)", display: "flex", alignItems: "center", gap: 5, fontFamily: "'DM Mono', monospace" }}>
                <Brain size={10} color="var(--bm-text3)" /> Context
              </div>
              {actionData.reflexion?.lastReflectionUsed && (
                <div style={{ fontSize: "var(--text-xs)", color: "var(--bm-text3)", marginBottom: "var(--space-2)" }}>
                  {actionData.reflexion.lastReflectionSummary ? `Shaped by your last reflection. ${actionData.reflexion.lastReflectionSummary}` : "Shaped by your last reflection."}
                </div>
              )}
              {actionData.reflexion?.wasHardFallback && (
                <div style={{ fontSize: "var(--text-xs)", color: "var(--bm-text3)", marginBottom: "var(--space-2)", display: "flex", alignItems: "center", gap: "var(--space-2)" }}>
                  <AlertCircle size={11} color="var(--bm-text3)" />
                  Today's AI draft didn't meet our concreteness bar, so this is a proven fallback task instead — still real, just not freshly composed.
                </div>
              )}
              {uiMode === "pro" ? (() => {
                const items = [
                  ...(actionData.intelligence?.decision?.top_candidate?.expected_evidence
                    ? [{ label: "Expected evidence", value: actionData.intelligence.decision.top_candidate.expected_evidence }]
                    : []),
                  ...(actionData.isLowConfidence
                    ? [{ label: "Uncertainty", value: "This recommendation is intended to gather a concrete signal before stronger guidance is given." }]
                    : []),
                ];
                if (!items.length) return null;
                return (
                  <div style={{ marginTop: "var(--space-2)", padding: "10px 12px", borderRadius: "var(--r-md)", background: "var(--bm-intel-dim)", border: "1px solid var(--bm-intel-bd)", display: "flex", flexDirection: "column", gap: 6 }}>
                    {items.map((item, i) => (
                      <div key={i} style={{ display: "flex", gap: 8, fontSize: 12, lineHeight: 1.5 }}>
                        <span style={{ color: "var(--bm-text3)", flexShrink: 0, minWidth: 90 }}>{item.label}</span>
                        <span style={{ color: "var(--bm-text)" }}>{item.value}</span>
                      </div>
                    ))}
                  </div>
                );
              })() : null}
            </div>
          )}

          <div className="mood-secondary"><RadarToday projectId={project?.id ?? null} /></div>
          <div ref={hideLegacy ? executionScriptRef : undefined} style={{ scrollMarginTop: 16 }}>
          {actionData?.action && aiAction?.radarItemId && radar.signal.item?.id === aiAction.radarItemId && (
            <RadarItemCard item={radar.signal.item} onChange={radar.reload} />
          )}
          {presentationData?.action && presentationData.doneWhen && (
            <p style={{ margin: "8px 2px 0", fontSize: "var(--text-sm)", color: "var(--bm-text3)", lineHeight: 1.5 }}>
              <span style={{ fontWeight: 700 }}>Done when:</span> {sanitizeOutput(presentationData!.doneWhen ?? "")}
            </p>
          )}
          </div>

          {/* ── Message template — pre-filled with real project values ── */}
          {hideLegacy ? null : noDraft ? (
            <div ref={executionScriptRef} style={{ background: "var(--bm-bg3)", border: "1px solid var(--bm-border)", borderRadius: "var(--r-xl)", padding: "var(--space-4)", display: "grid", gap: "var(--space-3)" }}>
              {actionData.missionLabel && (
                <div style={{ fontSize: "var(--text-xs)", fontWeight: 700, color: "var(--bm-text3)" }}>
                  Today is a {actionData.missionLabel.toLowerCase()} day{presentationData!.missionReasons?.[0] ? `: ${presentationData!.missionReasons[0]}` : ""}
                </div>
              )}
              {presentationData!.firstStep && (
                <div>
                  <div style={{ fontSize: "var(--text-xs)", fontWeight: 700, color: "var(--bm-text3)", marginBottom: 2 }}>Start with</div>
                  <p style={{ margin: 0, fontSize: "var(--text-base)", color: "var(--bm-text)", lineHeight: "var(--leading-relaxed)" }}>{sanitizeOutput(presentationData!.firstStep ?? "")}</p>
                </div>
              )}
              {presentationData!.doneWhen && (
                <div>
                  <div style={{ fontSize: "var(--text-xs)", fontWeight: 700, color: "var(--bm-text3)", marginBottom: 2 }}>Done when</div>
                  <p style={{ margin: 0, fontSize: "var(--text-base)", color: "var(--bm-text2)", lineHeight: "var(--leading-relaxed)" }}>{sanitizeOutput(presentationData!.doneWhen ?? "")}</p>
                </div>
              )}
            </div>
          ) : (
          <div ref={executionScriptRef} style={{ background: "var(--bm-bg3)", border: "1px solid var(--bm-border)", borderRadius: "var(--r-xl)", padding: isMobile ? "var(--space-4)" : "var(--space-4) var(--space-4)" }}>
            <div style={{ display: "flex", alignItems: isMobile ? "stretch" : "center", justifyContent: "space-between", marginBottom: "var(--space-2)", gap: "var(--space-2)", flexDirection: isMobile ? "column" : "row" }}>
              <span style={{ fontSize: "var(--text-xs)", fontWeight: 700, color: "var(--bm-text3)", textTransform: "uppercase", letterSpacing: "0.08em" }}>
                {isOutreachAction ? "Execution draft" : "Execution script"}
              </span>
              <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)", width: isMobile ? "100%" : "auto" }}>
                <button
                  onClick={() => void handleShareMessage()}
                  style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 5, padding: "4px 10px", borderRadius: "var(--r-lg)", border: "1px solid var(--bm-border)", background: "transparent", color: "var(--bm-text3)", fontSize: "var(--text-xs)", cursor: "pointer", fontFamily: "inherit", flex: isMobile ? 1 : "0 0 auto" }}
                >
                  {shared ? <><Check size={11} color="var(--bm-green)" /> Shared</> : <>↗ Share</>}
                </button>
                <button onClick={handleCopy}
                  style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 5, padding: "4px 10px", borderRadius: "var(--r-lg)", border: "1px solid var(--bm-border)", background: "transparent", color: "var(--bm-text3)", fontSize: "var(--text-xs)", cursor: "pointer", fontFamily: "inherit", flex: isMobile ? 1 : "0 0 auto" }}>
                  {copied ? <><Check size={11} color="var(--bm-green)" /> Copied</> : <><Copy size={11} /> Copy</>}
                </button>
              </div>
            </div>
            {isOutreachAction ? (
              <textarea
                value={draftMessage ?? ""}
                onChange={e => setDraftMessage(e.target.value)}
                rows={4}
                style={{ width: "100%", background: "var(--bm-bg2)", border: "1px solid var(--bm-border2)", borderRadius: "var(--r-lg)", padding: "var(--space-3) var(--space-3)", fontSize: isMobile ? "var(--text-md)" : "var(--text-base)", color: "var(--bm-text)", outline: "none", fontFamily: "inherit", resize: "vertical", boxSizing: "border-box", lineHeight: "var(--leading-relaxed)", transition: "border-color 0.15s" }}
                onFocus={e => { e.target.style.borderColor = "var(--bm-accent-bd)"; }}
                onBlur={e => { e.target.style.borderColor = "var(--bm-border2)"; }}
              />
            ) : (
              <p style={{ fontSize: isMobile ? "var(--text-md)" : "var(--text-base)", color: "var(--bm-text2)", margin: 0, lineHeight: "var(--leading-relaxed)", fontStyle: "italic" }}>&ldquo;{sanitizeOutput(draftMessage ?? presentationData!.message)}&rdquo;</p>
            )}
          </div>
          )}
          {actionData.groundedIn && actionData.groundedIn.length > 0 && (
            <div style={{ marginTop: "var(--space-3)", fontSize: "var(--text-xs)", color: "var(--bm-text3)" }}>
              Where they talk about this:{" "}
              {actionData.groundedIn.map((g, i) => (
                <a key={g.url} href={g.url} target="_blank" rel="noopener noreferrer" style={{ color: "var(--bm-accent)", marginRight: 10 }}>
                  {sanitizeOutput(g.title).slice(0, 60)}{i < actionData.groundedIn!.length - 1 ? "" : ""}
                </a>
              ))}
            </div>
          )}
        </div>
      </motion.div>

      </>
      ) : null}
      </section>

      {/* ── Choose channel & audience ── */}
      {actionData && !actionLoading && !noDraft && !hideLegacy && (
      <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.12 }}
        style={{ background: "var(--bm-bg2)", border: "1px solid var(--bm-border)", borderRadius: "var(--r-3xl)", padding: isMobile ? "var(--space-5)" : "var(--space-5) var(--space-6)", marginBottom: "var(--space-4)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)", marginBottom: "var(--space-1)" }}>
          <div style={{
            width: 22, height: 22, borderRadius: "50%",
            background: "var(--bm-bg4)", color: "var(--bm-text3)",
            display: "flex", alignItems: "center", justifyContent: "center",
            fontSize: "var(--text-xs)", fontWeight: 800, flexShrink: 0,
          }}>3</div>
          <div style={{ fontSize: "var(--text-sm)", fontWeight: 600, color: "var(--bm-text2)" }}>Choose channel &amp; audience</div>
        </div>
        <p style={{ fontSize: "var(--text-xs)", color: "var(--bm-text3)", marginBottom: "var(--space-4)", lineHeight: "var(--leading-normal)", paddingLeft: 30 }}>
          {targetUsers
            ? <>Reach your <strong style={{ color: "var(--bm-text3)", fontWeight: 500 }}>{targetUsers}</strong> directly. At least 3 people. Done counts even if they don't reply.</>
            : "At least 3 people. Done counts as done even if they don't reply. Replies are a bonus."}
        </p>
        {(() => {
          // Same honesty constraint as the tile grid this replaces: only
          // "Email personally" gets a synthesized mailto: (real draft
          // content behind it). Everything else either has a real url in
          // DESTINATIONS or has no real target data (no phone number, no
          // profile URL) — those stay selectable but inert, same as before,
          // never a fabricated link or a fabricated recipient count.
          const channels = destinations.map(d => {
            const isEmail = d.label === "Email personally";
            const mailHref = isEmail
              ? `mailto:?subject=${encodeURIComponent(project?.name ? `Quick question about ${project.name}` : "Quick question")}&body=${encodeURIComponent(draftMessage ?? presentationData?.message ?? "")}`
              : undefined;
            const href = d.url ?? mailHref;
            return { ...d, href, inert: !href };
          });
          const defaultChannel = channels.find(c => !c.inert) ?? channels[0];
          const active = channels.find(c => c.label === selectedChannel) ?? defaultChannel;

          return (
            <>
              <div style={{ display: "flex", gap: "var(--space-2)", flexWrap: "wrap", marginBottom: "var(--space-4)" }}>
                {channels.map(c => {
                  const isActive = active?.label === c.label;
                  return (
                    <button
                      key={c.label}
                      type="button"
                      onClick={() => setSelectedChannel(c.label)}
                      style={{
                        display: "flex", alignItems: "center", gap: 8,
                        padding: "8px 14px", borderRadius: "var(--r-full, 999px)",
                        border: `1px solid ${isActive ? "var(--bm-accent-bd)" : "var(--bm-border2)"}`,
                        background: isActive ? "var(--bm-accent-dim)" : "var(--bm-bg3)",
                        cursor: "pointer", fontFamily: "inherit", textAlign: "left",
                      }}
                    >
                      <span aria-hidden style={{
                        width: 7, height: 7, borderRadius: "50%", flexShrink: 0,
                        background: isActive ? "var(--bm-accent)" : "var(--bm-border3)",
                      }} />
                      <span>
                        <span style={{ display: "block", fontSize: "var(--text-xs)", fontWeight: 600, color: isActive ? "var(--bm-text)" : "var(--bm-text2)" }}>
                          {c.icon} {c.label}
                        </span>
                        <span style={{ display: "block", fontSize: 10, color: "var(--bm-text4)", marginTop: 1 }}>
                          {c.inert ? "No linked destination — do this one manually" : targetUsers ? `Reach ${targetUsers}` : "Opens in a new tab"}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
              <a
                href={active?.href}
                target={active?.href ? "_blank" : undefined}
                rel={active?.href ? "noopener noreferrer" : undefined}
                onClick={!active?.href ? (e) => e.preventDefault() : undefined}
                style={{
                  display: "inline-flex", alignItems: "center", justifyContent: "center",
                  padding: "10px 20px", borderRadius: "var(--r-lg)",
                  background: active?.href ? "var(--bm-accent)" : "var(--bm-bg4)",
                  color: active?.href ? "var(--bm-bg)" : "var(--bm-text4)",
                  fontSize: "var(--text-sm)", fontWeight: 700, textDecoration: "none",
                  cursor: active?.href ? "pointer" : "default",
                }}
              >
                {active ? `Send via ${active.label}` : "Send"}
              </a>
            </>
          );
        })()}
      </motion.div>
      )}

      {/* ── Check-in ── */}
      <motion.div id="checkin" ref={setCheckinEl} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.16 }}
        style={{ background: "var(--bm-bg2)", border: "1px solid var(--bm-border2)", borderRadius: "var(--r-3xl)", padding: isMobile ? "var(--space-5)" : "var(--space-5) var(--space-6)", scrollMarginTop: 80 }}>

        {/* Stage motivator */}
        {project?.startup_stage && (
          <p
            style={{
              fontSize: "var(--text-sm)",
              color: "var(--bm-text3)",
              marginBottom: "var(--space-4)",
              lineHeight: "var(--leading-normal)",
              fontStyle: "italic",
            }}
          >
            {{
              Idea: "At Idea stage, one conversation with a real person beats a week of planning.",
              Validation: "Validation is about behaviour, not opinions. Did someone commit time or money?",
              MVP: "Stop polishing. Every day you don't share it, you're building in the dark.",
              Launch: "Visibility compounds. Every post, every DM, every share is a future customer.",
              Growth: "Retention beats acquisition. The best founders call churned users.",
              Revenue: "Revenue is a signal. Today's action helps you read it accurately.",
            }[project.startup_stage] ??
              "Momentum compounds. The work you do today shapes tomorrow's recommendation."}
          </p>
        )}

        <h2 style={{ fontFamily: "'Syne', sans-serif", fontSize: isMobile ? 22 : 24, fontWeight: 700, letterSpacing: "-0.02em", color: "var(--bm-text)", margin: "0 0 6px" }}>
          How did it go?
        </h2>
        <div style={{ fontSize: 14, color: "var(--bm-text2)", marginBottom: 16, lineHeight: 1.5 }}>
          Tapping one records that outcome now and opens the reflection page, where you add one line and can pick a different outcome. It takes about 20 seconds, and tomorrow's task is built from it.
        </div>
        <PendingCheckInReceipt
          pending={earlierCheckIn}
          activeProjectId={project?.id}
          busy={submitting || confirmingPending}
          mayDismiss={pendingReceiptMessage.startsWith("There’s no saved receipt")}
          onCheck={pending => void confirmEarlierCheckIn(pending)}
          onDismiss={() => {
            if (!pendingStorageKey) return;
            storage.remove(pendingStorageKey);
            setPendingTodayCheckIn(null);
            setSaveError("");
            setPendingReceiptMessage("Earlier check-in reminder dismissed. No new check-in was recorded.");
          }}
        />
        {swapStatus && <p role="status" style={{fontSize: 13, color: "var(--bm-text2)"}}>{swapStatus === "pending" ? "Confirming your alternative before recording an outcome…" : <>Could not confirm your alternative. <button type="button" className="bm-readable-control" onClick={() => window.location.reload()}>Reload Today</button> before checking in.</>}</p>}
        {pendingReceiptMessage && <p role="status" style={{ fontSize: 13 }}>{pendingReceiptMessage}</p>}
        {saveError && <p role="alert" style={{ fontSize: 13, color: "var(--bm-red, #E5484D)", lineHeight: 1.45, margin: "0 0 12px" }}>{saveError}</p>}
        <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 4 }}>
          {OUTCOME_CHIPS.map((chip, i) => (
            <button
              key={chip.id}
              disabled={submitting || swapStatus !== null || !actionData?.action || actionLoading || aiFetchFailed}
              onClick={() => {
                if (submitting || swapStatus !== null || !actionData?.action || actionLoading || aiFetchFailed) return;
                setSubmitting(true);
                // The server confirms the save first, then this opens the reflection (the slower bookkeeping carries on
                // in the background). If the save fails, the page stays here with the message and the answer intact.
                void handleCheckIn(chip.id, () => {
                  window.location.assign(`/reflect?outcome=${chip.id}${project?.id ? `&project=${project.id}` : ""}`);
                }).catch(() => {
                  setSubmitting(false);
                });
              }}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                padding: isMobile ? "13px 14px" : "12px 14px",
                border: "1px solid var(--bm-border2)",
                borderRadius: "var(--r-xl)",
                background: "var(--bm-bg)",
                color: "var(--bm-text3)",
                cursor: submitting ? "not-allowed" : "pointer",
                fontFamily: "inherit",
                textAlign: "left" as const,
                transition: "background 0.15s",
                opacity: submitting ? 0.6 : 1,
              }}
              onMouseEnter={e => { if (!submitting) e.currentTarget.style.background = "var(--bm-bg3)"; }}
              onMouseLeave={e => { e.currentTarget.style.background = "transparent"; }}
            >
              <span>
                <span style={{ display: "block", fontSize: isMobile ? 14 : 12.5, fontWeight: 600, color: "var(--bm-text)" }}>
                  {submitting ? "Recording..." : chip.label}
                </span>
                <span style={{ display: "block", fontSize: 10.5, color: "var(--bm-text4)", marginTop: 2 }}>
                  {chip.description}
                </span>
              </span>
              <span style={{ color: "var(--bm-text3)", flexShrink: 0, fontSize: 12, fontWeight: 600 }}>Reflect ›</span>
            </button>
          ))}
        </div>
        <TrackedLinks projectId={project?.id} suggestedSource={inferSource(actionData?.action)} nudge={needsTrackedLink(actionData?.action)} />
      </motion.div>
      {userId && activeProjectId && <EvidenceMilestonePanel userId={userId} projectId={activeProjectId} />}
      </>} details={<>
      {/* Critical risks are named in the compact visible summary in both modes.
          The complete alert, evidence and recommended response are retained here. */}
      {criticalSignal ? <RiskInterrupt signal={criticalSignal} /> : null}
      {actionData?.isLowConfidence && <ContextAlignmentCard intelligence={actionData.intelligence} />}
      {/* Preserve all previous context, including the project/goal controls,
          archetype, readiness and both intelligence panels. */}
      <div style={{ marginTop: 22, display: "flex", flexDirection: "column", gap: 0, minWidth: 0 }}>
      {/* Lightweight project + stage badge — Weekly Vigil and The Reckoning
          live here as compact chips, not as their own banners. Per the
          Today-page task-first rule: DecisionBrief is the only element
          allowed a permanently-open full block. Vigil is a few words,
          always present once loaded; Reckoning renders nothing at all
          except the ~1 day a month it has something real to surface. Both
          open their full detail in a modal on tap, never inline. */}
      {project && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 14, flexWrap: "wrap" }}>
          <span style={{ fontSize: 13, fontWeight: 600, color: "var(--bm-text2)", letterSpacing: "-0.01em" }}>
            {project.name ?? project.title ?? "Your startup"}
          </span>
          {project.startup_stage && (
            <span style={{
              fontFamily: "'DM Mono', monospace",
              fontSize: 9,
              padding: "2px 8px",
              borderRadius: "var(--r-sm)",
              background: "var(--bm-bg3)",
              color: "var(--bm-text3)",
              border: "1px solid var(--bm-border)",
              textTransform: "uppercase",
              letterSpacing: "0.08em",
            }}>
              {plainStage(project.startup_stage)}
            </span>
          )}
          <GhostGoalBanner
            projectId={project.id}
            currentScore={Math.round(project.execution_score ?? 0)}
            stage={project.startup_stage ?? "Idea"}
            executionScore={project.execution_score ?? 0}
            streak={streak}
            startupSummary={(project as unknown as Record<string, unknown>).startup_summary as string | undefined}
            projectName={project.name ?? project.title ?? ""}
          />
          <ReckoningPill projectId={project.id} />
          {isDayOneColdStart ? (
            <span style={{ marginLeft: "auto", fontFamily: "'DM Mono', monospace", fontSize: 10, color: "var(--bm-accent)" }}>
              Start your streak today
            </span>
          ) : streak > 0 && (
            <span style={{ marginLeft: "auto", fontFamily: "'DM Mono', monospace", fontSize: 10, color: "var(--bm-text4)" }}>
              {streak}d
            </span>
          )}
        </div>
      )}

      {/* ── Founder archetype — compact, non-blocking presence on the daily
          page. Deliberately not a modal or a dismiss-to-proceed gate (that
          was the problem with the old Initial Analysis card) — just a small
          persistent badge, since this is a core signal the AI uses on every
          task and it should be visible somewhere the founder actually looks
          daily, not just on /memory. Tap through for the full explanation.
          Kept always-visible alongside the Intelligence Panel per the
          founder's explicit request — everything else that used to live in
          this spot moved into (or stayed in) the "Why this task?" drawer. */}
      {(() => {
        const archetype = getArchetypeDisplay(archetypeTags);
        if (!archetype) return null;
        return (
          <a
            href="/memory"
            style={{
              display: "flex", alignItems: "center", gap: 10,
              padding: "10px 14px", marginBottom: 22,
              borderRadius: 10, border: "1px solid var(--bm-border)", background: "var(--bm-bg2)",
              textDecoration: "none",
            }}
          >
            <span style={{ fontSize: 18, flexShrink: 0 }}>{archetype.icon}</span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <span style={{ fontSize: 12, fontWeight: 700, color: "var(--bm-text)" }}>{archetype.name}</span>
              <span style={{ fontSize: 11, color: "var(--bm-text3)", marginLeft: 8 }}>— your founder archetype</span>
            </div>
            <span style={{ fontSize: 11, color: "var(--bm-text4)", flexShrink: 0 }}>Learn more →</span>
          </a>
        );
      })()}

      {/* ── Stage-transition nudge — one line, links to the full prompt on
          the project page rather than duplicating it here. See
          lib/server/stageTransition.ts for how this gets computed. ── */}
      {(() => {
        // Merged 3-signal readiness — both stageNudge (stageTransition.ts,
        // fired after task/reflection) and transitionEligible (level-up
        // POST, fired once per Today load) now compute the SAME tier via
        // lib/server/stageReadiness.ts, so they can't disagree — this
        // renders once from whichever loaded first. The tier itself
        // decides the color/copy: milestone completion alone is shown
        // honestly as "checklist done, evidence thin," not dressed up as
        // the same green "ready" state a founder with real evidence and
        // solid reflections would see.
        const moment = stageNudge
          ? {
              currentStageLabel: stageNudge.currentStage,
              nextStage: stageNudge.nextStage, projectId: stageNudge.projectId,
              completed: stageNudge.completed, total: stageNudge.total, tier: stageNudge.tier,
              evidenceFilled: stageNudge.evidenceFilled, evidenceTotal: stageNudge.evidenceTotal,
              reason: stageNudge.reason,
            }
          : transitionEligible && project
            ? {
                currentStageLabel: transitionEligible.current_stage,
                nextStage: transitionEligible.next_stage, projectId: project.id,
                completed: transitionEligible.completed, total: transitionEligible.total, tier: transitionEligible.tier,
                evidenceFilled: transitionEligible.evidenceFilled, evidenceTotal: transitionEligible.evidenceTotal,
                reason: transitionEligible.reason,
              }
            : null;
        if (!moment) return null;
        const isReady = moment.tier === "ready";
        const color = isReady ? "var(--bm-green)" : "var(--bm-amber)";
        const borderVar = isReady ? "var(--bm-green-bd)" : "var(--bm-amber)";
        const bgVar = isReady ? "var(--bm-green-dim)" : "var(--bm-bg3)";
        return (
          <a
            href={moment.projectId ? `/projects/${moment.projectId}` : "/projects"}
            style={{
              display: "flex", alignItems: "center", gap: 14,
              padding: "16px 18px", marginBottom: 22,
              borderRadius: 14, border: `1px solid ${borderVar}`, background: bgVar,
              textDecoration: "none",
            }}
          >
            <div style={{ flexShrink: 0 }}>
              <RadialGauge
                value={moment.completed}
                max={Math.max(moment.total, 1)}
                size={52}
                strokeWidth={5}
                thresholds={[{ min: 0, color }]}
                duration={0.8}
              />
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 13, fontWeight: 800, color }}>
                {isReady
                  ? `Ready for ${moment.nextStage} — ${moment.completed}/${moment.total} milestones`
                  : `Checklist done for ${moment.currentStageLabel ?? ""} — evidence still thin`}
              </div>
              <div style={{ fontSize: 12, color: "var(--bm-text3)", marginTop: 2 }}>
                {isReady
                  ? `Milestones done, evidence captured, reflections back it up. Ready to review ${moment.nextStage}?`
                  : moment.reason ||
                    (moment.evidenceTotal
                      ? `${moment.evidenceFilled ?? 0}/${moment.evidenceTotal} evidence items captured so far — this is necessary work, not proof yet.`
                      : `You've finished the checklist — that's necessary, not proof. See what's missing.`)}
              </div>
            </div>
            <span style={{ fontSize: 11, flexShrink: 0, color, fontWeight: 700 }}>Review →</span>
          </a>
        );
      })()}
      </div>

      {/* The original Pro cards remain intact. In Lite they are now intentionally
          available on disclosure, never permanently stacked before the task. */}
      {actionData?.intelligence ? (
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 14, marginTop: 14, marginBottom: 14 }}>
          <WhatChangedCard items={actionData.intelligence.what_changed} />
          <IntelligencePanel data={actionData.intelligence} onSwap={swapStatus === "pending" ? undefined : handleSwapAlternative} recentOutcomes={recentOutcomes} />
          {swapStatus && <p role="status">{swapStatus === "pending" ? "Saving your alternative…" : "Couldn’t confirm the change. Your current action is still shown."}</p>}
          <RisksGapsCard signals={supportingSignals} criticalShown={Boolean(criticalSignal)} />
        </div>
      ) : null}

      </>} />
      {!checkinInView && scrolledPastFold && !done && !actionLoading && actionData?.action && (
        <button
          type="button"
          onClick={() => checkinEl?.scrollIntoView({ behavior: "smooth", block: "center" })}
          style={{ position: "fixed", left: "50%", transform: "translateX(-50%)", bottom: "max(16px, env(safe-area-inset-bottom))", zIndex: 40, minHeight: 48, padding: "0 22px", borderRadius: 999, border: "none", background: "var(--bm-text)", color: "var(--bm-bg)", fontFamily: "inherit", fontSize: 15, fontWeight: 700, cursor: "pointer", boxShadow: "0 6px 24px rgba(0,0,0,0.35)", whiteSpace: "nowrap" }}
        >
          Done? Reflect on today's task
        </button>
      )}
      {/* Secondary context follows the task and outcome controls. */}
      {isEveningSurfaced && (
        <div style={{ marginTop: 16, marginBottom: 16 }}>
          <EveningCloseout task={actionData?.action ?? null} projectId={activeProjectId} onSaved={() => { storage.set(checkinSlot!.key, "1"); }} />
        </div>
      )}
      <div aria-label="Daily context" style={{ marginTop: 18 }}>
        {/* AI usage warning */}
        {aiUsage && !aiUsage.unlimited && (aiUsage.monthlyLimit - aiUsage.monthlyUsed) <= 5 && (
          <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "7px 12px", borderRadius: 10, background: "var(--bm-bg2)", border: "1px solid var(--bm-border)", marginTop: 10 }}>
            <span style={{ fontSize: 11, color: "var(--bm-text3)", fontWeight: 600, flex: 1 }}>
              {aiUsage.monthlyLimit - aiUsage.monthlyUsed} AI calls remaining this month.
            </span>
            <a href="/upgrade" style={{ fontSize: 11, fontWeight: 700, color: "var(--bm-accent)", textDecoration: "none", whiteSpace: "nowrap" }}>Upgrade for higher limits →</a>
          </div>
        )}

      {project?.id && <RecoverySkipPilot projectId={project.id} action={
        !done && !actionLoading && !replacingTask && swapStatus===null && !pendingTodayCheckIn && aiAction?.action &&
        !aiAction.radarItemId && !aiAction.pinId && aiAction.log_row_id &&
        aiAction.intelligence?.recommendation_id===aiAction.log_row_id && actionData?.action===aiAction.action
        ? {taskTitle:aiAction.action,stage:(process.env.NEXT_PUBLIC_RECOVERY_SKIP_PILOT==="1"?storage.getJSON<CachedTodayAction|null>(`bm_today_action_cache_${userId}`,null)?.stage:undefined)??project.startup_stage??"Idea",dayKey:localDayKey(),
           logRowId:aiAction.log_row_id,recommendationId:aiAction.log_row_id} : null
      }/>}
      {firstRun ? null : (
        <EnergyCheck
          inferredNote={actionData?.intelligence?.capacity?.note ?? null}
          onLighten={() => handlePreTaskReplace({ reason: "no_motivation", mode: "shrink" })}
        />
      )}
      {firstRun ? null : <StatusTicker projectId={project?.id} cogLoad={cogLoad} recoveryActive={recoveryActive} radar={radarQuiet} />}
      {/* Last night's own first move stays visible in both modes. */}
      {uiMode === "pro" || firstRun ? null : <div className="mood-dim"><TomorrowCarry /></div>}
      {/* Lite (the default) keeps the task first: the other daily cards sit behind one quiet row. Pro shows them in place.
          A first run shows none of them. */}
      {firstRun ? null : uiMode === "pro" ? (
        <>
      <div className="mood-secondary"><CompanionBrief /></div>
      {radarNeedsBar ? <div style={{ marginBottom: 12 }}>
        <RadarBar signal={radar.signal} setup={radar.setup} auto={radar.auto} onAutoChange={radar.reload} tookOver={Boolean(aiAction?.radarItemId)} onUndo={undoRadarTakeover} onCantAttend={cantAttendRadar} />
      </div> : null}
      <div className="mood-dim"><TomorrowCarry /></div>
      <div className="mood-dim"><FollowUpCard /><WeeklyNote /><PathCard projectId={project?.id ?? null} /></div>
        </>
      ) : (
        <>
        {/* A due follow-up or reminder must never sit behind a closed row. */}
        <div className="mood-dim"><FollowUpCard /><WeeklyNote /></div>
        <Fold label="Also today" storageKey="bm_today_also_open">
      <PathCard projectId={project?.id ?? null} />
      <div className="mood-secondary"><CompanionBrief /></div>
      {radarNeedsBar ? <div style={{ marginBottom: 12 }}>
        <RadarBar signal={radar.signal} setup={radar.setup} auto={radar.auto} onAutoChange={radar.reload} tookOver={Boolean(aiAction?.radarItemId)} onUndo={undoRadarTakeover} onCantAttend={cantAttendRadar} />
      </div> : null}
        </Fold>
        </>
      )}

      </div>
      {/* Beyond the 3 changes — Loop Narrative (the 8.5 unlock) */}
      <LoopNarrative
        reflectionCount={(() => {
          try {
            return parseInt(storage.get(`bm_reflection_count_${localDayKey()}`) ?? "0", 10);
          } catch {
            return 0;
          }
        })()}
        tasksCompleted={project?.tasksCompleted ?? 0}
      />

      {/* ── Push permission prompt ─────────────────────────────────────────── */}
      <AnimatePresence>
        {showPushPrompt && (
          <motion.div
            key="push-prompt"
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 16 }}
            transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
            style={{
              position: "fixed",
              bottom: isMobile ? 80 : 32,
              left: "50%",
              transform: "translateX(-50%)",
              width: isMobile ? "calc(100% - 32px)" : 380,
              zIndex: 999,
              borderRadius: 16,
              border: "1px solid var(--bm-border)",
              background: "var(--bm-bg2)",
              backdropFilter: "blur(20px)",
              WebkitBackdropFilter: "blur(20px)",
              boxShadow: "0 16px 48px rgba(0,0,0,0.6)",
              padding: "18px 20px",
              display: "flex",
              flexDirection: "column",
              gap: 12,
            }}
          >
            <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
              <span style={{ fontSize: 20, flexShrink: 0 }}>🔔</span>
              <div>
                <div style={{ fontSize: 13, fontWeight: 700, color: "var(--bm-text)", marginBottom: 4 }}>
                  Get your evening nudge
                </div>
                <p style={{ fontSize: 12, color: "var(--bm-text3)", margin: 0, lineHeight: 1.55 }}>
                  BuildMind checks in at 8pm to see if you followed through. One tap to enable — you can turn it off anytime.
                </p>
              </div>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <button
                onClick={() => void requestPushPermission()}
                style={{
                  flex: 1,
                  padding: "10px 0",
                  borderRadius: 10,
                  border: "none",
                  background: "var(--bm-accent)",
                  color: "#000",
                  fontWeight: 700,
                  fontSize: 13,
                  cursor: "pointer",
                  fontFamily: "inherit",
                }}
              >
                Enable evening check-in
              </button>
              <button
                onClick={() => setShowPushPrompt(false)}
                style={{
                  padding: "10px 14px",
                  borderRadius: 10,
                  border: "1px solid var(--bm-border2)",
                  background: "var(--bm-bg3)",
                  color: "var(--bm-text4)",
                  fontWeight: 600,
                  fontSize: 12,
                  cursor: "pointer",
                  fontFamily: "inherit",
                }}
              >
                Not now
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Honest state when the briefing for this project could not be shown: the task above is unaffected. */}
      {(briefingStatus === "stale" || briefingStatus === "failed") && (
        <div role="status" style={{ margin: "0 auto 12px", maxWidth: 720, padding: "10px 14px", border: "1px solid var(--bm-border2)", borderRadius: 10, fontSize: 13, color: "var(--bm-text2)", display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <span>{briefingStatus === "stale" ? "Your morning briefing was written for an earlier task, so it is hidden." : "Your morning briefing for this project could not be loaded."}</span>
          <button type="button" onClick={() => setBriefingTry((t) => ({ n: t.n + 1, refresh: briefingStatus === "stale", projectId: briefingProjectId }))} style={{ border: "1px solid var(--bm-border2)", background: "transparent", color: "var(--bm-text)", borderRadius: 99, padding: "4px 12px", fontSize: 12, cursor: "pointer" }}>
            {briefingStatus === "stale" ? "Write it for this task" : "Try again"}
          </button>
        </div>
      )}
      {briefingStatus === "loading" && <div role="status" style={{ margin: "0 auto 12px", maxWidth: 720, fontSize: 12, color: "var(--bm-text3)" }}>Updating your morning briefing for this project…</div>}

      {/* ── Morning Briefing modal — first open of the day, server-gated ─── */}
      {showBriefingModal && (morningBriefing || briefingAvailable) && (
        <MorningBriefingModal
          briefing={morningBriefing}
          isPaywalled={!planLoading && plan === "free"}
          now={presentationData?.action ? { text: presentationData.action, time: presentationData.time, href: workHref } : undefined}
          projectId={project?.id}
          onDismiss={() => {
            setShowBriefingModal(false);
            const today = new Date().toISOString().slice(0, 10);
            fetch("/api/founder-memory", {
              method: "PATCH",
              credentials: "include",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ briefing_dismissed_date: today }),
            })
              .then(async (res) => {
                if (!res.ok) {
                  const body = await res.json().catch(() => null);
                  console.error("Failed to persist briefing dismissal:", res.status, body?.error);
                }
              })
              .catch((err) => console.error("Failed to persist briefing dismissal:", err));
          }}
        />
      )}
      {project?.id && !recoveryActive && (
        <div style={{ maxWidth: 820, margin: "0 auto", padding: "0 24px 24px" }}>
          <SignalCaptureForm
            projectId={project.id}
            onLogged={() => {
              fetch(`/api/risk-signals?projectId=${encodeURIComponent(project.id)}`, { cache: "no-store" })
                .then(r => r.ok ? r.json() : null)
                .then((d: { ok?: boolean; assessment?: ChurnRiskAssessment } | null) => {
                  if (d?.ok && d.assessment) setRiskAssessment(d.assessment);
                })
                .catch(() => {});
              setSignalHistoryRefreshKey((k) => k + 1);
            }}
          />
          <SignalHistoryList
            projectId={project.id}
            refreshKey={signalHistoryRefreshKey}
            onAssessmentChange={setRiskAssessment}
          />
        </div>
      )}
    </div>
  );
}

export default function TodayPage() {
  return (
    <Suspense fallback={<BuildMindLoader />}>
      <TodayProjectScope />
    </Suspense>
  );
    }
