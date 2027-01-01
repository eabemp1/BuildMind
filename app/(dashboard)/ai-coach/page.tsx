"use client";

import { useScopedCoachThread } from "@/components/layout/side-pane-context";
import { FactsCard } from "@/components/coach/FactsCard";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import { selectActiveProject, useActiveProjectId, useProjectSummariesQuery, useDashboardOverviewQuery } from "@/lib/queries";
import { fetchAndSyncStoredPlanFromBillingStatus, getLimits } from "@/lib/plan";
import { usePlan } from "@/lib/usePlan";
import { useLimitModal } from "@/components/LimitModal";
import { updateAchievementStats, checkAndUnlockAchievements, getAchievementStats } from "@/lib/achievements";
import { trackEvent } from "@/lib/analytics";
import { createClient } from "@/lib/supabase/client";
import { storage } from "@/lib/storage";
import { fetchBehaviorState } from "@/lib/userBehaviorState";
import AIUsageBadge from "@/components/AIUsageBadge";
import { ConfidenceBadge } from "@/components/ConfidenceBadge";
import { Send, Brain, Sparkles, Zap, ChevronRight, ArrowUpRight, PanelRight, X, Globe } from "lucide-react";
import { withAIErrorBoundary } from "@/components/AIErrorBoundary";
import { sanitizeOutput } from "@/lib/sanitizeOutput";
import { CoachActionResultCard } from "@/components/coach/CoachActionResultCard";
import { matchCoachAction } from "@/lib/coachActions/matcher";
import { COACH_ACTION_CHIPS, type CoachActionChip } from "@/lib/coachActions/chips";
import { matchNavigation, parseReplyLinks } from "@/lib/coachNavigation";
import type { CoachActionResult } from "@/lib/coachActions/types";
import { ProposalCard } from "@/components/coach/ProposalCard";
import type { ProposalCard as ProposalCardData } from "@/lib/coachWrites/server";
import { getCoachViewportHeight } from "@/components/coach/coachViewport";

type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  reasoning?: string[];
  phase?: "thinking" | "writing" | "done";
  error?: boolean;
  /** Reflexion confidence_score (0–1). Badge renders when < 0.75 */
  confidence_score?: number | null;
  /** Optional structured action the coach converged on — only present when
   *  the model named one concrete, time-boxed next step (see coach route's
   *  recommended_action contract). Absent on most replies by design. */
  recommendedAction?: { what_to_do: string; why_now: string; expected_evidence?: string };
  /** Present when the reply was a Coach Action (lib/coachActions) rather
   *  than model-written coaching — rendered as a data card, not prose. */
  actionResult?: CoachActionResult;
  /** A change the coach proposes (add task, mark done/blocked, log outreach). Applied only after the founder confirms. */
  proposal?: ProposalCardData;
  /** Web pages the coach actually retrieved for this reply (numbered to match [n] in the text). */
  sources?: Array<{ n: number; title: string; url: string; host: string; read: boolean }>;
};

const QUICK_PROMPTS = [
  "Am I avoiding the hardest work right now?",
  "What is the single highest-leverage move this week?",
  "Is my recent progress real or just busyness?",
  "If you were the founder, what would you do today?",
  "What behavioral patterns should I be worried about?",
];

// FIX: renamed from *_PER_WEEK — the server (app/api/ai/coach/route.ts,
// FREE_COACH_MESSAGES_PER_DAY) enforces this as a DAILY cap. The client
// counter was previously week-scoped, blocking free users ~7x more
// aggressively than the real server policy. Now both are day-scoped.
const FREE_COACH_MESSAGES_PER_DAY = 3;

function getCoachMessagesToday() {
  return storage.getCoachMessagesToday();
}

function recordCoachMessage() {
  storage.recordCoachMessage();
}

function ThinkingDots() {
  return (
    <span style={{ display: "inline-flex", gap: 4, alignItems: "center" }}>
      {[0, 1, 2].map(i => (
        <motion.span key={i}
          style={{ width: 5, height: 5, borderRadius: "50%", background: "var(--bm-accent)", display: "inline-block" }}
          animate={{ opacity: [0.3, 1, 0.3], scale: [0.8, 1.1, 0.8] }}
          transition={{ duration: 1, delay: i * 0.18, repeat: Infinity }} />
      ))}
    </span>
  );
}

function hasHistoryGlobal(o?: { completedTasks?: number; daysSinceLastReflection?: number | null } | null) {
  return (o?.completedTasks ?? 0) > 0 || o?.daysSinceLastReflection != null;
}

function MessageBubble({ msg, projectId, onDraft, onOpen, onRunChip }: { msg: ChatMessage; projectId: string; onDraft: (what: string) => void; onOpen: (href: string) => void; onRunChip: (chip: CoachActionChip) => void }) {
  const isUser = msg.role === "user";
  // Buttons the Coach attached ([[open:...]] / [[run:...]]) are validated against closed allow-lists.
  const parsed = !isUser && msg.phase === "done" ? parseReplyLinks(msg.content) : { text: msg.content, links: [] as ReturnType<typeof parseReplyLinks>["links"] };
  const [expanded, setExpanded] = useState(false);
  const time = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

  if (isUser) {
    return (
      <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.18 }} className="flex justify-end">
        <div className="max-w-[85%] rounded-[20px] rounded-br-md border border-[var(--bm-border2)] bg-[var(--bm-bg3)] px-3.5 py-2.5 sm:px-4 sm:py-3 text-[14.5px] leading-[1.6] text-[var(--bm-text)] sm:max-w-[75%] sm:text-[15px]">
          <span style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{sanitizeOutput(msg.content)}</span>
        </div>
      </motion.div>
    );
  }

  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.18 }} className="flex items-start gap-2.5 sm:gap-3.5">
      <div className="mt-0.5 flex h-7 w-7 shrink-0 sm:h-8 sm:w-8 items-center justify-center rounded-full border border-[var(--bm-intel-bd)] bg-[var(--bm-intel-dim)]">
        <Sparkles size={14} color="var(--bm-intel2)" />
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        {msg.reasoning && msg.reasoning.length > 0 && (
          <div>
            <button onClick={() => setExpanded(v => !v)} aria-expanded={expanded}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[var(--bm-border)] bg-transparent px-3 py-1 text-[12px] text-[var(--bm-text3)] hover:text-[var(--bm-text2)]">
              <Brain size={12} />
              {msg.phase === "thinking" ? "Thinking" : "How I got here"}
              <ChevronRight size={12} style={{ transform: expanded ? "rotate(90deg)" : "none", transition: "transform 0.15s" }} />
            </button>
            <AnimatePresence>
              {expanded && (
                <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} style={{ overflow: "hidden" }}>
                  <div className="mt-2 border-l-2 border-[var(--bm-border2)] pl-3.5">
                    {msg.reasoning.map((step, i) => (
                      <div key={i} className="mb-1.5 text-[13px] leading-relaxed text-[var(--bm-text3)]">{sanitizeOutput(step)}</div>
                    ))}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}

        {msg.phase === "thinking" ? (
          <div role="status" className="flex items-center gap-2 py-1 text-[var(--text-sm)] text-[var(--bm-text2)]"><ThinkingDots /> Preparing a reply…</div>
        ) : (
          <div className="text-[14.5px] leading-[1.7] sm:text-[15.5px] sm:leading-[1.75]" style={{ color: msg.error ? "var(--bm-red)" : "var(--bm-text)", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
            {sanitizeOutput(parsed.text)}
          </div>
        )}

        {msg.phase === "done" && msg.actionResult && <CoachActionResultCard result={msg.actionResult} />}
        {msg.phase === "done" && msg.proposal && <ProposalCard card={msg.proposal} projectId={projectId} />}

        {msg.phase === "done" && msg.sources && msg.sources.length > 0 && (
          <div>
            <div className="mb-1.5 flex items-center gap-1.5 text-[12px] text-[var(--bm-text3)]"><Globe size={12} />Searched the web · {msg.sources.length} source{msg.sources.length === 1 ? "" : "s"}</div>
            <div className="flex flex-wrap gap-2">
              {msg.sources.map(src => (
                <a key={src.n} href={src.url} target="_blank" rel="noopener noreferrer" title={src.title}
                  className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-[var(--bm-border)] bg-[var(--bm-bg2)] px-2.5 py-1 text-[12px] text-[var(--bm-text2)] no-underline hover:border-[var(--bm-border2)]">
                  <span className="font-mono text-[10px] text-[var(--bm-accent)]">{src.n}</span>
                  <span className="truncate">{src.host || src.title}</span>
                </a>
              ))}
            </div>
          </div>
        )}

        {parsed.links.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {parsed.links.map((l, i) => (
              <button key={i} type="button"
                onClick={() => (l.kind === "open" ? onOpen(l.href) : onRunChip(l.chip))}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold sm:px-4 sm:py-2 sm:text-[13px]"
                style={{ background: "var(--bm-accent-dim)", color: "var(--bm-accent)", border: "1px solid var(--bm-accent-bd)", fontFamily: "inherit" }}>
                {l.label}
                <ArrowUpRight size={13} />
              </button>
            ))}
          </div>
        )}

        {msg.phase === "done" && msg.recommendedAction && (
          <div className="rounded-[18px] border border-[var(--bm-accent-bd)] bg-[var(--bm-bg2)] p-5">
            <div className="mb-3 text-[14px] font-semibold text-[var(--bm-accent)]">Recommended next step</div>
            <p className="text-[15px] leading-[1.65] text-[var(--bm-text)]">{sanitizeOutput(msg.recommendedAction.what_to_do)}</p>
            <p className="mt-3 text-[14px] leading-relaxed text-[var(--bm-text3)]">
              <span className="font-semibold text-[var(--bm-text2)]">Why now: </span>{sanitizeOutput(msg.recommendedAction.why_now)}
            </p>
            {msg.recommendedAction.expected_evidence && (
              <p className="mt-2 text-[14px] leading-relaxed text-[var(--bm-text3)]">
                <span className="font-semibold text-[var(--bm-text2)]">You will know it worked when: </span>{sanitizeOutput(msg.recommendedAction.expected_evidence)}
              </p>
            )}
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button onClick={() => onDraft(msg.recommendedAction!.what_to_do)}
                className="cursor-pointer rounded-[12px] border-0 px-5 py-3 text-[14px] font-bold"
                style={{ background: "var(--bm-accent)", color: "#15130a" }}>
                Do this with me
              </button>
              <button onClick={() => { try { void navigator.clipboard?.writeText(msg.recommendedAction!.what_to_do); } catch { /* clipboard unavailable */ } }}
                className="cursor-pointer rounded-[12px] border border-[var(--bm-border2)] bg-transparent px-4 py-3 text-[14px] font-semibold text-[var(--bm-text2)]">
                Copy
              </button>
            </div>
          </div>
        )}

        {msg.phase === "done" && (
          <div className="flex flex-wrap items-center gap-2 text-[12px] text-[var(--bm-text4)]">
            <span>{time}</span>
            {typeof msg.confidence_score === "number" && <ConfidenceBadge score={msg.confidence_score} />}
          </div>
        )}
      </div>
    </motion.div>
  );
}

function AICoachPageInner() {
  const router = useRouter();
  const { plan, isLoading: planLoading } = usePlan();
  const { showLimitModal } = useLimitModal();
  const { data: summaries = [], isLoading: summariesLoading } = useProjectSummariesQuery();
  const activeProjectId = useActiveProjectId();
  const activeProject = selectActiveProject(summaries, activeProjectId);
  const { data: overview, isLoading: overviewLoading } = useDashboardOverviewQuery(activeProject?.id);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [personality, setPersonality] = useState<"direct" | "supportive" | "challenger">("direct");
  const [userId, setUserId] = useState<string | null>(null);
  const { scopeKey, messages, setMessages, getSignal } = useScopedCoachThread(userId, activeProject?.id);
  const memory = messages.filter(message => message.role === "user").map(message => message.content);
  const [notice, setNotice] = useState("");
  const [coachMessagesToday, setCoachMessagesToday] = useState(0);
  const [showContext, setShowContext] = useState(false);
  const [showAllActions, setShowAllActions] = useState(false);
  const [activity, setActivity] = useState<{ projectId: string; events: Array<{ label: string; occurredAt: string }> } | null>(null);
  const activityEvents = activity && activity.projectId === activeProject?.id ? activity.events : [];
  const panelRef = useRef<HTMLDivElement>(null);
  const conversationRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [coachHeight, setCoachHeight] = useState<number | null>(null);

  // FIX (checklist item): this used to call computeStartupScore(activeProject)
  // directly, without xp/streak — the same score displayed on Today/Overview
  // for the identical project, at the identical moment, would be up to ~30
  // points higher (xp boost 0-20, streak boost 0-10; see lib/scoring/index.ts).
  // Rather than fix the inputs, the score widget itself is removed below —
  // a chat surface doesn't need a status widget, and deleting it is safer
  // than patching it: no more mismatch, no surface for a duplicate verdict
  // to grow back.
  const limits = getLimits(plan);
  const coachLimit = plan === "free" ? FREE_COACH_MESSAGES_PER_DAY : limits.aiMessagesPerDay;
  const remaining = plan === "free" ? Math.max(0, coachLimit - coachMessagesToday) : Infinity;

  useEffect(() => {
    void fetchAndSyncStoredPlanFromBillingStatus();
  }, []);

  useEffect(() => {
    setCoachMessagesToday(getCoachMessagesToday());
    const supabase = createClient();
    supabase.auth.getUser().then(({ data }) => setUserId(data.user?.id ?? null));
    fetchBehaviorState<{
      coach_streak_date: string;
      ai_personality: "direct" | "supportive" | "challenger";
    }>(["coach_streak_date", "ai_personality"]).then(values => {
      const today = new Date().toISOString().split("T")[0];
      if (values.coach_streak_date === today) {
        storage.set("bm_coach_streak_date", today);
      }
      if (values.ai_personality === "direct" || values.ai_personality === "supportive" || values.ai_personality === "challenger") {
        setPersonality(values.ai_personality);
      }
    }).catch(() => {});
  }, []);
  // Bound only this chat surface to its existing scroll container. The
  // composer is a normal flex sibling, never a layer over the conversation.
  useEffect(() => {
    const container = panelRef.current?.closest("main");
    if (!container) return;
    const viewport = window.visualViewport;
    const measure = () => {
      const rect = container.getBoundingClientRect();
      const style = window.getComputedStyle(container);
      const height = getCoachViewportHeight({
        containerTop: rect.top, containerBottom: rect.bottom, containerHeight: container.clientHeight,
        viewportTop: viewport?.offsetTop ?? 0, viewportHeight: viewport?.height ?? window.innerHeight,
        paddingTop: parseFloat(style.paddingTop) || 0, paddingBottom: parseFloat(style.paddingBottom) || 0,
      });
      setCoachHeight(previous => previous === height ? previous : height);
    };
    measure();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    observer?.observe(container);
    window.addEventListener("resize", measure);
    viewport?.addEventListener("resize", measure);
    viewport?.addEventListener("scroll", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
      viewport?.removeEventListener("resize", measure);
      viewport?.removeEventListener("scroll", measure);
    };
  }, [activeProject?.id, summariesLoading]);

  useEffect(() => {
    const conversation = conversationRef.current;
    if (conversation) conversation.scrollTop = messages.length ? conversation.scrollHeight : 0;
  }, [messages]);
  useEffect(() => {
    const textarea = inputRef.current;
    if (!textarea) return;
    textarea.style.height = "auto";
    textarea.style.height = Math.min(textarea.scrollHeight, 180) + "px";
  }, [input, scopeKey]);
  useEffect(() => { setInput(""); setLoading(false); setNotice(""); }, [scopeKey]);

  // Real recent activity for the active project — same activity_log-backed
  // route added for the Projects detail page's "Last activity" card, reused
  // here for Figma's "Recent outcomes" concept. No separate metric-tracking
  // (e.g. "waitlist +40%") exists anywhere, so this shows what's actually
  // logged rather than inventing business-outcome numbers.
  useEffect(() => {
    const projectId = activeProject?.id;
    setActivity(null);
    if (!projectId) return;
    const request = new AbortController();
    fetch(`/api/projects/${projectId}/activity`, { cache: "no-store", signal: request.signal })
      .then((r) => r.ok ? r.json() : null)
      .then((d: { ok?: boolean; events?: Array<{ label: string; occurredAt: string }> } | null) => {
        if (!request.signal.aborted && d?.ok && Array.isArray(d.events)) setActivity({ projectId, events: d.events });
      })
      .catch(() => {});
    return () => { request.abort(); };
  }, [activeProject?.id]);

  async function sendMessage(text?: string, opts?: { action?: { id: string; params: Record<string, unknown> } }) {
    const msg = (text ?? input).trim();
    if (!msg || loading) return;
    setNotice("");
    if (!userId) { setNotice("Please sign in again before using AI Coach."); return; }
    if (!activeProject?.id) { setNotice("Create or select a project first so I can coach against real context."); return; }
    const signal = getSignal();
    if (!signal) return;
    // Coach Actions cost no AI tokens, so they don't spend the free plan's
    // daily coaching allowance — the server skips the cap for them too
    // (app/api/ai/coach/route.ts). matchCoachAction is the same pure function
    // the server runs, so the two can't disagree about what counts as one.
    // "Take me to Progress" — the Coach just does it: no model call, no allowance spent.
    const navTarget = !opts?.action ? matchNavigation(msg) : null;
    if (navTarget) {
      setInput("");
      setMessages(prev => [...prev,
        { id: Date.now().toString(), role: "user", content: msg },
        { id: (Date.now() + 1).toString(), role: "assistant", content: `Opening ${navTarget.label}…`, phase: "done" },
      ]);
      setTimeout(() => { if (!signal.aborted) router.push(navTarget.href); }, 350);
      return;
    }
    const isAction = Boolean(opts?.action) || matchCoachAction(msg) !== null;
    if (remaining <= 0 && !planLoading && plan === "free" && !isAction) { showLimitModal("aiCoach"); return; }
    setInput("");
    const userMsg: ChatMessage = { id: Date.now().toString(), role: "user", content: msg };
    const thinkingMsg: ChatMessage = { id: (Date.now() + 1).toString(), role: "assistant", content: "", phase: "thinking" };
    setMessages(prev => [...prev, userMsg, thinkingMsg]);
    const discardPending = () => setMessages(prev => prev.filter(m => m.id !== userMsg.id && m.id !== thinkingMsg.id));
    signal.addEventListener("abort", discardPending, { once: true });
    setLoading(true);
    try {
      const res = await fetch("/api/ai/coach", {
        method: "POST", headers: { "Content-Type": "application/json" }, signal,
        body: JSON.stringify({
          userId,
          projectId: activeProject.id,
          clientHour: new Date().getHours(),
          message: msg,
          project: activeProject,
          overview,
          personality,
          messages,
          action: opts?.action,
        }),
      });
      const payload = await res.json().catch(() => ({}));
      if (signal.aborted) return;
      if (!res.ok || !payload?.success) throw new Error(payload?.error ?? "Coach unavailable");

      // A Coach Action reply: render the data card and stop. Deliberately
      // skips the coaching-message counter, achievements, streak, and coach
      // memory below — none of those should move because someone exported a file.
      if (payload?.data?.kind === "action" && payload.data.actionResult) {
        const actionResult = payload.data.actionResult as CoachActionResult;
        setMessages(prev => prev.map(m => m.id === thinkingMsg.id
          ? { ...m, content: String(payload.data.reply ?? actionResult.summary), reasoning: undefined, phase: "done", actionResult }
          : m));
        return;
      }
      // A proposed change (add task, mark done/blocked, log outreach): show the confirm card; nothing is written yet.
      if ((payload?.data?.kind === "proposal" && payload.data.card) || payload?.data?.kind === "proposal_error") {
        const card = payload.data.kind === "proposal" ? (payload.data.card as ProposalCardData) : undefined;
        setMessages(prev => prev.map(m => m.id === thinkingMsg.id
          ? { ...m, content: card ? "Here's the change. Confirm to apply it." : String(payload.data.reply ?? ""), reasoning: undefined, phase: "done", proposal: card }
          : m));
        return;
      }
      const reply = payload?.data?.reply ?? payload?.data?.answer ?? "I'm having trouble responding right now. Please try again.";
      const confidence_score = typeof payload?.data?.confidence_score === "number" ? payload.data.confidence_score : null;
      const ra = payload?.data?.recommended_action;
      const recommendedAction = ra && typeof ra.what_to_do === "string" && typeof ra.why_now === "string"
        ? { what_to_do: ra.what_to_do, why_now: ra.why_now, expected_evidence: typeof ra.expected_evidence === "string" ? ra.expected_evidence : undefined }
        : undefined;
      setMessages(prev => prev.map(m => m.id === thinkingMsg.id ? { ...m, content: reply, reasoning: payload?.data?.reasoning, phase: "done", confidence_score, recommendedAction, sources: Array.isArray(payload?.data?.sources) ? payload.data.sources : undefined } : m));
      recordCoachMessage();
      setCoachMessagesToday(getCoachMessagesToday());
      const stats = getAchievementStats();
      updateAchievementStats({ ...stats, aiMessages: (stats.aiMessages ?? 0) + 1 });
      checkAndUnlockAchievements();
      trackEvent("ai_coach_message", { plan });
    } catch (error) {
      if (signal.aborted) return;
      const message = error instanceof Error ? error.message : "Something went wrong. Try again.";
      if (message.toLowerCase().includes("limit")) showLimitModal("aiCoach");
      setMessages(prev => prev.map(m => m.id === thinkingMsg.id ? { ...m, content: message, phase: "done", error: true } : m));
    } finally {
      signal.removeEventListener("abort", discardPending);
      if (!signal.aborted) {
        setLoading(false);
        setTimeout(() => { if (!signal.aborted) inputRef.current?.focus(); }, 100);
      }
    }
  }

  const personalityOptions = [
    { id: "direct" as const, label: "Direct" },
    { id: "supportive" as const, label: "Supportive" },
    { id: "challenger" as const, label: "Challenger" },
  ];

  // No active project = genuinely nothing real to coach against. Rather than
  // let the founder type into a chat that will just bounce their first
  // message back as an error, say so up front — matching the reference
  // design's dedicated unavailable state, and true to what's actually wrong.
  if (!summariesLoading && !activeProject) {
    return (
      <div className="mx-auto flex w-full max-w-[1120px] flex-col items-center justify-center gap-3 px-5 py-24 text-center" style={{ minHeight: "60vh" }}>
        <div className="flex h-11 w-11 items-center justify-center rounded-full" style={{ background: "rgba(224,85,85,0.12)" }}>
          <span className="block h-2.5 w-2.5 rounded-full" style={{ background: "var(--bm-red)" }} />
        </div>
        <h2 className="text-[15px] font-semibold text-[var(--bm-text)]">Intelligence temporarily unavailable</h2>
        <p className="max-w-[360px] text-[12.5px] leading-relaxed text-[var(--bm-text3)]">
          BuildMind coaching requires access to your project state and behavior data. Create or select a project to pick this back up.
        </p>
        <a href="/projects" className="mt-1 rounded-[var(--r-sm)] px-3.5 py-2 text-[12px] font-semibold" style={{ background: "var(--bm-accent)", color: "#15130a" }}>
          Go to Projects
        </a>
      </div>
    );
  }

  const lowOnMessages = plan === "free" && remaining > 0 && remaining <= 1;
  const greetingName = hasHistoryGlobal(overview);
  const contextPanel = (
    <div className="flex flex-col gap-3">
      <FactsCard projectId={activeProject?.id} />
      {activeProject && (
        <div className="rounded-[16px] border border-[var(--bm-border)] bg-[var(--bm-bg2)] p-4">
          <div className="mb-1 text-[12px] text-[var(--bm-text3)]">Coaching on</div>
          <div className="text-[16px] font-semibold text-[var(--bm-text)]">{activeProject.title}</div>
          <div className="mt-0.5 text-[13px] text-[var(--bm-text3)]">{activeProject.startup_stage ?? "Stage not set"}</div>
        </div>
      )}
      {activeProject && activityEvents.length > 0 && (
        <div className="rounded-[16px] border border-[var(--bm-border)] bg-[var(--bm-bg2)] p-4">
          <div className="mb-3 text-[13px] font-semibold text-[var(--bm-text2)]">Recent activity</div>
          <div className="flex flex-col gap-3">
            {activityEvents.slice(0, 4).map((ev, i) => (
              <div key={`${ev.occurredAt}-${i}`} className="flex items-start gap-2.5">
                <div className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--bm-intel)]" />
                <div>
                  <div className="text-[13px] leading-snug text-[var(--bm-text2)]">{ev.label}</div>
                  <div className="mt-0.5 text-[12px] text-[var(--bm-text4)]">{new Date(ev.occurredAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      <div className="rounded-[16px] border border-[var(--bm-border)] bg-[var(--bm-bg2)] p-4">
        <div className="mb-3 flex items-center gap-2 text-[13px] font-semibold text-[var(--bm-text2)]"><Brain size={14} /> In this project chat</div>
        {memory.length === 0 ? (
          <p className="text-[13px] leading-relaxed text-[var(--bm-text3)]">Questions from this project appear here as you talk to the coach.</p>
        ) : memory.slice(-5).map((m, i) => (
          <div key={i} className="mb-2 flex items-start gap-2.5">
            <div className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--bm-intel)]" />
            <span className="text-[13px] leading-snug text-[var(--bm-text3)]">{sanitizeOutput(m).slice(0, 80)}{sanitizeOutput(m).length > 80 ? "…" : ""}</span>
          </div>
        ))}
      </div>
    </div>
  );

  return (
    <div ref={panelRef} className="relative mx-auto flex h-[calc(100dvh-110px)] min-h-[280px] w-full min-w-0 max-w-[860px] flex-col sm:h-[calc(100dvh-142px)]" style={coachHeight === null ? undefined : { height: coachHeight }}>

      {/* Slim header: the conversation is the page */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 px-3 py-2.5 sm:gap-3 sm:px-2 sm:py-3">
        <div className="min-w-0 flex-1 basis-40 bm-readable-copy">
          <h1 className="m-0 text-[18px] font-bold tracking-[-0.02em] text-[var(--bm-text)] sm:text-[20px]" style={{ fontFamily: "'Syne', sans-serif" }}>AI Coach</h1>
          {activeProject && <div className="text-[var(--text-sm)] text-[var(--bm-text3)]">Project: {activeProject.title}</div>}
        </div>
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
          <div role="group" aria-label="Coach tone" className="flex min-w-0 max-w-full flex-wrap rounded-full border border-[var(--bm-border)] bg-[var(--bm-bg2)] p-0.5">
            {personalityOptions.map(opt => (
              <button key={opt.id} onClick={() => setPersonality(opt.id)} aria-pressed={personality === opt.id}
                className={`bm-readable-control cursor-pointer rounded-full border-0 px-2.5 py-1.5 text-[var(--text-sm)] sm:px-3 ${personality === opt.id ? "bg-[var(--bm-intel-dim)] font-semibold text-[var(--bm-intel)]" : "bg-transparent text-[var(--bm-text3)] hover:text-[var(--bm-text2)]"}`}>
                {opt.label}
              </button>
            ))}
          </div>
          <button onClick={() => setShowContext(true)} aria-label="Show project context and coach memory"
            className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-full border border-[var(--bm-border)] bg-[var(--bm-bg2)] text-[var(--bm-text3)] hover:text-[var(--bm-text)]">
            <PanelRight size={16} />
          </button>
        </div>
      </header>

      {/* Context drawer */}
      <AnimatePresence>
        {showContext && (
          <>
            <motion.div key="scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setShowContext(false)}
              className="fixed inset-0 z-40 bg-black/50" />
            <motion.aside key="drawer" role="dialog" aria-label="Project context" initial={{ x: 360 }} animate={{ x: 0 }} exit={{ x: 360 }} transition={{ type: "tween", duration: 0.2 }}
              className="fixed bottom-0 right-0 top-0 z-50 w-[92vw] max-w-[380px] overflow-y-auto border-l border-[var(--bm-border)] bg-[var(--bm-bg)] p-4">
              <div className="mb-4 flex items-center justify-between">
                <span className="text-[16px] font-semibold text-[var(--bm-text)]">Context</span>
                <button onClick={() => setShowContext(false)} aria-label="Close" className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-full border border-[var(--bm-border)] bg-transparent text-[var(--bm-text3)]"><X size={16} /></button>
              </div>
              {contextPanel}
            </motion.aside>
          </>
        )}
      </AnimatePresence>

      {plan === "free" && remaining <= 0 && (
        <div className="mx-4 mb-3 shrink-0 rounded-[16px] border border-[var(--bm-accent-bd)] bg-[var(--bm-accent-dim)] p-4 sm:mx-2">
          <p className="text-[15px] font-semibold text-[var(--bm-text)]">You have used all {coachLimit} coaching questions today</p>
          <p className="mt-1 text-[13.5px] leading-relaxed text-[var(--bm-text3)]">Quick actions below still work. Upgrade to Builder to keep talking to the coach right now.</p>
          <button onClick={() => showLimitModal("aiCoach")} className="mt-3 cursor-pointer rounded-[10px] border-0 px-4 py-2.5 text-[13.5px] font-bold" style={{ background: "var(--bm-accent)", color: "#15130a" }}>Upgrade plan</button>
        </div>
      )}

      {/* Conversation */}
      <div ref={conversationRef} role="region" aria-label="Coach conversation" tabIndex={0}
        className="min-h-[72px] min-w-0 flex-1 overflow-y-auto overscroll-contain px-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--bm-intel-bd)] sm:px-2" style={{ scrollbarWidth: "thin" }}>
        {messages.length === 0 ? (
          <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }} className="mx-auto flex min-h-full max-w-[680px] flex-col justify-start py-4 sm:justify-center sm:py-8">
            <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-2xl sm:mb-5 sm:h-12 sm:w-12 border border-[var(--bm-intel-bd)] bg-[var(--bm-intel-dim)]">
              <Sparkles size={22} color="var(--bm-intel2)" />
            </div>
            <h2 className="m-0 text-[24px] font-bold leading-[1.2] tracking-[-0.025em] text-[var(--bm-text)] sm:text-[36px]" style={{ fontFamily: "'Syne', sans-serif" }}>
              {overviewLoading ? "Reading your project…" : greetingName ? "Where do things stand?" : "Day one. Let’s get oriented."}
            </h2>
            <p className="mt-2.5 max-w-[560px] text-[14px] leading-[1.65] text-[var(--bm-text2)] sm:mt-3 sm:text-[16px] sm:leading-[1.7]">
              {overviewLoading
                ? "One moment while I load your tasks, reflections and settings."
                : greetingName
                ? "I know your blockers, your streak and the tasks you keep skipping. Tell me what you are stuck on, or ask what to do next. I will answer directly."
                : "You do not have a track record with me yet, so I will not pretend to know your patterns. Tell me what you are stuck on or what you are building, and I will give you a direct read."}
            </p>
            <div className="mt-5 grid gap-2 sm:mt-7 sm:grid-cols-2 sm:gap-2.5">
              {QUICK_PROMPTS.slice(0, 4).map(p => (
                <button key={p} type="button" onClick={() => sendMessage(p)}
                  className="group flex min-h-[56px] cursor-pointer items-start justify-between gap-3 rounded-[14px] border border-[var(--bm-border)] bg-[var(--bm-bg2)] p-3 text-left text-[13.5px] leading-snug sm:min-h-[72px] sm:rounded-[16px] sm:p-4 sm:text-[14.5px] text-[var(--bm-text2)] transition-colors hover:border-[var(--bm-intel-bd)] hover:text-[var(--bm-text)]">
                  <span>{p}</span>
                  <ArrowUpRight size={16} className="mt-0.5 shrink-0 text-[var(--bm-text4)] group-hover:text-[var(--bm-intel2)]" />
                </button>
              ))}
            </div>
          </motion.div>
        ) : (
          <div className="mx-auto flex max-w-[760px] flex-col gap-8 py-4 pb-6">
            {messages.map(msg => <MessageBubble key={msg.id} msg={msg} projectId={activeProject?.id ?? ""} onDraft={(what) => sendMessage(`Help me do this now: ${what}. Break it into the first two concrete moves, and draft any message or text I need.`)} onOpen={(href) => router.push(href)} onRunChip={(chip) => sendMessage(chip.label, { action: { id: chip.id, params: chip.params } })} />)}
          </div>
        )}
      </div>

      {/* Composer */}
      <div role="group" aria-label="Coach message composer" className="shrink-0 border-t border-[var(--bm-border)] bg-[var(--bm-bg)] px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2.5 sm:px-2 sm:pb-4 sm:pt-4">
        <div className="mx-auto max-w-[760px]">
          {plan === "free" && <div className="mb-2"><AIUsageBadge /></div>}
          {lowOnMessages && <div className="mb-2 text-[13px] text-[var(--bm-amber)]">Last coaching message for today.</div>}
          <div className="mb-2.5">
            <button type="button" aria-expanded={showAllActions} aria-controls="coach-quick-action-list" onClick={() => setShowAllActions(v => !v)}
              className="bm-readable-control inline-flex w-full cursor-pointer items-center justify-between gap-2 rounded-full border border-[var(--bm-border2)] bg-transparent px-3 py-1.5 text-left text-[var(--text-sm)] text-[var(--bm-text2)] sm:hidden">
              <span className="flex items-center gap-1.5"><Zap size={13} color="var(--bm-intel)" />{showAllActions ? "Hide quick actions" : `Quick actions (${COACH_ACTION_CHIPS.length})`}</span>
              <ChevronRight size={14} className={showAllActions ? "rotate-90" : ""} />
            </button>
            <div id="coach-quick-action-list" role="group" aria-label="Coach quick actions"
              className={`${showAllActions ? "mt-2 flex" : "hidden sm:flex"} max-h-[min(24dvh,10rem)] flex-wrap items-center gap-2 overflow-y-auto overscroll-contain pb-1 sm:mt-0 sm:max-h-[32vh]`}>
            {(showAllActions ? COACH_ACTION_CHIPS : COACH_ACTION_CHIPS.slice(0, 2)).map(chip => (
              <button key={chip.label} type="button" disabled={loading}
                onClick={() => sendMessage(chip.label, { action: { id: chip.id, params: chip.params } })}
                className="bm-readable-control inline-flex min-w-0 cursor-pointer items-center gap-1.5 rounded-full border border-[var(--bm-border2)] bg-[var(--bm-bg2)] px-3 py-1.5 text-left text-[var(--text-sm)] text-[var(--bm-text2)] sm:px-3.5 sm:py-2 transition-colors hover:border-[var(--bm-intel-bd)] hover:text-[var(--bm-text)] disabled:cursor-not-allowed disabled:opacity-50">
                <Zap size={13} color="var(--bm-intel)" className="shrink-0" />
                <span className="min-w-0 bm-readable-copy">{chip.label}</span>
                {plan === "free" && chip.id === "draw_execution_intelligence" && <span className="rounded-full border border-[var(--bm-border2)] px-1.5 text-[10px] text-[var(--bm-text3)]">Builder</span>}
              </button>
            ))}
            <button type="button" aria-expanded={showAllActions} aria-controls="coach-quick-action-list" onClick={() => setShowAllActions(v => !v)} className="bm-readable-control hidden rounded-full sm:inline-flex border border-[var(--bm-border2)] bg-transparent px-3 py-1.5 text-[var(--text-sm)] text-[var(--bm-text2)]">
              {showAllActions ? "Fewer actions" : `More actions (${COACH_ACTION_CHIPS.length - 2})`}
            </button>
            </div>
          </div>
          {notice && <p role="alert" className="text-[13px] text-[var(--bm-text)]">{notice}</p>}
          <div className="flex items-end gap-3 rounded-[22px] border border-[var(--bm-border2)] bg-[var(--bm-bg2)] py-2 pl-4 pr-2 sm:rounded-[24px] sm:py-3 sm:pl-5 sm:pr-3 shadow-[0_8px_30px_rgba(0,0,0,0.25)] transition-colors focus-within:border-[var(--bm-accent-bd)]">
            <textarea ref={inputRef} value={input}
              onChange={e => setInput(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); sendMessage(); } }}
              placeholder="Ask anything about your startup" aria-label="Message the coach" rows={1} disabled={loading}
              className="max-h-[min(180px,30dvh)] min-h-[28px] min-w-0 flex-1 resize-none overflow-y-auto border-0 bg-transparent py-1 text-[16px] leading-[1.6] text-[var(--bm-text)] outline-none placeholder:text-[var(--bm-text4)]" />
            <motion.button type="button" whileTap={{ scale: 0.94 }} onClick={() => sendMessage()} aria-label="Send message"
              disabled={!input.trim() || loading}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-0"
              style={{ background: !input.trim() || loading ? "var(--bm-bg4)" : "var(--bm-accent)", color: !input.trim() || loading ? "var(--bm-text3)" : "#15130a", cursor: !input.trim() || loading ? "not-allowed" : "pointer" }}>
              <Send size={17} />
            </motion.button>
          </div>
        </div>
      </div>
    </div>
  );
}

// Wrapped with AIErrorBoundary so AI pipeline crashes show a recoverable fallback
export default withAIErrorBoundary(AICoachPageInner, "AI Coach");
