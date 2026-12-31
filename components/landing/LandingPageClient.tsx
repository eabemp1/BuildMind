"use client";

import { useRef, useState, useEffect, type CSSProperties } from "react";
import Link from "next/link";
import { motion, AnimatePresence, useMotionValue, useTransform } from "framer-motion";
import {
  Target, Zap, Flame, LayoutDashboard, Globe,
  ArrowRight, Play, AlertTriangle, Shield,
  AlertCircle, X, Brain, ChevronRight, Sparkles,
  Clock, TrendingUp, Activity,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { BrandMark } from "@/components/layout/logo";
import { useTheme } from "@/components/layout/theme-provider";
import { sanitizeOutput } from "@/lib/sanitizeOutput";
import { Price } from "@/components/Price";
import { PLAN_LIMITS } from "@/lib/plan";
import { firstTouch, isQaBrowser } from "@/lib/funnel/source";

// ── "A Day With BuildMind" timeline data ──────────────────────────────────────
const DAY_TIMELINE = [
  {
    time: "7:00 AM",
    event: "Morning Briefing arrives",
    detail: "Agent A read your last reflection and built today's action overnight.",
    title: "Your morning briefing is waiting.",
    body: "While you slept, Agent A read your last reflection, your momentum trend, and what the YC Critic said last time. It built one action: the highest leverage thing you can do today. No list. No options. Just the move.",
    chips: ["Momentum 81", "Streak 14d", "3-agent loop ran"],
    color: "var(--bm-accent)",
    icon: Sparkles,
  },
  {
    time: "9:20 AM",
    event: "Outreach draft copied",
    detail: "Copied, not sent yet. Your check-in is what counts toward the streak.",
    title: "Draft copied. Send it, then check in.",
    body: "You copied the outreach script. Once you have messaged three founders and checked in, the streak holds at 14 days and momentum edges up. Copying alone logs nothing. The check-in feeds tonight's reflection loop.",
    chips: ["Streak 14d", "Draft copied", "Check-in pending"],
    color: "var(--bm-teal)",
    icon: Activity,
  },
  {
    time: "2:00 PM",
    event: "Two replies received",
    detail: "Momentum score rises from 74 → 81. Pattern detector notes traction.",
    title: "Two replies received. Traction detected.",
    body: "Pattern detector notes the second positive reply in 3 days. Momentum rises from 74 to 81. The YC Critic will be more generous tonight because you're showing signal.",
    chips: ["Score 74 to 81", "Replies 2", "Pattern detected"],
    color: "var(--bm-intel2)",
    icon: TrendingUp,
  },
  {
    time: "6:00 PM",
    event: "Evening check triggers",
    detail: "Confidence at 4 — system notes 3rd consecutive strong day. No Recovery Mode needed.",
    title: "Evening check: third strong day.",
    body: "Confidence 4/5. Three consecutive days above threshold. No Recovery Mode needed. The system notes your cadence and will extend the streak target in tomorrow's briefing.",
    chips: ["Confidence 4/5", "Day 3 of 3", "Recovery off"],
    color: "var(--bm-blue)",
    icon: Clock,
  },
  {
    time: "11:59 PM",
    event: "Reflexion Loop queued",
    detail: "Agents A, B, C scheduled to debate your outcome and prepare tomorrow's action.",
    title: "Reflexion Loop queued for tonight.",
    body: "Agents A, B, and C are scheduled. A will read today's outcome and yesterday's reflection. B will critique the next proposed action from three angles. C will refine. Tomorrow's move will be waiting at 7am.",
    chips: ["Agents 3", "Queued 00:01", "Tomorrow ready"],
    color: "#A78BFA",
    icon: Brain,
  },
];

// ── Reflexion Pipeline Animation ──────────────────────────────────────────────
function ReflexionPipelineDemo() {
  const [activeStep, setActiveStep] = useState(0);
  const [running, setRunning] = useState(false);
  const [idea, setIdea] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [liveResult, setLiveResult] = useState<{ action: string; why: string; time: string } | null>(null);
  const [apiError, setApiError] = useState(false);

  const STEPS = [
    {
      agent: "A — Generator",
      color: "var(--bm-accent)",
      action: "Reading your startup stage + yesterday's reflection…",
      output: null,
    },
    {
      agent: "B — Critic (YC Partner)",
      color: "var(--bm-amber)",
      action: "Reviewing Generator output for logical flaws…",
      output: "Rejected: \"Too vague — no specific channel or person named.\" Sending back.",
    },
    {
      agent: "A — Generator (v2)",
      color: "var(--bm-accent)",
      action: "Rebuilding task with Critic's rejection applied…",
      output: null,
    },
    {
      agent: "C — Refiner",
      color: "#A78BFA",
      action: "Calibrating emotional register for your current confidence level…",
      output: null,
    },
  ];

  const FALLBACK_OUTPUT = {
    action: `Message 3 founders who built in your space before you. Ask: "What was the first thing that convinced you it was real?" Not a pitch — pure intel.`,
    why: "You have signal from your last check-in that the idea resonates but you haven't stress-tested it against people who already tried. This closes that gap in under 2 hours.",
    time: "90 min",
  };

  async function runDemo() {
    if (idea.trim().length < 10) return;
    setSubmitted(true);
    setRunning(true);
    setActiveStep(0);
    setLiveResult(null);
    setApiError(false);

    // Run the step animation in parallel with the API call
    const animationPromise = (async () => {
      for (let i = 0; i <= STEPS.length; i++) {
        await new Promise((r) => setTimeout(r, i === 0 ? 400 : 1200));
        setActiveStep(i);
      }
    })();

    const apiPromise = fetch("/api/ai/break-public", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idea: idea.trim() }),
    })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((json) => {
        const data = json?.data;
        if (data) {
          const actionText = typeof data.brutal_advice === "string" && data.brutal_advice.trim()
            ? data.brutal_advice.trim()
            : typeof data.verdict === "string" && data.verdict.trim()
              ? data.verdict.trim()
              : FALLBACK_OUTPUT.action;
          const whyText = Array.isArray(data.kill_reasons) && data.kill_reasons.length > 0
            ? data.kill_reasons[0]
            : typeof data.verdict === "string" && data.verdict.trim()
              ? data.verdict.trim()
              : FALLBACK_OUTPUT.why;
          setLiveResult({
            action: actionText,
            why: whyText,
            time: "~90 min",
          });
        }
      })
      .catch(() => setApiError(true));

    await Promise.all([animationPromise, apiPromise]);
    setRunning(false);
  }

  const finalOutput = liveResult ?? FALLBACK_OUTPUT;
  const done = !running && activeStep === STEPS.length && submitted;

  return (
    <div
      className="html-soft-panel"
      style={{
        background: "var(--bm-bg2)",
        border: "1px solid var(--bm-border)",
        borderRadius: 18,
        overflow: "hidden",
      }}
    >
      {/* Header */}
      <div
        style={{
          padding: "14px 20px",
          borderBottom: "1px solid var(--bm-border)",
          display: "flex",
          alignItems: "center",
          gap: 8,
        }}
      >
        <Brain size={14} color="var(--bm-accent)" />
        <span style={{ fontSize: 12, fontWeight: 700, color: "var(--bm-text2)", textTransform: "uppercase", letterSpacing: "0.07em" }}>
          Live Reflexion Loop
        </span>
        {running && (
          <span style={{
            marginLeft: "auto", fontSize: 10, color: "var(--bm-accent)",
            display: "flex", alignItems: "center", gap: 5,
          }}>
            <span style={{
              display: "inline-block", width: 6, height: 6, borderRadius: "50%",
              background: "var(--bm-accent)", animation: "bm-pulse 1s ease-in-out infinite",
            }} />
            Agents running
          </span>
        )}
      </div>

      <div style={{ padding: "20px" }}>
        {/* Input */}
        {!submitted && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} style={{ marginBottom: 16 }}>
            <div style={{ fontSize: 12, color: "var(--bm-text3)", marginBottom: 8 }}>
              Your startup idea (or leave blank to use a sample):
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <input
                value={idea}
                onChange={(e) => setIdea(e.target.value)}
                placeholder="e.g. B2B SaaS for SME compliance..."
                style={{
                  flex: 1, background: "var(--bm-bg3)", border: "1px solid var(--bm-border2)",
                  borderRadius: 9, padding: "9px 13px", fontSize: 13, color: "var(--bm-text)",
                  outline: "none", fontFamily: "inherit",
                }}
                onKeyDown={(e) => e.key === "Enter" && runDemo()}
              />
              <Button size="sm" onClick={runDemo}>
                Run Loop <ArrowRight size={12} />
              </Button>
            </div>
          </motion.div>
        )}

        {/* Pipeline steps */}
        {submitted && (
          <div style={{ display: "flex", flexDirection: "column", gap: 10, marginBottom: done ? 16 : 0 }}>
            {STEPS.map((step, i) => {
              const visible = activeStep > i;
              const active = activeStep === i && running;
              return (
                <AnimatePresence key={step.agent}>
                  {(visible || active) && (
                    <motion.div
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      style={{
                        background: "var(--bm-bg3)", border: `1px solid ${active ? step.color + "44" : "var(--bm-border)"}`,
                        borderRadius: 12, padding: "12px 14px",
                        transition: "border-color 0.3s",
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: step.output && visible ? 8 : 0 }}>
                        <span style={{
                          fontSize: 10, fontWeight: 700, color: step.color,
                          padding: "2px 8px", borderRadius: 12,
                          background: step.color + "18", border: `1px solid ${step.color}33`,
                        }}>{step.agent}</span>
                        <span style={{ fontSize: 12, color: active ? "var(--bm-text2)" : "var(--bm-text3)" }}>
                          {step.action}
                        </span>
                        {active && (
                          <span style={{ marginLeft: "auto", fontSize: 10, color: "var(--bm-text4)" }}>
                            thinking…
                          </span>
                        )}
                        {visible && !active && (
                          <span style={{ marginLeft: "auto", fontSize: 10, color: "var(--bm-green)" }}>✓</span>
                        )}
                      </div>
                      {step.output && visible && (
                        <div style={{
                          fontSize: 11, color: "var(--bm-amber)", background: "rgba(232,160,32,0.06)",
                          border: "1px solid rgba(232,160,32,0.15)", borderRadius: 8, padding: "8px 10px",
                          fontStyle: "italic",
                        }}>
                          {step.output}
                        </div>
                      )}
                    </motion.div>
                  )}
                </AnimatePresence>
              );
            })}
          </div>
        )}

        {/* Final output */}
        <AnimatePresence>
          {done && (
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              style={{
                padding: 1, borderRadius: 15,
                background: "var(--bm-accent-dim)",
              }}
            >
              <div style={{ background: "var(--bm-bg2)", borderRadius: 14, padding: "18px" }}>
                <div style={{ fontSize: 10, fontWeight: 700, color: "var(--bm-accent)", textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 10 }}>
                  ✓ Reflexion output — ready for today
                </div>
                <p style={{ fontSize: 14, fontWeight: 700, color: "var(--bm-text)", lineHeight: 1.5, marginBottom: 10 }}>
                  {finalOutput.action}
                </p>
                <div style={{ background: "var(--bm-bg3)", border: "1px solid var(--bm-border)", borderRadius: 9, padding: "10px 13px", marginBottom: 12 }}>
                  <div style={{ fontSize: 10, color: "var(--bm-text3)", fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.07em", marginBottom: 4, display: "flex", alignItems: "center", gap: 4 }}>
                    <Brain size={9} color="var(--bm-accent)" /> Why this, why today
                  </div>
                  <p style={{ fontSize: 12, color: "var(--bm-text2)", margin: 0, lineHeight: 1.6 }}>{finalOutput.why}</p>
                </div>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                  <span style={{ fontSize: 11, color: "var(--bm-text3)", display: "flex", alignItems: "center", gap: 4 }}>
                    <Clock size={10} /> Est. {finalOutput.time}
                  </span>
                  <Link href="/auth/login?tab=signup">
                    <Button size="sm">
                      Build yours free <ArrowRight size={11} />
                    </Button>
                  </Link>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

function HeroTodayCard() {
  return (
    <div className="mx-auto w-full max-w-[460px] rounded-2xl p-5 sm:p-6" style={{ background: "var(--bm-bg2)", border: "1px solid var(--bm-border2)" }}>
      <div style={{ fontFamily: "'DM Mono', monospace", fontSize: 11, letterSpacing: "0.12em", color: "var(--bm-accent)" }}>TODAY&apos;S MOVE · EXAMPLE</div>
      <p style={{ fontFamily: "'Syne', sans-serif", fontWeight: 700, fontSize: 22, lineHeight: 1.3, margin: "10px 0 8px", color: "var(--bm-text)" }}>Send your working link to one person who has the problem. Ask what breaks.</p>
      <p style={{ fontSize: 13, color: "var(--bm-text3)", margin: 0 }}>10 min · Talk to a real user</p>
      <div style={{ borderTop: "1px solid var(--bm-border)", marginTop: 14, paddingTop: 12, fontSize: 14, lineHeight: 1.7, color: "var(--bm-text2)" }}>
        <div><span style={{ color: "var(--bm-accent)" }}>✓</span> 6 build tasks finished this month</div>
        <div><span style={{ color: "var(--bm-accent)" }}>✓</span> 0 conversations with a real user</div>
        <div><span style={{ color: "var(--bm-accent)" }}>→</span> The next best move is one outside opinion</div>
      </div>
    </div>
  );
}

function HeroReflexionPipeline() {
  return (
    <div className="relative">
      <style>{`
        @keyframes bm-agent-active {
          0%,100% { border-color: var(--bm-border2); box-shadow: none; }
          50% { border-color: var(--bm-accent-bd); box-shadow: 0 0 24px rgba(92,200,138,0.13); }
        }
        @keyframes bm-travel-h {
          0% { left: -8px; opacity: 0; }
          10%,90% { opacity: 1; }
          100% { left: calc(100% + 8px); opacity: 0; }
        }
        @keyframes bm-travel-v {
          0% { top: -8px; opacity: 0; }
          10%,90% { opacity: 1; }
          100% { top: calc(100% + 8px); opacity: 0; }
        }
        @keyframes bm-output-appear {
          from { opacity: 0; transform: translateY(10px) scale(.98); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
      `}</style>
      <div
        className="bm-glass-gold relative overflow-hidden"
        style={{ borderRadius: 20, padding: "18px 18px 18px" }}
      >
        <div className="absolute left-0 right-0 top-0 h-px bg-gradient-to-r from-transparent via-[rgba(92,200,138,0.45)] to-transparent" />
        <div className="mb-5 flex items-center gap-2 border-b border-[var(--bm-border)] pb-4">
          <span className="flex-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[var(--bm-text4)]">Reflexion Loop: running now</span>
          <span className="flex shrink-0 items-center gap-1.5 text-[10px] font-semibold text-[var(--bm-accent)]">
            <span className="h-1.5 w-1.5 rounded-full bg-[var(--bm-accent)] shadow-[0_0_8px_rgba(92,200,138,0.8)] animate-pulse" />
            Live
          </span>
        </div>

        <div className="mb-5 flex items-stretch gap-0 min-w-0">
          {[
            { label: "Agent A", name: "Generator", status: "Reading context...", color: "var(--bm-accent)", bg: "rgba(232,197,71,0.10)", glow: "rgba(232,197,71,0.12)", delay: "0s" },
            { label: "Agent B", name: "YC Critic", status: "Reviewing...", color: "var(--bm-amber)", bg: "rgba(232,160,32,0.10)", glow: "rgba(232,160,32,0.10)", delay: ".8s" },
            { label: "Agent C", name: "Refiner", status: "Queued", color: "#9B7FE8", bg: "rgba(155,127,232,0.10)", glow: "rgba(155,127,232,0.08)", delay: "1.6s" },
          ].map((agent, i, arr) => (
            <div key={agent.label} className="contents">
              <div
                className="bm-float-card min-w-0 flex-1 rounded-[var(--r-xl)] border p-2.5 sm:p-3.5"
                style={{
                  background: "var(--glass-bg-light)",
                  borderColor: "var(--glass-border)",
                  backdropFilter: "blur(16px)",
                  WebkitBackdropFilter: "blur(16px)",
                  ["--node-color" as string]: agent.color + "55",
                  ["--node-glow" as string]: agent.glow,
                  ["--float-delay" as string]: `${0.1 + i * 0.12}s`,
                  animation: `bm-float-in 0.7s ${0.1 + i * 0.12}s cubic-bezier(0.16, 1, 0.3, 1) both, bm-agent-active 2.5s ${agent.delay} ease-in-out infinite ${0.1 + i * 0.12 + 0.7}s, bm-card-drift ${5.5 + i * 0.7}s ease-in-out infinite ${0.8 + i * 0.3}s`,
                }}
              >
                <div className="mb-1.5 flex h-7 w-7 sm:h-8 sm:w-8 items-center justify-center rounded-lg text-sm" style={{ background: agent.bg }}>
                  {i === 0 ? "A" : i === 1 ? "B" : "C"}
                </div>
                <div className="mb-0.5 text-[9px] sm:text-[10px] font-bold uppercase tracking-wider text-[var(--bm-text3)]">{agent.label}</div>
                <div className="text-[11px] sm:text-xs font-semibold leading-snug text-[var(--bm-text2)]">{agent.name}</div>
                <div className="mt-1 text-[9px] sm:text-[10px]" style={{ color: i === 2 ? "var(--bm-text4)" : agent.color }}>{agent.status}</div>
              </div>
              {i < arr.length - 1 && (
                <div className="relative mt-14 h-px w-4 sm:w-7 shrink-0 overflow-hidden bg-[var(--bm-border2)]">
                  <span
                    className="absolute top-1/2 h-1.5 w-1.5 -translate-y-1/2 rounded-full"
                    style={{ background: agent.color, boxShadow: `0 0 8px ${agent.color}`, animation: `bm-travel-h 2.2s ${agent.delay} linear infinite` }}
                  />
                </div>
              )}
            </div>
          ))}
        </div>

        <div className="relative mx-auto mb-0 flex h-6 w-px justify-center bg-gradient-to-b from-[var(--bm-accent-bd)] to-[var(--bm-border2)]">
          <span className="absolute left-1/2 h-1.5 w-1.5 -translate-x-1/2 rounded-full bg-[var(--bm-accent)] shadow-[0_0_8px_rgba(92,200,138,0.7)]" style={{ animation: "bm-travel-v 1.6s 1s linear both" }} />
        </div>

        <div
          className="bm-float-card relative overflow-hidden rounded-[var(--r-xl)] border p-4"
          style={{
            background: "var(--bm-bg3)",
            borderColor: "var(--bm-accent-bd)",
            ["--float-delay" as string]: "0.55s",
            animation: "bm-float-in 0.7s 0.55s cubic-bezier(0.16, 1, 0.3, 1) both, bm-output-appear .5s 1.2s ease both, bm-card-drift 7s ease-in-out infinite 1.7s",
          }}
        >
          <div className="mb-2.5 flex items-center justify-between">
            <span className="rounded-md border border-[var(--bm-accent-bd)] bg-[var(--bm-accent-dim)] px-2 py-1 text-[9px] font-bold uppercase tracking-widest text-[var(--bm-accent)]">Tomorrow's action</span>
            <span className="text-[10px] text-[var(--bm-text4)]">Example data, not your result</span>
          </div>
          <p className="mb-3 text-sm font-semibold leading-6 text-[var(--bm-text)]">Send a Loom to 5 founders. Ask one question.</p>
          <div className="flex flex-wrap gap-2">
            {["Score up to 81", "Streak 14d", "Confidence 4/5"].map((metric) => (
              <span key={metric} className="rounded-lg border border-[var(--bm-border2)] bg-[var(--bm-bg4)] px-2.5 py-1 text-[10px] text-[var(--bm-text2)]">{metric}</span>
            ))}
          </div>
        </div>
      </div>
      <div className="mt-3 text-center text-[11px] tracking-wide text-[var(--bm-text4)]">Runs overnight · Briefing waits at 7am · You just execute</div>
    </div>
  );
}

// ── "A Day With BuildMind" section ────────────────────────────────────────────
function DayTimeline() {
  const [active, setActive] = useState(2);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setActive((current) => (current + 1) % DAY_TIMELINE.length);
    }, 3800);
    return () => window.clearInterval(timer);
  }, []);

  const selected = DAY_TIMELINE[active];

  return (
    <div className="grid gap-10 lg:grid-cols-[1fr_0.9fr] lg:gap-20">
      <div>
        <div className="mb-4 flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--bm-text4)]">
          <span className="h-px w-5 bg-[var(--bm-accent)]" />
          An example day with BuildMind
        </div>
        <h2 className="mb-5 text-4xl font-bold leading-tight tracking-tight sm:text-5xl">
          The system runs.
          <br />
          You execute.
        </h2>
        <p className="max-w-xl text-base leading-7 text-[var(--bm-text2)]">
          BuildMind isn't a task manager you maintain. It's an operating rhythm that maintains itself. Three agents run every night. One action arrives every morning. Your job is to do it.
        </p>

        <div className="relative mt-10">
          <div className="absolute bottom-0 left-[14px] top-0 w-px bg-gradient-to-b from-[var(--bm-accent)] via-[var(--bm-accent-bd)] to-transparent" />
          <div className="flex flex-col">
            {DAY_TIMELINE.map((item, i) => {
              const isActive = active === i;
              return (
                <button
                  key={item.time}
                  type="button"
                  onClick={() => setActive(i)}
                  className="relative flex gap-5 py-4 text-left transition-opacity hover:opacity-85"
                >
                  <span className="flex w-7 shrink-0 justify-center pt-1">
                    <span
                      className="h-2 w-2 rounded-full transition-all"
                      style={{
                        background: isActive ? "var(--bm-accent)" : "var(--bm-bg4)",
                        border: `1px solid ${isActive ? "var(--bm-accent)" : "var(--bm-border3)"}`,
                        boxShadow: "none",
                      }}
                    />
                  </span>
                  <span>
                    <span
                      className="mb-1 block text-[10px] font-bold tracking-wide"
                      style={{ color: isActive ? "var(--bm-accent)" : "var(--bm-text4)" }}
                    >
                      {item.time}
                    </span>
                    <span className="block text-sm font-semibold" style={{ color: isActive ? "var(--bm-text)" : "var(--bm-text2)" }}>
                      {item.event}
                    </span>
                    <span className="mt-1 block text-xs leading-5 text-[var(--bm-text4)]">{item.detail}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <AnimatePresence mode="wait">
        <motion.div
          key={selected.time}
          initial={{ opacity: 0, y: 16, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -10, scale: 0.98 }}
          transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
          className="bm-glass relative h-fit overflow-hidden lg:sticky lg:top-28"
          style={{
            borderRadius: 22,
            padding: 28,
            boxShadow: "0 32px 100px rgba(0,0,0,0.55), 0 2px 0 rgba(255,255,255,0.08) inset, 0 0 0 1px rgba(232,197,71,0.06), inset 0 0 60px rgba(232,197,71,0.025)",
          }}
        >
          {/* Gold top accent line */}
          <div style={{ position: "absolute", top: 0, left: 0, right: 0, height: 2, background: `linear-gradient(90deg, transparent 0%, ${selected.color} 40%, ${selected.color} 60%, transparent 100%)`, opacity: 0.7 }} />
          <div style={{ marginBottom: 8, fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.12em", color: selected.color }}>{selected.time}</div>
          <h3 style={{ marginBottom: 12, fontSize: 20, fontWeight: 700, lineHeight: 1.3, color: "var(--bm-text)" }}>{selected.title}</h3>
          <p style={{ marginBottom: 20, fontSize: 13, lineHeight: 1.75, color: "var(--bm-text3)" }}>{selected.body}</p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {selected.chips.map((chip) => (
              <span key={chip} className="bm-chip">
                {chip}
              </span>
            ))}
          </div>
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

// ── Hero dashboard mockup — upgraded to show "before vs after" ───────────────
function HeroMockup() {
  const [view, setView] = useState<"before" | "after">("before");

  useEffect(() => {
    const timer = setTimeout(() => setView("after"), 1800);
    return () => clearTimeout(timer);
  }, []);

  return (
    <div
      className="relative overflow-hidden rounded-[var(--r-xl)] border border-[var(--bm-border2)] shadow-[0_18px_48px_rgba(0,0,0,0.45)] sm:rounded-[var(--r-xl)] sm:shadow-[0_32px_80px_rgba(0,0,0,0.6)]"
      style={{ background: "var(--bm-bg2)" }}
    >
      {/* Topbar */}
      <div
        className="flex items-center gap-2 border-b border-[var(--bm-border)] px-3 py-3 sm:px-4"
        style={{ background: "var(--bm-bg)" }}
      >
        <div className="hidden gap-1.5 min-[380px]:flex">
          <span className="h-3 w-3 rounded-full bg-[#FF5F57] opacity-80" />
          <span className="h-3 w-3 rounded-full bg-[#FFBD2E] opacity-80" />
          <span className="h-3 w-3 rounded-full bg-[#28C840] opacity-80" />
        </div>
        {/* View toggle */}
        <div
          className="flex h-6 overflow-hidden rounded-md mx-auto sm:mx-4"
          style={{ border: "1px solid var(--bm-border)", background: "var(--bm-bg3)" }}
        >
          {(["before", "after"] as const).map((v) => (
            <button
              key={v}
              onClick={() => setView(v)}
              style={{
                padding: "0 10px",
                fontSize: 9,
                fontWeight: 700,
                fontFamily: "inherit",
                textTransform: "uppercase",
                letterSpacing: "0.06em",
                border: "none",
                cursor: "pointer",
                transition: "all 0.2s",
                background: view === v ? "var(--bm-accent)" : "transparent",
                color: view === v ? "var(--bm-text-inv)" : "var(--bm-text3)",
              }}
            >
              {v === "before" ? "Without" : "With BuildMind"}
            </button>
          ))}
        </div>
      </div>

      <AnimatePresence mode="wait">
        {view === "before" ? (
          <motion.div key="before" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            transition={{ duration: 0.25 }} className="flex flex-col gap-3 p-4 sm:p-5">
            <p className="text-[10px] uppercase tracking-widest text-[var(--bm-text3)]">Your task list</p>
            {[
              "Write landing page",
              "Fix pricing",
              "Talk to users",
              "Update roadmap",
              "Research competitors",
            ].map((task, i) => (
              <div key={task} style={{
                display: "flex", alignItems: "center", gap: 10,
                padding: "10px 12px", borderRadius: 10,
                background: "var(--bm-bg3)", border: "1px solid var(--bm-border)",
                opacity: 1 - i * 0.12,
              }}>
                <div style={{ width: 14, height: 14, borderRadius: 4, border: "1.5px solid var(--bm-border3)", flexShrink: 0 }} />
                <span style={{ fontSize: 12, color: "var(--bm-text3)" }}>{task}</span>
              </div>
            ))}
            <p style={{ fontSize: 11, color: "var(--bm-text4)", textAlign: "center", marginTop: 4 }}>
              5 tasks. No priority. Which one actually matters today?
            </p>
          </motion.div>
        ) : (
          <motion.div key="after" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            transition={{ duration: 0.3 }} className="flex flex-col gap-4 p-4 sm:p-5">
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 2 }}>
              <span style={{ fontSize: 10, padding: "2px 8px", borderRadius: 12, background: "var(--bm-accent-dim)", color: "var(--bm-accent)", border: "1px solid var(--bm-accent-bd)", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.06em" }}>
                Prototype Stage
              </span>
              <span style={{ fontSize: 10, padding: "2px 8px", borderRadius: 12, border: "1px dashed var(--bm-border3)", color: "var(--bm-text3)", fontWeight: 700 }}>
                Example data
              </span>
              <span style={{ fontSize: 10, padding: "2px 8px", borderRadius: 12, background: "rgba(167,139,250,0.10)", color: "#a78bfa", border: "1px solid rgba(167,139,250,0.25)", fontWeight: 700, display: "flex", alignItems: "center", gap: 3 }}>
                <Brain size={8} /> 3-agent loop
              </span>
              <span style={{ fontSize: 10, padding: "2px 8px", borderRadius: 12, background: "rgba(74,184,176,0.08)", color: "var(--bm-teal)", border: "1px solid rgba(74,184,176,0.2)", fontWeight: 600 }}>
                ✓ YC Partner
              </span>
            </div>
            {/* Single action */}
            <div style={{ padding: 0, borderRadius: "var(--r-xl)", border: "1px solid var(--bm-accent-bd)" }}>
              <div style={{ background: "var(--bm-bg2)", borderRadius: 14, padding: "14px 16px" }}>
                <p style={{ fontSize: 14, fontWeight: 700, color: "var(--bm-text)", lineHeight: 1.45, margin: "0 0 8px" }}>
                  Record a 3-min Loom. Send to 5 founders. Today.
                </p>
                <p style={{ fontSize: 10, color: "var(--bm-accent)", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.07em", margin: "0 0 8px" }}>
                  Step 1: Edit script below → Step 2: Copy → Step 3: Send to 3+ people
                </p>
                <div style={{ background: "var(--bm-bg3)", borderRadius: 9, padding: "10px 12px", fontSize: 11, color: "var(--bm-text3)", fontStyle: "italic" }}>
                  "Hey — I built a rough prototype for [problem]. Watch 3 mins and tell me what breaks?"
                </div>
              </div>
            </div>
            {/* Metrics */}
            <div className="grid grid-cols-3 gap-2">
              {[{ label: "Score", val: "81" }, { label: "Streak", val: "14d" }, { label: "Confidence", val: "4/5" }].map((m) => (
                <div key={m.label} style={{ padding: "8px 10px", borderRadius: 9, background: "var(--bm-bg3)", border: "1px solid var(--bm-border)" }}>
                  <span style={{ fontSize: 9, color: "var(--bm-text3)", display: "block", textTransform: "uppercase", letterSpacing: "0.05em", marginBottom: 2 }}>Example {m.label.toLowerCase()}</span>
                  <span style={{ fontSize: 16, fontWeight: 800, color: "var(--bm-text)" }}>{m.val}</span>
                </div>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// ── Feature cards ─────────────────────────────────────────────────────────────
const FEATURES = [
  {
    icon: Target,
    title: "One move a day, with the reasoning",
    desc: "Not a task list. One specific action chosen from your stage, your history and what you have been avoiding, plus a plain explanation of why it was chosen.",
    badge: "Daily",
    badgeColor: "var(--bm-accent)",
  },
  {
    icon: Flame,
    title: "Break My Startup, built on evidence",
    desc: "Up to five specialist agents attack your idea, then every claim is labelled evidence, inference or hypothesis. Contradictions are flagged and the score comes as a range with the tests that would prove it wrong.",
    badge: "Stress-test",
    badgeColor: "var(--bm-red)",
  },
  {
    icon: Brain,
    title: "A memory that calls out patterns",
    desc: "Every outcome and reflection builds a record of how you execute: where you move fast, where you stall, what you keep postponing. It tells you, before the pattern costs you a month.",
    badge: "Memory",
    badgeColor: "var(--bm-intel2)",
  },
  {
    icon: Shield,
    title: "Stages that need proof, not ticks",
    desc: "You move from Idea to Validation to MVP by attaching real evidence: interviews, commitments, usage. A completed checklist alone does not level you up.",
    badge: "Evidence gates",
    badgeColor: "var(--bm-teal)",
  },
  {
    icon: TrendingUp,
    title: "Momentum you can trust",
    desc: "A score that rises when you act and decays when you do not. Streaks count only real work, and a lapsed streak says so instead of flattering you.",
    badge: "Honest by design",
    badgeColor: "var(--bm-amber)",
  },
  {
    icon: Sparkles,
    title: "A coach that already knows your business",
    desc: "Ask anything and get answers grounded in your project, your numbers and your history, not generic startup advice. When confidence drops it shifts to smaller, steadier steps.",
    badge: "AI Coach",
    badgeColor: "#A78BFA",
  },
];

// ── Demo Modal ────────────────────────────────────────────────────────────────
function DemoModal({ onClose }: { onClose: () => void }) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [playing, setPlaying] = useState(false);

  async function handlePlay() {
    try {
      await videoRef.current?.play();
      setPlaying(true);
    } catch {
      setPlaying(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center px-3 py-5 sm:px-6" style={{ background: "rgba(0,0,0,0.72)", backdropFilter: "blur(8px)" }}>
      <motion.div initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} className="w-full max-w-6xl max-h-[92vh] overflow-y-auto rounded-[var(--r-xl)]" style={{ background: "var(--bm-bg2)", border: "1px solid var(--bm-border)" }}>
        <div className="flex items-center justify-between px-5 py-4" style={{ borderBottom: "1px solid var(--bm-border)" }}>
          <div>
            <div className="text-xs font-bold uppercase tracking-widest text-[var(--bm-accent)]">30-second demo</div>
            <div className="text-sm text-[var(--bm-text3)]">BuildMind product walkthrough</div>
          </div>
          <button onClick={onClose} className="p-2 rounded-lg text-[var(--bm-text3)] hover:text-[var(--bm-text)] hover:bg-[var(--bm-bg3)]" aria-label="Close demo">
            <X size={18} />
          </button>
        </div>
        <div className="p-4 sm:p-6">
          <div className="relative rounded-[var(--r-xl)] overflow-hidden" style={{ background: "var(--bm-bg)", border: "1px solid var(--bm-border)" }}>
            <button
              type="button"
              onClick={handlePlay}
              className={`absolute inset-0 z-10 flex items-center justify-center transition-opacity ${playing ? "pointer-events-none opacity-0" : "opacity-100"}`}
              style={{ background: "rgba(0,0,0,0.28)" }}
              aria-label="Play demo video"
            >
              <span className="flex h-16 w-16 sm:h-20 sm:w-20 items-center justify-center rounded-[var(--r-xl)] active:scale-95" style={{ background: "var(--bm-accent)" }}>
                <Play size={30} fill="currentColor" />
              </span>
            </button>
            <video
              ref={videoRef}
              className="block w-full aspect-video min-h-[260px] sm:min-h-[420px] bg-black"
              src="/demo/buildmind_demo_30s.mp4"
              controls
              playsInline
              preload="metadata"
              poster="/demo/buildmind_demo_poster.png"
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onEnded={() => setPlaying(false)}
            />
          </div>
          <div className="mt-5 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <div className="text-[11px] font-bold text-[var(--bm-text3)] uppercase tracking-widest mb-2">Product walkthrough</div>
              <h3 className="text-2xl font-bold tracking-tight text-[var(--bm-text)] mb-2">See BuildMind in motion</h3>
              <p className="max-w-2xl text-sm leading-relaxed text-[var(--bm-text2)]">
                See how one move for today is picked, explained, and remembered. An illustrative example.
              </p>
            </div>
            <Link href="/auth/login?tab=signup" className="shrink-0">
              <Button size="sm">
                Start Building Free <ArrowRight size={12} />
              </Button>
            </Link>
          </div>
        </div>
      </motion.div>
    </div>
  );
}

// ── Risk severity ─────────────────────────────────────────────────────────────
type RiskSeverity = "Critical" | "High" | "Medium" | "Low";

function severityVariant(s: RiskSeverity) {
  if (s === "Critical") return "danger";
  if (s === "High") return "warning";
  if (s === "Medium") return "info";
  return "neutral";
}

interface RiskItem { category: string; severity: RiskSeverity; description: string; mitigation: string; }
interface BreakResult { overallRisk: RiskSeverity; risks: RiskItem[]; summary: string; }
interface BreakPublicResponse {
  success?: boolean; error?: string;
  data?: { verdict?: string; kill_reasons?: string[]; brutal_advice?: string; survival_probability?: number; differentiation_plan?: string[]; };
}
interface PublicStats { founders?: number; projects?: number; milestones?: number; weekly_tasks?: number; }

// ── Break My Startup — a short hook; the stress test itself lives on /break ──
function BreakMyStartupSection() {
  return (
    <section className="html-section px-5 py-[60px] sm:px-8 sm:py-24" style={{ borderTop: subtleSectionBorder }}>
      <div className="max-w-3xl mx-auto">
        <motion.div initial={{ opacity: 0, y: 20, scale: 0.94 }} whileInView={{ opacity: 1, y: 0, scale: 1 }} viewport={{ once: true, margin: "-60px" }} transition={{ duration: 0.55, ease: [0.16, 1, 0.3, 1] }} className="flex flex-col gap-6">
          <div>
            <Badge variant="danger" dot className="mb-4">Stress-Test Your Idea, Free</Badge>
            <h2 className="mb-3 text-3xl font-bold tracking-tight text-[var(--bm-text)] sm:text-4xl">
              Find the one thing most likely to kill your startup
            </h2>
            <p className="text-base leading-relaxed text-[var(--bm-text2)] sm:text-lg">
              Describe your idea. You get the risks that matter most and your first task, on the full Break My Startup page.
            </p>
          </div>
          <form action="/break" method="get" className="flex flex-col gap-3">
            <label htmlFor="landing-idea" className="sr-only">Describe your startup idea</label>
            <textarea
              id="landing-idea"
              name="idea"
              maxLength={600}
              placeholder="Describe your startup idea: what you're building, who it's for, how you make money..."
              className="bm-break-textarea h-44 w-full resize-none rounded-[var(--r-xl)] p-4 text-base outline-none transition-all duration-150 sm:h-36 sm:text-sm"
              style={{ background: "var(--glass-bg-light)", border: "1px solid var(--glass-border)", color: "var(--bm-text)", fontFamily: "inherit", backdropFilter: "blur(8px)" }}
            />
            <Button type="submit" size="lg" className="w-full self-start sm:w-auto">
              <AlertTriangle size={16} />
              Break My Startup <ArrowRight size={16} />
            </Button>
          </form>
        </motion.div>
      </div>
    </section>
  );
}

// ── Work — what BuildMind writes for you, so the hard part is only sending it ──
const WORK_EXAMPLES = [
  { label: "Interview kit", blurb: "Questions to ask, and a message to book people" },
  { label: "Outreach messages", blurb: "Three tailored messages and a follow-up" },
  { label: "WhatsApp message", blurb: "A natural first message, and a follow-up if they go quiet" },
  { label: "Where to find people", blurb: "Real places and live conversations" },
  { label: "Short survey", blurb: "Questions that reveal what people actually do" },
  { label: "Objection answers", blurb: "What people will push back on, and honest replies" },
];

function WorkSection() {
  return (
    <section className="px-5 py-[60px] sm:px-8 sm:py-24" style={{ borderTop: subtleSectionBorder }}>
      <div className="max-w-3xl mx-auto">
        <h2 className="mb-3 text-3xl font-bold tracking-tight text-[var(--bm-text)] sm:text-4xl">The messages are written. You send them.</h2>
        <p className="mb-8 text-base leading-relaxed text-[var(--bm-text2)] sm:text-lg">
          Work drafts what you need to talk to real people, from what you told BuildMind about your idea. You read it, change it and send it yourself. Nothing is sent for you.
        </p>
        <ul className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
          {WORK_EXAMPLES.map((w) => (
            <li key={w.label}>
              <p className="text-sm font-semibold text-[var(--bm-text)]">{w.label}</p>
              <p className="text-sm leading-relaxed text-[var(--bm-text2)]">{w.blurb}</p>
            </li>
          ))}
        </ul>
        <Link href="/auth/login?tab=signup" className="mt-8 inline-block">
          <Button size="md">Start free <ArrowRight size={14} /></Button>
        </Link>
      </div>
    </section>
  );
}

// ── Pricing section ───────────────────────────────────────────────────────────
function PricingSection() {
  return (
    <section className="html-section px-5 py-[60px] sm:px-8 sm:py-24" style={{ borderTop: subtleSectionBorder }}>
      <div className="mx-auto max-w-[740px]">
        <motion.div initial={{ opacity: 0, y: 12, scale: 0.94 }} whileInView={{ opacity: 1, y: 0, scale: 1 }} viewport={{ once: true }} className="mb-10 text-center">
          <h2 className="mb-3 text-3xl font-bold tracking-tight text-[var(--bm-text)]">
            Start free. Upgrade when it has earned it.
          </h2>
          <p className="text-[var(--bm-text3)] text-base">Free shows you the method. Builder is the full operating partner for a founder who is serious about shipping.</p>
        </motion.div>

        <div className="mt-12 grid grid-cols-1 gap-4 md:grid-cols-2">
          {/* Free */}
          <motion.div initial={{ opacity: 0, y: 12, scale: 0.94 }} whileInView={{ opacity: 1, y: 0, scale: 1 }} viewport={{ once: true }} transition={{ delay: 0.05 }}>
            <div className="bm-glass bm-glass-hover" style={{ borderRadius: 20, padding: 28, display: "flex", flexDirection: "column", gap: 20, height: "100%" }}>
              <div>
                <div style={{ fontSize: 10, fontWeight: 700, color: "var(--bm-text3)", textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 6 }}>Free</div>
                <div style={{ fontSize: 32, fontWeight: 800, color: "var(--bm-text)", letterSpacing: "-0.03em" }}>$0</div>
                <p className="text-sm text-[var(--bm-text3)] mt-2 leading-relaxed">
                  See the next move BuildMind would give you — no commitment, no signup required for the stress-test.
                </p>
              </div>
              <ul className="flex flex-col gap-3 flex-1">
                {[
                  "Morning Briefing — 3 days/week",
                  "One stress-test per session (Break My Startup)",
                  `${PLAN_LIMITS.free.actionsPerWeek} actions per week`,
                  "3 AI messages per day",
                  "Momentum Score (Level 1)",
                  "1 project",
                ].map((f) => (
                  <li key={f} className="flex items-start gap-2 text-sm text-[var(--bm-text2)]">
                    <ChevronRight size={14} className="shrink-0 mt-0.5" style={{ color: "var(--bm-text3)" }} />
                    {f}
                  </li>
                ))}
              </ul>
              <Link href="/auth/login?tab=signup">
                <Button variant="secondary" size="md" className="w-full html-btn-secondary">
                  Start Free
                </Button>
              </Link>
            </div>
          </motion.div>

          {/* Builder */}
          <motion.div initial={{ opacity: 0, y: 12, scale: 0.94 }} whileInView={{ opacity: 1, y: 0, scale: 1 }} viewport={{ once: true }} transition={{ delay: 0.1 }}>
            <div className="bm-pricing-featured" style={{ padding: 28, display: "flex", flexDirection: "column", gap: 20 }}>
              <div>
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
                  <span style={{ fontSize: 10, fontWeight: 700, color: "#09090A", textTransform: "uppercase", letterSpacing: "0.08em", background: "var(--bm-accent)", padding: "3px 10px", borderRadius: 10 }}>Builder</span>
                  <span style={{ fontSize: 10, color: "var(--bm-text3)" }}>Most popular</span>
                </div>
                <div style={{ fontSize: 32, fontWeight: 800, color: "var(--bm-text)", letterSpacing: "-0.03em" }}><Price kind="amount" /> <span style={{ fontSize: 14, fontWeight: 400, color: "var(--bm-text3)" }}>/month</span></div>
                <p className="text-sm text-[var(--bm-text2)] mt-2 leading-relaxed">
                  The full system: daily move with reasoning, evidence-based stress-tests, stage gates that ask for proof, and a coach that knows your business.
                </p>
              </div>
              <ul className="flex flex-col gap-3 flex-1">
                {[
                  "A new daily move every day, with the reasoning",
                  "Full Break My Startup: up to 5 agents (a step that fails is shown as partial), evidence labels, contradictions, falsification tests",
                  "Evidence-gated stage progression",
                  "Founder memory that spots your avoidance patterns",
                  "AI Coach grounded in your project, up to 80 messages a day",
                  "Full Momentum Score with decay warnings",
                  "Recovery mode when confidence drops",
                  "Weekly report and coach tips",
                  "Unlimited projects",
                ].map((f) => (
                  <li key={f} className="flex items-start gap-2 text-sm text-[var(--bm-text)]">
                    <ChevronRight size={14} className="shrink-0 mt-0.5" style={{ color: "var(--bm-text3)" }} />
                    {f}
                  </li>
                ))}
              </ul>
              <Link href="/auth/login?tab=signup">
                <Button size="md" className="w-full">
                  Go Builder — <Price /> <ArrowRight size={14} />
                </Button>
              </Link>
              <p style={{ fontSize: 11, color: "var(--bm-text4)", textAlign: "center" }}>
                BuildMind notices what you avoid — and calls it out.
              </p>
            </div>
          </motion.div>
        </div>
      </div>

      {/* Founders already building — real week-one users */}
      <div className="mt-14 border-t pt-12" style={{ borderColor: "var(--bm-border)" }}>
        <p className="text-[11px] font-bold uppercase tracking-widest mb-2" style={{ color: "var(--bm-text3)" }}>What early testers say</p>
        {/* FIX (checklist item): was "What founders say," presenting these
            three as independent early adopters with no distinction from
            strangers who found and chose the product. In reality they're
            close friends and family who tried it as a favor — real
            feedback, real people, but a different kind of evidence than
            independent traction, and worth being upfront about rather than
            letting the framing imply otherwise. Costs nothing to say
            plainly and reads as more credible, not less. */}
        <p className="text-[12px] mb-8" style={{ color: "var(--bm-text4)" }}>Early feedback from friends and family who tried an early build.</p>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {[
            { quote: "BuildMind helped me move from scattered ideas to a focused daily execution rhythm.", name: "Julius Abbey" },
            { quote: "The milestones made the next step obvious, so I spent less time guessing and more time shipping.", name: "Israel Akortia" },
            { quote: "It feels like having a calm operator beside me, keeping the work practical and measurable.", name: "Samuel Bempong" },
          ].map((t) => (
            <blockquote key={t.name} className="m-0 rounded-[var(--r-xl)] p-5" style={{ background: "var(--bm-bg2)", border: "1px solid var(--bm-border2)" }}>
              <p className="text-sm font-medium leading-relaxed text-[var(--bm-text)]">"{t.quote}"</p>
              <footer className="mt-5 text-xs font-semibold text-[var(--bm-text3)]">{t.name}</footer>
            </blockquote>
          ))}
        </div>
      </div>
    </section>
  );
}

// ── Stats floor — used only if the server/API cannot return live counts ───────
const STATS_FLOOR = { founders: 1, projects: 1, milestones: 0, weekly_tasks: 0 };

function normalizePublicStats(stats?: PublicStats) {
  return {
    founders:     Math.max(stats?.founders     ?? 0, STATS_FLOOR.founders),
    projects:     Math.max(stats?.projects     ?? 0, STATS_FLOOR.projects),
    milestones:   Math.max(stats?.milestones   ?? 0, STATS_FLOOR.milestones),
    weekly_tasks: stats?.weekly_tasks ?? STATS_FLOOR.weekly_tasks,
  };
}

// ── Main landing page ─────────────────────────────────────────────────────────
// ── World Canvas — ambient atmosphere layer ───────────────────────────────────
function WorldCanvas() {
  const starsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = starsRef.current;
    if (!el) return;
    // Generate 90 stars as small divs
    for (let i = 0; i < 90; i++) {
      const s = document.createElement("div");
      const sz  = Math.random() * 1.4 + 0.3;
      const dur = (Math.random() * 5 + 3).toFixed(1);
      const del = (Math.random() * 5).toFixed(1);
      const op  = (Math.random() * 0.4 + 0.1).toFixed(2);
      Object.assign(s.style, {
        position: "absolute",
        width: `${sz}px`, height: `${sz}px`,
        borderRadius: "50%",
        background: "#fff",
        top: `${Math.random() * 100}%`,
        left: `${Math.random() * 100}%`,
        opacity: op,
        animation: `bm-star-twinkle ${dur}s ${del}s ease-in-out infinite`,
        pointerEvents: "none",
      });
      el.appendChild(s);
    }
  }, []);

  return (
    <>
      {/* Inject star keyframes once */}
      <style>{`
        @keyframes bm-star-twinkle {
          0%,100% { opacity: var(--op, .2); transform: scale(1); }
          50%      { opacity: calc(var(--op, .2) * 3); transform: scale(1.5); }
        }
        @keyframes bm-grid-drift {
          0%   { transform: translateY(0); }
          100% { transform: translateY(56px); }
        }
      `}</style>

      <div
        aria-hidden
        style={{
          position: "fixed", inset: 0,
          pointerEvents: "none", zIndex: 0, overflow: "hidden",
        }}
      >
        {/* Drifting grid */}
        <div style={{
          position: "absolute", inset: -60,
          backgroundImage: "linear-gradient(rgba(255,255,255,0.015) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.015) 1px, transparent 1px)",
          backgroundSize: "52px 52px",
          animation: "bm-grid-drift 28s linear infinite",
          maskImage: "radial-gradient(ellipse 80% 65% at 50% 35%, rgba(0,0,0,0.6) 0%, transparent 80%)",
          WebkitMaskImage: "radial-gradient(ellipse 80% 65% at 50% 35%, rgba(0,0,0,0.6) 0%, transparent 80%)",
        }} />

        {/* Primary volumetric glow — gold crown */}
        <div style={{ position:"absolute", width:900, height:600, top:-120, left:"50%", transform:"translateX(-50%)", background:"radial-gradient(ellipse 55% 55% at 50% 0%, rgba(232,197,71,0.11) 0%, rgba(74,184,176,0.04) 45%, transparent 70%)", pointerEvents:"none", animation:"bm-burst-breathe 10s ease-in-out infinite" }} />

        {/* Aurora — teal right */}
        <div style={{ position:"absolute", width:600, height:500, top:"30%", right:"-5%", background:"radial-gradient(ellipse, rgba(74,184,176,0.07) 0%, rgba(91,108,240,0.04) 45%, transparent 70%)", pointerEvents:"none", animation:"bm-aurora-shift 14s ease-in-out infinite 2s" }} />

        {/* Aurora — indigo left */}
        <div style={{ position:"absolute", width:500, height:400, top:"40%", left:"-8%", background:"radial-gradient(ellipse, rgba(91,108,240,0.06) 0%, rgba(155,127,232,0.03) 50%, transparent 70%)", pointerEvents:"none", animation:"bm-aurora-shift 16s ease-in-out infinite 5s" }} />

        {/* Bottom violet glow */}
        <div style={{ position:"absolute", width:500, height:350, bottom:"8%", left:"15%", background:"radial-gradient(ellipse, rgba(155,127,232,0.05) 0%, transparent 65%)", pointerEvents:"none" }} />

        {/* Stars */}
        <div ref={starsRef} style={{ position:"absolute", inset:0 }} />

        {/* Trajectory SVG — the BuildMind visual signature */}
        <svg
          style={{ position:"absolute", inset:0, width:"100%", height:"100%", opacity:0.42 }}
          viewBox="0 0 1440 900"
          preserveAspectRatio="xMidYMid slice"
          fill="none"
        >
          <defs>
            <linearGradient id="bm-tg1" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%"   stopColor="transparent"/>
              <stop offset="20%"  stopColor="rgba(92,200,138,0.18)"/>
              <stop offset="80%"  stopColor="rgba(92,200,138,0.18)"/>
              <stop offset="100%" stopColor="transparent"/>
            </linearGradient>
            <linearGradient id="bm-tg2" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%"   stopColor="transparent"/>
              <stop offset="25%"  stopColor="rgba(74,184,176,0.12)"/>
              <stop offset="75%"  stopColor="rgba(74,184,176,0.12)"/>
              <stop offset="100%" stopColor="transparent"/>
            </linearGradient>
            <linearGradient id="bm-tg3" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%"   stopColor="transparent"/>
              <stop offset="30%"  stopColor="rgba(155,127,232,0.07)"/>
              <stop offset="70%"  stopColor="rgba(155,127,232,0.07)"/>
              <stop offset="100%" stopColor="transparent"/>
            </linearGradient>
            <filter id="bm-gf">
              <feGaussianBlur stdDeviation="1.5" result="blur"/>
              <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
            </filter>
          </defs>

          {/* Trajectory curves */}
          <path id="bm-tp1"
            d="M -40 720 C 160 660 320 440 520 380 C 720 320 900 460 1080 300 C 1220 180 1340 130 1480 90"
            stroke="url(#bm-tg1)" strokeWidth="0.75" strokeDasharray="5 8"/>
          <path id="bm-tp2"
            d="M 60 820 C 240 760 420 580 620 500 C 820 420 1020 520 1200 360 C 1320 260 1400 200 1480 160"
            stroke="url(#bm-tg2)" strokeWidth="0.6" strokeDasharray="3 10" opacity="0.62"/>
          <path id="bm-tp3"
            d="M 300 880 C 500 820 680 660 880 580 C 1080 500 1240 580 1440 420"
            stroke="url(#bm-tg3)" strokeWidth="0.45" strokeDasharray="2 12" opacity="0.35"/>

          {/* Animated dots on primary trajectory */}
          <circle r="3.5" fill="#5CC88A" opacity="0.85" filter="url(#bm-gf)">
            <animateMotion dur="9s" repeatCount="indefinite" begin="0s"><mpath href="#bm-tp1"/></animateMotion>
          </circle>
          <circle r="2.5" fill="#5CC88A" opacity="0.55">
            <animateMotion dur="9s" repeatCount="indefinite" begin="3s"><mpath href="#bm-tp1"/></animateMotion>
          </circle>
          <circle r="2" fill="#4AB8B0" opacity="0.5">
            <animateMotion dur="9s" repeatCount="indefinite" begin="6s"><mpath href="#bm-tp1"/></animateMotion>
          </circle>

          {/* Dots on secondary */}
          <circle r="2.5" fill="#4AB8B0" opacity="0.4">
            <animateMotion dur="12s" repeatCount="indefinite" begin="1.5s"><mpath href="#bm-tp2"/></animateMotion>
          </circle>
          <circle r="2" fill="#4AB8B0" opacity="0.3">
            <animateMotion dur="12s" repeatCount="indefinite" begin="7s"><mpath href="#bm-tp2"/></animateMotion>
          </circle>

          {/* Dot on tertiary */}
          <circle r="1.8" fill="#9B7FE8" opacity="0.35">
            <animateMotion dur="15s" repeatCount="indefinite" begin="3s"><mpath href="#bm-tp3"/></animateMotion>
          </circle>
        </svg>
      </div>
    </>
  );
}

/* ── Light-theme decorative backdrop ───────────────────────────────────────
   Dark theme = deep space, trajectories, WorldCanvas.
   Light theme = sunrise + a founder's mind waking up — neurons firing,
   synaptic pathways connecting, an evolving network. Same structural
   footprint as WorldCanvas (fixed, full-bleed, z-index 0) but a distinct
   visual metaphor: growth and cognition instead of orbit and distance.
─────────────────────────────────────────────────────────────────────────── */
function NeuralDawnCanvas() {
  const nodesRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = nodesRef.current;
    if (!el || el.childElementCount > 0) return;
    // Soft warm synapse motes — the light-theme counterpart to WorldCanvas's stars
    for (let i = 0; i < 46; i++) {
      const n = document.createElement("div");
      const sz  = Math.random() * 2.6 + 1.4;
      const dur = (Math.random() * 4 + 3).toFixed(1);
      const del = (Math.random() * 5).toFixed(1);
      const op  = (Math.random() * 0.30 + 0.14).toFixed(2);
      const tint = ["#C9A227", "#D98E5B", "#8FA66B"][i % 3];
      Object.assign(n.style, {
        position: "absolute",
        width: `${sz}px`, height: `${sz}px`,
        borderRadius: "50%",
        background: tint,
        boxShadow: `0 0 ${(sz * 3).toFixed(0)}px ${tint}55`,
        top: `${Math.random() * 100}%`,
        left: `${Math.random() * 100}%`,
        opacity: op,
        animation: `bm-neuron-pulse ${dur}s ${del}s ease-in-out infinite`,
        pointerEvents: "none",
      });
      el.appendChild(n);
    }
  }, []);

  return (
    <>
      <style>{`
        @keyframes bm-neuron-pulse {
          0%,100% { opacity: var(--op, .2); transform: scale(1); }
          50%      { opacity: calc(var(--op, .2) * 2.6); transform: scale(1.6); }
        }
        @keyframes bm-dawn-drift {
          0%   { transform: translateY(0); }
          100% { transform: translateY(60px); }
        }
        @keyframes bm-dawn-breathe {
          0%,100% { opacity: 0.55; transform: translateX(-50%) scale(1); }
          50%      { opacity: 0.85; transform: translateX(-50%) scale(1.05); }
        }
      `}</style>

      <div
        aria-hidden
        style={{
          position: "fixed", inset: 0,
          pointerEvents: "none", zIndex: 0, overflow: "hidden",
        }}
      >
        {/* Faint dendritic lattice — a thinking-grid instead of a nav-grid */}
        <div style={{
          position: "absolute", inset: -60,
          backgroundImage: "linear-gradient(rgba(140,100,40,0.035) 1px, transparent 1px), linear-gradient(90deg, rgba(140,100,40,0.035) 1px, transparent 1px)",
          backgroundSize: "58px 58px",
          animation: "bm-dawn-drift 30s linear infinite",
          maskImage: "radial-gradient(ellipse 80% 65% at 50% 30%, rgba(0,0,0,0.5) 0%, transparent 78%)",
          WebkitMaskImage: "radial-gradient(ellipse 80% 65% at 50% 30%, rgba(0,0,0,0.5) 0%, transparent 78%)",
        }} />

        {/* Sunrise crown — the sun just clearing the horizon */}
        <div style={{ position:"absolute", width:1000, height:640, top:-160, left:"50%", transform:"translateX(-50%)", background:"radial-gradient(ellipse 55% 55% at 50% 0%, rgba(233,178,74,0.20) 0%, rgba(217,142,91,0.09) 42%, transparent 72%)", pointerEvents:"none", animation:"bm-dawn-breathe 11s ease-in-out infinite" }} />

        {/* Warm coral bloom, right */}
        <div style={{ position:"absolute", width:600, height:480, top:"28%", right:"-6%", background:"radial-gradient(ellipse, rgba(217,142,91,0.12) 0%, rgba(201,162,39,0.05) 45%, transparent 72%)", pointerEvents:"none", animation:"bm-aurora-shift 15s ease-in-out infinite 2s" }} />

        {/* Sage-green growth bloom, left — the "evolution" note */}
        <div style={{ position:"absolute", width:520, height:420, top:"42%", left:"-8%", background:"radial-gradient(ellipse, rgba(143,166,107,0.10) 0%, rgba(201,162,39,0.04) 50%, transparent 72%)", pointerEvents:"none", animation:"bm-aurora-shift 17s ease-in-out infinite 4s" }} />

        {/* Bottom amber pool */}
        <div style={{ position:"absolute", width:520, height:360, bottom:"6%", left:"18%", background:"radial-gradient(ellipse, rgba(201,162,39,0.08) 0%, transparent 68%)", pointerEvents:"none" }} />

        {/* Synapse motes */}
        <div ref={nodesRef} style={{ position:"absolute", inset:0 }} />

        {/* Neural pathway SVG — nodes + dendrites instead of orbital trajectories */}
        <svg
          style={{ position:"absolute", inset:0, width:"100%", height:"100%", opacity:0.5 }}
          viewBox="0 0 1440 900"
          preserveAspectRatio="xMidYMid slice"
          fill="none"
        >
          <defs>
            <linearGradient id="bm-ng1" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%"   stopColor="transparent"/>
              <stop offset="20%"  stopColor="rgba(201,162,39,0.30)"/>
              <stop offset="80%"  stopColor="rgba(201,162,39,0.30)"/>
              <stop offset="100%" stopColor="transparent"/>
            </linearGradient>
            <linearGradient id="bm-ng2" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%"   stopColor="transparent"/>
              <stop offset="25%"  stopColor="rgba(217,142,91,0.20)"/>
              <stop offset="75%"  stopColor="rgba(217,142,91,0.20)"/>
              <stop offset="100%" stopColor="transparent"/>
            </linearGradient>
            <linearGradient id="bm-ng3" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%"   stopColor="transparent"/>
              <stop offset="30%"  stopColor="rgba(143,166,107,0.16)"/>
              <stop offset="70%"  stopColor="rgba(143,166,107,0.16)"/>
              <stop offset="100%" stopColor="transparent"/>
            </linearGradient>
            <filter id="bm-ngf">
              <feGaussianBlur stdDeviation="1.3" result="blur"/>
              <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
            </filter>
          </defs>

          {/* Branching dendrite pathways — a mind making connections, not a rocket's arc */}
          <path id="bm-np1"
            d="M -40 640 C 140 600 260 480 420 460 C 600 440 680 320 880 340 C 1060 358 1180 240 1480 200"
            stroke="url(#bm-ng1)" strokeWidth="0.9" strokeDasharray="1 7"/>
          <path id="bm-np2"
            d="M 40 760 C 220 700 360 560 560 520 C 760 480 860 560 1040 440 C 1200 340 1340 280 1480 240"
            stroke="url(#bm-ng2)" strokeWidth="0.7" strokeDasharray="1 9" opacity="0.65"/>
          <path id="bm-np3"
            d="M 260 840 C 440 780 600 660 800 600 C 1000 540 1140 600 1360 460"
            stroke="url(#bm-ng3)" strokeWidth="0.55" strokeDasharray="1 11" opacity="0.42"/>
          {/* Cross-links — the "network" feel */}
          <path d="M 420 460 C 460 540 520 560 600 500" stroke="rgba(201,162,39,0.14)" strokeWidth="0.5" strokeDasharray="1 6"/>
          <path d="M 880 340 C 900 420 960 440 1040 440" stroke="rgba(217,142,91,0.12)" strokeWidth="0.5" strokeDasharray="1 6"/>

          {/* Node markers at key junctions — synapses */}
          {[[420,460],[880,340],[600,500],[1040,440],[260,840],[800,600]].map(([cx,cy],i) => (
            <circle key={i} cx={cx} cy={cy} r={i % 2 === 0 ? 3 : 2.2} fill={i % 2 === 0 ? "#C9A227" : "#D98E5B"} opacity="0.5" filter="url(#bm-ngf)" />
          ))}

          {/* Traveling signal pulses along the primary pathway */}
          <circle r="3.5" fill="#C9A227" opacity="0.85" filter="url(#bm-ngf)">
            <animateMotion dur="10s" repeatCount="indefinite" begin="0s"><mpath href="#bm-np1"/></animateMotion>
          </circle>
          <circle r="2.5" fill="#C9A227" opacity="0.55">
            <animateMotion dur="10s" repeatCount="indefinite" begin="3.5s"><mpath href="#bm-np1"/></animateMotion>
          </circle>
          <circle r="2" fill="#D98E5B" opacity="0.5">
            <animateMotion dur="10s" repeatCount="indefinite" begin="7s"><mpath href="#bm-np1"/></animateMotion>
          </circle>

          <circle r="2.5" fill="#D98E5B" opacity="0.42">
            <animateMotion dur="13s" repeatCount="indefinite" begin="1.5s"><mpath href="#bm-np2"/></animateMotion>
          </circle>
          <circle r="2" fill="#D98E5B" opacity="0.3">
            <animateMotion dur="13s" repeatCount="indefinite" begin="8s"><mpath href="#bm-np2"/></animateMotion>
          </circle>

          <circle r="1.8" fill="#8FA66B" opacity="0.4">
            <animateMotion dur="16s" repeatCount="indefinite" begin="4s"><mpath href="#bm-np3"/></animateMotion>
          </circle>
        </svg>
      </div>
    </>
  );
}

const landingShellStyle = {
  background: "var(--bm-bg)",
  color: "var(--bm-text)",
  position: "relative",
} as CSSProperties;

const subtleSectionBorder = "1px solid var(--bm-border)";

function LandingAestheticLayer() {
  return (
    <style>{`
      /* ══════════════════════════════════════════════════════════════════════
         BUILDMIND — PREMIUM FINTECH VISUAL SYSTEM v3
         Reference: High-end Dribbble fintech / crypto aesthetic
         Aurora lighting · Advanced glassmorphism · Volumetric depth
      ══════════════════════════════════════════════════════════════════════ */

      /* ── Motion tokens — respect prefers-reduced-motion ──────────────────── */
      @media (prefers-reduced-motion: reduce) {
        *, *::before, *::after {
          animation-duration: 0.01ms !important;
          animation-iteration-count: 1 !important;
          transition-duration: 0.01ms !important;
        }
      }

      /* ── Design token extensions ──────────────────────────────────────────── */
      .bm-landing-skin {
        -webkit-font-smoothing: antialiased;
        -moz-osx-font-smoothing: grayscale;
        overflow-x: hidden;

        /* Glass system */
        --glass-bg:       rgba(12,12,16,0.55);
        --glass-bg-light: rgba(255,255,255,0.038);
        --glass-border:   rgba(255,255,255,0.092);
        --glass-border-hi:rgba(255,255,255,0.14);
        --glass-shine:    rgba(255,255,255,0.065);
        --glass-shadow:   0 8px 40px rgba(0,0,0,0.6), 0 1px 0 rgba(255,255,255,0.06) inset, 0 -1px 0 rgba(0,0,0,0.3) inset;
        --glass-shadow-lg:0 24px 80px rgba(0,0,0,0.7), 0 2px 0 rgba(255,255,255,0.07) inset;

        /* Aurora/volumetric light system */
        --aurora-gold:    rgba(232,197,71,0.22);
        --aurora-teal:    rgba(74,184,176,0.14);
        --aurora-indigo:  rgba(91,108,240,0.12);
        --aurora-violet:  rgba(155,127,232,0.10);

        /* Accent glow levels */
        --glow-gold-sm:   0 0 12px rgba(232,197,71,0.45), 0 0 4px rgba(232,197,71,0.7);
        --glow-gold-md:   0 0 24px rgba(232,197,71,0.35), 0 0 48px rgba(232,197,71,0.15);
        --glow-gold-lg:   0 0 60px rgba(232,197,71,0.25), 0 0 120px rgba(232,197,71,0.10);
        --glow-teal-sm:   0 0 12px rgba(74,184,176,0.5), 0 0 4px rgba(74,184,176,0.7);

        /* Color aliases */
        --gold:           #E8C547;
        --gold-bright:    #F5D97A;
        --gold-dim:       rgba(232,197,71,0.12);
        --gold-border:    rgba(232,197,71,0.28);
        --gold-glow:      rgba(232,197,71,0.18);

        /* Spring motion */
        --spring-fast:    cubic-bezier(0.16, 1, 0.3, 1);
        --spring-med:     cubic-bezier(0.34, 1.56, 0.64, 1);
        --ease-out-expo:  cubic-bezier(0.19, 1, 0.22, 1);
      }

      /* ── LIGHT THEME token overrides — sunrise glass instead of dark glass ─── */
      .light-mode .bm-landing-skin {
        --glass-bg:       rgba(255,255,255,0.60);
        --glass-bg-light: rgba(255,255,255,0.55);
        --glass-border:   rgba(120,80,20,0.10);
        --glass-border-hi:rgba(120,80,20,0.16);
        --glass-shine:    rgba(255,236,196,0.55);
        --glass-shadow:   0 8px 30px rgba(140,100,40,0.10), 0 1px 0 rgba(255,255,255,0.6) inset, 0 -1px 0 rgba(140,100,40,0.05) inset;
        --glass-shadow-lg:0 24px 60px rgba(140,100,40,0.14), 0 2px 0 rgba(255,255,255,0.6) inset;

        --aurora-gold:    rgba(201,162,39,0.22);
        --aurora-teal:    rgba(217,142,91,0.14);
        --aurora-indigo:  rgba(224,150,120,0.12);
        --aurora-violet:  rgba(143,166,107,0.10);

        --glow-gold-sm:   0 0 12px rgba(201,162,39,0.35), 0 0 4px rgba(201,162,39,0.5);
        --glow-gold-md:   0 0 24px rgba(201,162,39,0.28), 0 0 48px rgba(201,162,39,0.12);
        --glow-gold-lg:   0 0 60px rgba(201,162,39,0.20), 0 0 120px rgba(201,162,39,0.08);
        --glow-teal-sm:   0 0 12px rgba(217,142,91,0.4), 0 0 4px rgba(217,142,91,0.55);

        --gold:           #B5920A;
        --gold-bright:    #8F7008;
        --gold-dim:       rgba(201,162,39,0.14);
        --gold-border:    rgba(201,162,39,0.32);
        --gold-glow:      rgba(201,162,39,0.18);
      }

      /* ── Global transition base ───────────────────────────────────────────── */
      .bm-landing-skin button,
      .bm-landing-skin a {
        transition: color .2s var(--ease-out-expo),
                    background .2s var(--ease-out-expo),
                    border-color .2s var(--ease-out-expo),
                    box-shadow .25s var(--ease-out-expo),
                    transform .18s var(--spring-fast),
                    opacity .2s ease;
      }

      /* ── Typography ───────────────────────────────────────────────────────── */
      .bm-landing-skin .gradient-text {
        /* Solid colour, no background-clip:text. The clipped gradient painted
           as a solid block over the headline on some mobile browsers, and a
           flat accent is the intended look anyway. */
        display: inline-block;
        color: var(--bm-accent2);
        background: none;
        -webkit-background-clip: border-box;
        background-clip: border-box;
        -webkit-text-fill-color: currentColor;
        animation: none;
      }
      @keyframes bm-text-shimmer {
        0%   { background-position: 0% center; }
        100% { background-position: 200% center; }
      }
      .bm-landing-skin .gradient-text-subtle {
        color: var(--bm-text);
        background: none;
        -webkit-text-fill-color: currentColor;
      }

      /* ══════════════════════════════════════════════════════════════════════
         GLASS CARD SYSTEM — 4 levels of depth
      ══════════════════════════════════════════════════════════════════════ */

      /* Level 1 — Standard glass surface */
      .bm-landing-skin .bm-glass {
        background: var(--glass-bg-light);
        border: 1px solid var(--glass-border);
        box-shadow: var(--glass-shadow);
        backdrop-filter: blur(28px) saturate(160%) brightness(1.04);
        -webkit-backdrop-filter: blur(28px) saturate(160%) brightness(1.04);
        position: relative;
        overflow: hidden;
        isolation: isolate;
      }
      /* Top-edge prismatic shine — premium fintech signature */
      .bm-landing-skin .bm-glass::before {
        content: '';
        position: absolute;
        top: 0; left: 0; right: 0;
        height: 1px;
        background: linear-gradient(90deg,
          transparent 0%,
          var(--glass-shine) 25%,
          rgba(255,255,255,0.12) 50%,
          var(--glass-shine) 75%,
          transparent 100%);
        pointer-events: none;
        z-index: 2;
      }
      /* Subtle inner light reflection on bottom */
      .bm-landing-skin .bm-glass::after {
        content: '';
        position: absolute;
        bottom: 0; left: 20%; right: 20%;
        height: 1px;
        background: linear-gradient(90deg, transparent, rgba(255,255,255,0.03), transparent);
        pointer-events: none;
        z-index: 2;
      }

      /* Level 2 — Gold-accented glass (hero + featured) */
      .bm-landing-skin .bm-glass-gold {
        background:
          radial-gradient(ellipse 120% 60% at 50% -10%, rgba(232,197,71,0.10) 0%, transparent 65%),
          linear-gradient(145deg, rgba(232,197,71,0.048) 0%, rgba(255,255,255,0.015) 50%, rgba(74,184,176,0.025) 100%);
        border: 1px solid var(--gold-border);
        box-shadow:
          0 0 0 1px rgba(232,197,71,0.06),
          0 32px 80px rgba(0,0,0,0.65),
          0 1px 0 rgba(232,197,71,0.22) inset,
          0 0 80px rgba(232,197,71,0.06);
        backdrop-filter: blur(36px) saturate(175%) brightness(1.05);
        -webkit-backdrop-filter: blur(36px) saturate(175%) brightness(1.05);
        position: relative;
        overflow: hidden;
        isolation: isolate;
      }
      .bm-landing-skin .bm-glass-gold::before {
        content: '';
        position: absolute;
        top: 0; left: 0; right: 0;
        height: 1px;
        background: linear-gradient(90deg,
          transparent 0%,
          rgba(232,197,71,0.40) 20%,
          rgba(232,197,71,0.75) 50%,
          rgba(232,197,71,0.40) 80%,
          transparent 100%);
        pointer-events: none;
        z-index: 3;
      }

      /* Level 3 — Deep dark glass (code/terminal/secondary) */
      .bm-landing-skin .bm-glass-deep {
        background: rgba(6,6,8,0.80);
        border: 1px solid rgba(255,255,255,0.07);
        box-shadow: 0 4px 24px rgba(0,0,0,0.55), 0 1px 0 rgba(255,255,255,0.04) inset;
        backdrop-filter: blur(20px) saturate(130%);
        -webkit-backdrop-filter: blur(20px) saturate(130%);
      }

      /* Level 4 — Frosted panel (inputs / interactive zones) */
      .bm-landing-skin .html-soft-panel {
        background: rgba(16,16,22,0.50);
        border: 1px solid rgba(255,255,255,0.085);
        backdrop-filter: blur(24px) saturate(150%);
        -webkit-backdrop-filter: blur(24px) saturate(150%);
        box-shadow: 0 2px 20px rgba(0,0,0,0.35), 0 1px 0 rgba(255,255,255,0.04) inset;
      }

      /* ── Glass hover — magnetic lift ──────────────────────────────────────── */
      .bm-landing-skin .bm-glass-hover {
        transition:
          border-color .25s var(--spring-fast),
          box-shadow .28s var(--spring-fast),
          transform .22s var(--spring-fast);
        will-change: transform, box-shadow;
      }
      .bm-landing-skin .bm-glass-hover:hover {
        border-color: rgba(255,255,255,0.16);
        box-shadow:
          0 20px 60px rgba(0,0,0,0.65),
          0 1px 0 rgba(255,255,255,0.10) inset,
          0 0 0 1px rgba(232,197,71,0.08),
          inset 0 0 40px rgba(255,255,255,0.015);
        transform: translateY(-4px) scale(1.005);
      }
      .bm-landing-skin .bm-glass-hover:active {
        transform: translateY(-1px) scale(0.998);
        transition-duration: 0.08s;
      }

      /* ── LIGHT THEME overrides for hardcoded-literal blocks above ──────────── */
      .light-mode .bm-landing-skin .gradient-text {
        color: #6B5406; /* >=3:1 on the light hero */
        background: none;
      }
      .light-mode .bm-landing-skin .gradient-text-subtle {
        background: none;
      }
      .light-mode .bm-landing-skin .bm-glass::before {
        background: linear-gradient(90deg, transparent 0%, var(--glass-shine) 25%, rgba(255,240,210,0.7) 50%, var(--glass-shine) 75%, transparent 100%);
      }
      .light-mode .bm-landing-skin .bm-glass::after {
        background: linear-gradient(90deg, transparent, rgba(140,100,40,0.06), transparent);
      }
      .light-mode .bm-landing-skin .bm-glass-gold {
        background:
          radial-gradient(ellipse 120% 60% at 50% -10%, rgba(201,162,39,0.14) 0%, transparent 65%),
          linear-gradient(145deg, rgba(201,162,39,0.07) 0%, rgba(255,255,255,0.5) 50%, rgba(217,142,91,0.05) 100%);
        box-shadow:
          0 0 0 1px rgba(201,162,39,0.10),
          0 24px 60px rgba(140,100,40,0.14),
          0 1px 0 rgba(255,255,255,0.7) inset,
          0 0 60px rgba(201,162,39,0.08);
      }
      .light-mode .bm-landing-skin .bm-glass-gold::before {
        background: linear-gradient(90deg, transparent 0%, rgba(201,162,39,0.45) 20%, rgba(201,162,39,0.8) 50%, rgba(201,162,39,0.45) 80%, transparent 100%);
      }
      .light-mode .bm-landing-skin .bm-glass-deep {
        background: rgba(255,252,246,0.85);
        border: 1px solid rgba(120,80,20,0.10);
        box-shadow: 0 4px 18px rgba(140,100,40,0.10), 0 1px 0 rgba(255,255,255,0.6) inset;
      }
      .light-mode .bm-landing-skin .html-soft-panel {
        background: rgba(255,252,246,0.65);
        border: 1px solid rgba(120,80,20,0.10);
        box-shadow: 0 2px 16px rgba(140,100,40,0.08), 0 1px 0 rgba(255,255,255,0.6) inset;
      }
      .light-mode .bm-landing-skin .bm-glass-hover:hover {
        border-color: rgba(120,80,20,0.18);
        box-shadow:
          0 16px 40px rgba(140,100,40,0.14),
          0 1px 0 rgba(255,255,255,0.7) inset,
          0 0 0 1px rgba(201,162,39,0.12),
          inset 0 0 30px rgba(255,240,210,0.2);
      }

      /* ══════════════════════════════════════════════════════════════════════
         AMBIENT GLOW / LIGHTING SYSTEM
      ══════════════════════════════════════════════════════════════════════ */

      .bm-hero-glow {
        position: absolute;
        border-radius: 50%;
        pointer-events: none;
        filter: blur(80px);
        will-change: opacity, transform;
      }

      /* Signature hero window — cinematic glass frame */
      .bm-hero-window {
        position: relative;
        border-radius: 32px;
        overflow: hidden;
        overflow-x: hidden;
        background:
          radial-gradient(ellipse 160% 80% at 50% -5%, rgba(232,197,71,0.12) 0%, rgba(232,197,71,0.03) 40%, transparent 60%),
          radial-gradient(ellipse 60% 50% at 80% 60%, rgba(74,184,176,0.05) 0%, transparent 60%),
          var(--bm-bg2);
        border: 1px solid rgba(255,255,255,0.095);
        box-shadow:
          0 40px 120px rgba(0,0,0,0.70),
          0 1px 0 rgba(255,255,255,0.06) inset,
          0 0 0 1px rgba(232,197,71,0.05),
          inset 0 0 120px rgba(232,197,71,0.025);
        /* Prevent the hero window itself from scrolling horizontally */
        max-width: 100%;
      }
      @media (max-width: 639px) {
        .bm-hero-window {
          border-radius: 20px;
        }
      }

      /* Volumetric burst behind hero content */
      .bm-hero-burst {
        position: absolute;
        top: -35%;
        left: 50%;
        transform: translateX(-50%);
        width: 800px;
        height: 420px;
        background: radial-gradient(ellipse 55% 55% at 50% 0%,
          rgba(232,197,71,0.28) 0%,
          rgba(232,197,71,0.10) 30%,
          rgba(74,184,176,0.05) 55%,
          transparent 75%);
        filter: blur(80px);
        pointer-events: none;
        z-index: 0;
        animation: bm-burst-breathe 9s ease-in-out infinite;
        will-change: opacity, transform;
      }
      @keyframes bm-burst-breathe {
        0%,100% { opacity: 0.55; transform: translateX(-50%) scale(1) rotate(-1deg); }
        33%     { opacity: 0.85; transform: translateX(-50%) scale(1.08) rotate(0deg); }
        66%     { opacity: 0.70; transform: translateX(-50%) scale(1.03) rotate(1deg); }
      }

      /* ── LIGHT THEME overrides — sunrise hero instead of dark hero window ──── */
      .light-mode .bm-hero-window {
        background:
          radial-gradient(ellipse 160% 80% at 50% -5%, rgba(201,162,39,0.16) 0%, rgba(201,162,39,0.04) 40%, transparent 60%),
          radial-gradient(ellipse 60% 50% at 80% 60%, rgba(217,142,91,0.08) 0%, transparent 60%),
          var(--bm-bg2);
        border: 1px solid rgba(120,80,20,0.10);
        box-shadow:
          0 30px 80px rgba(140,100,40,0.14),
          0 1px 0 rgba(255,255,255,0.7) inset,
          0 0 0 1px rgba(201,162,39,0.07),
          inset 0 0 100px rgba(201,162,39,0.04);
      }
      .light-mode .bm-hero-burst {
        background: radial-gradient(ellipse 55% 55% at 50% 0%,
          rgba(233,178,74,0.34) 0%,
          rgba(201,162,39,0.14) 30%,
          rgba(217,142,91,0.07) 55%,
          transparent 75%);
      }

      /* Aurora side-light — teal/indigo accent */
      .bm-hero-aurora {
        position: absolute;
        pointer-events: none;
        will-change: opacity;
      }

      .bm-hero-window-glow-line {
        position: absolute;
        top: 0; left: 8%; right: 8%;
        height: 1px;
        background: linear-gradient(90deg,
          transparent 0%,
          rgba(232,197,71,0.4) 40%,
          rgba(232,197,71,0.65) 50%,
          rgba(232,197,71,0.4) 60%,
          transparent 100%);
        z-index: 1;
        pointer-events: none;
      }

      /* ══════════════════════════════════════════════════════════════════════
         MOTION SYSTEM — entrance, drift, particles
      ══════════════════════════════════════════════════════════════════════ */

      /* Card entrance with spring physics */
      @keyframes bm-float-in {
        0%   { opacity: 0; transform: translateY(28px) scale(0.96) rotateX(4deg); filter: blur(4px); }
        60%  { filter: blur(0px); }
        100% { opacity: 1; transform: translateY(0) scale(1) rotateX(0deg); filter: blur(0px); }
      }
      .bm-float-card {
        animation: bm-float-in 0.8s var(--float-delay, 0s) var(--spring-fast) both;
        will-change: transform, opacity;
      }

      /* Ambient card drift — weightless floating */
      @keyframes bm-card-drift {
        0%,100% { transform: translateY(0px) rotate(0deg); }
        33%     { transform: translateY(-5px) rotate(0.2deg); }
        66%     { transform: translateY(-3px) rotate(-0.15deg); }
      }
      .bm-drift {
        animation: bm-card-drift var(--drift-duration, 6.5s) ease-in-out infinite;
        animation-delay: var(--float-delay, 0s);
        will-change: transform;
      }

      /* Agent pipeline traversal */
      @keyframes bm-agent-active {
        0%,100% { border-color: rgba(255,255,255,0.08); box-shadow: none; }
        50% {
          border-color: var(--node-color, rgba(232,197,71,0.45));
          box-shadow: 0 0 28px var(--node-glow, rgba(232,197,71,0.12)), inset 0 0 20px var(--node-glow, rgba(232,197,71,0.04));
        }
      }
      @keyframes bm-travel-h {
        0%           { left: -8px; opacity: 0; }
        8%, 92%      { opacity: 1; }
        100%         { left: calc(100% + 8px); opacity: 0; }
      }
      @keyframes bm-travel-v {
        0%           { top: -8px; opacity: 0; }
        8%, 92%      { opacity: 1; }
        100%         { top: calc(100% + 8px); opacity: 0; }
      }
      @keyframes bm-output-appear {
        from { opacity: 0; transform: translateY(12px) scale(0.975); filter: blur(3px); }
        to   { opacity: 1; transform: translateY(0) scale(1); filter: blur(0); }
      }

      /* Star field */
      @keyframes bm-star-twinkle {
        0%,100% { opacity: var(--op, .15); transform: scale(1); }
        50%     { opacity: calc(var(--op, .15) * 3.5); transform: scale(1.8); }
      }
      @keyframes bm-grid-drift {
        0%   { transform: translateY(0); }
        100% { transform: translateY(60px); }
      }

      /* Text shimmer is defined above with .gradient-text */

      /* Pulse animations */
      @keyframes bm-pulse {
        0%,100% { opacity: 0.55; }
        50%      { opacity: 1; }
      }
      @keyframes bm-pulse-gold {
        0%,100% { box-shadow: 0 0 0 3px rgba(232,197,71,0.16), 0 0 14px rgba(232,197,71,0.42); }
        50%     { box-shadow: 0 0 0 6px rgba(232,197,71,0.07), 0 0 24px rgba(232,197,71,0.58); }
      }
      @keyframes bm-aurora-shift {
        0%,100% { opacity: 0.6; transform: scale(1) skew(0deg); }
        50%     { opacity: 1;   transform: scale(1.04) skew(-0.5deg); }
      }

      /* ══════════════════════════════════════════════════════════════════════
         COMPONENT STYLES
      ══════════════════════════════════════════════════════════════════════ */

      /* Sections */
      .bm-landing-skin .html-section {
        position: relative;
        z-index: 1;
        overflow-x: clip;
      }
      .bm-landing-skin .html-panel {
        background: rgba(12,12,18,0.65);
        border: 1px solid rgba(255,255,255,0.085);
        box-shadow: 0 0 0 1px rgba(232,197,71,0.05), 0 32px 80px rgba(0,0,0,0.55);
        backdrop-filter: blur(20px);
        -webkit-backdrop-filter: blur(20px);
      }

      /* Secondary button — liquid glass */
      .bm-landing-skin .html-btn-secondary {
        background: rgba(255,255,255,0.048) !important;
        color: var(--bm-text2) !important;
        border-color: var(--glass-border) !important;
        backdrop-filter: blur(12px) saturate(140%);
        -webkit-backdrop-filter: blur(12px) saturate(140%);
        box-shadow: 0 1px 0 rgba(255,255,255,0.05) inset, 0 2px 12px rgba(0,0,0,0.25) !important;
      }
      .bm-landing-skin .html-btn-secondary:hover {
        background: rgba(255,255,255,0.082) !important;
        color: var(--bm-text) !important;
        border-color: rgba(255,255,255,0.16) !important;
        box-shadow: 0 1px 0 rgba(255,255,255,0.08) inset, 0 4px 16px rgba(0,0,0,0.3) !important;
        transform: translateY(-1px);
      }
      .light-mode .bm-landing-skin .html-panel {
        background: rgba(255,252,246,0.75);
        border: 1px solid rgba(120,80,20,0.10);
        box-shadow: 0 0 0 1px rgba(201,162,39,0.06), 0 24px 60px rgba(140,100,40,0.12);
      }
      .light-mode .bm-landing-skin .html-btn-secondary {
        background: rgba(255,252,246,0.7) !important;
        box-shadow: 0 1px 0 rgba(255,255,255,0.7) inset, 0 2px 10px rgba(140,100,40,0.08) !important;
      }
      .light-mode .bm-landing-skin .html-btn-secondary:hover {
        background: rgba(255,252,246,0.95) !important;
        border-color: rgba(120,80,20,0.18) !important;
        box-shadow: 0 1px 0 rgba(255,255,255,0.8) inset, 0 4px 14px rgba(140,100,40,0.10) !important;
      }

      /* Chip badges */
      .bm-chip {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 4px 11px;
        border-radius: 999px;
        font-size: 10px;
        font-weight: 600;
        letter-spacing: 0.04em;
        border: 1px solid rgba(255,255,255,0.09);
        background: rgba(255,255,255,0.045);
        color: var(--bm-text3);
        backdrop-filter: blur(10px);
        transition: border-color .2s ease, background .2s ease, color .2s ease;
      }
      .bm-chip:hover {
        border-color: rgba(255,255,255,0.15);
        background: rgba(255,255,255,0.07);
        color: var(--bm-text2);
      }
      .bm-chip-gold {
        border-color: var(--gold-border);
        background: var(--gold-dim);
        color: var(--gold);
      }

      /* Live pulse dot */
      .bm-live-dot {
        width: 6px; height: 6px;
        border-radius: 50%;
        background: var(--bm-accent);
        box-shadow: 0 0 0 3px rgba(232,197,71,0.18), 0 0 14px rgba(232,197,71,0.45);
        animation: bm-pulse-gold 2.2s ease-in-out infinite;
        display: inline-block; flex-shrink: 0;
      }

      /* Stat cards — volumetric depth */
      .bm-stat-card {
        padding: 20px 22px;
        border-radius: 18px;
        background: rgba(255,255,255,0.026);
        border: 1px solid rgba(255,255,255,0.085);
        backdrop-filter: blur(24px) saturate(150%);
        -webkit-backdrop-filter: blur(24px) saturate(150%);
        position: relative;
        overflow: hidden;
        transition: border-color .25s ease, box-shadow .25s ease, transform .2s var(--spring-fast);
      }
      .bm-stat-card:hover {
        border-color: rgba(255,255,255,0.14);
        transform: translateY(-2px);
        box-shadow: 0 12px 40px rgba(0,0,0,0.5), 0 0 0 1px rgba(232,197,71,0.07);
      }
      .bm-stat-card::after {
        content: '';
        position: absolute;
        bottom: 0; left: 0; right: 0;
        height: 1px;
        background: linear-gradient(90deg, transparent, rgba(232,197,71,0.28), transparent);
      }

      /* Dividers */
      .bm-divider {
        height: 1px;
        background: linear-gradient(90deg,
          transparent 0%,
          rgba(255,255,255,0.07) 25%,
          rgba(232,197,71,0.18) 50%,
          rgba(255,255,255,0.07) 75%,
          transparent 100%);
        margin: 0; border: none;
      }
      .light-mode .bm-chip {
        border: 1px solid rgba(120,80,20,0.10);
        background: rgba(255,252,246,0.5);
      }
      .light-mode .bm-chip:hover {
        border-color: rgba(120,80,20,0.18);
        background: rgba(255,252,246,0.8);
      }
      .light-mode .bm-stat-card {
        background: rgba(255,255,255,0.55);
        border: 1px solid rgba(120,80,20,0.10);
      }
      .light-mode .bm-stat-card:hover {
        border-color: rgba(120,80,20,0.18);
        box-shadow: 0 10px 30px rgba(140,100,40,0.10), 0 0 0 1px rgba(201,162,39,0.08);
      }
      .light-mode .bm-divider {
        background: linear-gradient(90deg,
          transparent 0%,
          rgba(120,80,20,0.10) 25%,
          rgba(201,162,39,0.28) 50%,
          rgba(120,80,20,0.10) 75%,
          transparent 100%);
      }

      /* Timeline line */
      .bm-timeline-line {
        position: absolute;
        left: 19px; top: 44px; bottom: 0;
        width: 1px;
        background: linear-gradient(to bottom,
          rgba(232,197,71,0.30) 0%,
          rgba(74,184,176,0.15) 50%,
          rgba(255,255,255,0.04) 70%,
          transparent 100%);
      }

      /* Noise texture (hero depth layer) */
      .bm-noise {
        position: absolute; inset: 0;
        background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='200' height='200'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='200' height='200' filter='url(%23n)' opacity='0.04'/%3E%3C/svg%3E");
        pointer-events: none; z-index: 0; opacity: 0.55;
        mix-blend-mode: overlay;
      }

      /* ── Pricing featured card — aurora ring ──────────────────────────────── */
      .bm-pricing-featured {
        background:
          radial-gradient(ellipse 110% 60% at 50% -10%, rgba(232,197,71,0.12) 0%, transparent 60%),
          linear-gradient(145deg, rgba(232,197,71,0.072) 0%, rgba(232,197,71,0.028) 50%, rgba(255,255,255,0.018) 100%);
        border: 1px solid rgba(232,197,71,0.30);
        box-shadow:
          0 0 0 1px rgba(232,197,71,0.08),
          0 32px 80px rgba(0,0,0,0.62),
          0 0 100px rgba(232,197,71,0.09),
          0 1px 0 rgba(232,197,71,0.35) inset;
        backdrop-filter: blur(36px) saturate(160%);
        -webkit-backdrop-filter: blur(36px) saturate(160%);
        position: relative;
        overflow: hidden;
        border-radius: 22px;
      }
      .bm-pricing-featured::before {
        content: '';
        position: absolute;
        top: 0; left: 0; right: 0;
        height: 1px;
        background: linear-gradient(90deg,
          transparent 0%,
          rgba(232,197,71,0.55) 35%,
          rgba(245,217,122,0.9) 50%,
          rgba(232,197,71,0.55) 65%,
          transparent 100%);
        z-index: 2;
      }
      /* Ambient corner glow on pricing card — now breathing, not static */
      .bm-pricing-featured::after {
        content: '';
        position: absolute;
        top: -60px; left: 50%;
        transform: translateX(-50%);
        width: 300px; height: 120px;
        background: radial-gradient(ellipse, rgba(232,197,71,0.14) 0%, transparent 70%);
        filter: blur(20px);
        pointer-events: none;
        z-index: 0;
        animation: bm-pricing-breathe 5s ease-in-out infinite;
      }
      @keyframes bm-pricing-breathe {
        0%, 100% { opacity: 0.7; transform: translateX(-50%) scale(1); }
        50%      { opacity: 1;   transform: translateX(-50%) scale(1.15); }
      }
      .light-mode .bm-pricing-featured::after {
        background: radial-gradient(ellipse, rgba(201,162,39,0.18) 0%, transparent 70%);
      }

      /* ── Navbar scroll enhancement ────────────────────────────────────────── */
      .bm-nav-scrolled {
        background: rgba(6,6,9,0.88) !important;
        box-shadow: 0 1px 0 rgba(232,197,71,0.08), 0 4px 24px rgba(0,0,0,0.4) !important;
      }
      .light-mode .bm-nav-scrolled {
        background: rgba(255,252,246,0.90) !important;
        box-shadow: 0 1px 0 rgba(201,162,39,0.12), 0 4px 20px rgba(140,100,40,0.08) !important;
      }

      /* ── Nav link hover — underline glow ──────────────────────────────────── */
      .bm-landing-skin nav a {
        position: relative;
      }
      .bm-landing-skin nav a::after {
        content: '';
        position: absolute;
        bottom: -2px; left: 0; right: 0;
        height: 1px;
        background: var(--gold);
        transform: scaleX(0);
        transform-origin: center;
        transition: transform .25s var(--spring-fast), box-shadow .25s ease;
        box-shadow: 0 0 8px rgba(232,197,71,0);
      }
      .bm-landing-skin nav a:hover::after {
        transform: scaleX(1);
        box-shadow: var(--glow-gold-sm);
      }

      /* ── Hero left content glow ───────────────────────────────────────────── */
      .bm-hero-badge {
        background: rgba(232,197,71,0.08);
        border: 1px solid rgba(232,197,71,0.24);
        color: rgba(232,197,71,0.88);
        border-radius: 999px;
        padding: 5px 14px;
        font-size: 11px;
        font-weight: 600;
        display: inline-flex;
        align-items: center;
        gap: 8px;
        width: fit-content;
        backdrop-filter: blur(12px);
        letter-spacing: 0.03em;
        box-shadow: 0 0 20px rgba(232,197,71,0.08), inset 0 1px 0 rgba(255,255,255,0.06);
        transition: box-shadow .3s ease, border-color .3s ease;
        animation: bm-badge-breathe 4s ease-in-out infinite;
      }
      @keyframes bm-badge-breathe {
        0%,100% { box-shadow: 0 0 20px rgba(232,197,71,0.08), inset 0 1px 0 rgba(255,255,255,0.06); }
        50%     { box-shadow: 0 0 32px rgba(232,197,71,0.16), inset 0 1px 0 rgba(255,255,255,0.06); }
      }

      /* ── CTA button premium state ─────────────────────────────────────────── */
      .bm-cta-primary {
        position: relative;
        overflow: hidden;
      }
      .bm-cta-primary::before {
        content: '';
        position: absolute;
        top: -50%; left: -50%;
        width: 200%; height: 200%;
        background: linear-gradient(45deg, transparent 30%, rgba(255,255,255,0.15) 50%, transparent 70%);
        transform: translateX(-100%);
        transition: transform 0.6s var(--ease-out-expo);
      }
      .bm-cta-primary:hover::before {
        transform: translateX(100%);
      }

      /* ── Social proof pills ───────────────────────────────────────────────── */
      .bm-proof-pill {
        display: inline-flex;
        width: fit-content;
        align-items: center;
        justify-content: start;
        gap: 6px;
        border-radius: 12px;
        padding: 6px 12px;
        font-size: 12px;
        background: rgba(255,255,255,0.038);
        border: 1px solid rgba(255,255,255,0.09);
        backdrop-filter: blur(12px) saturate(140%);
        transition: border-color .22s ease, background .22s ease, transform .2s var(--spring-fast);
      }
      .bm-proof-pill:hover {
        border-color: rgba(255,255,255,0.14);
        background: rgba(255,255,255,0.055);
        transform: translateY(-1px);
      }
      .light-mode .bm-proof-pill {
        background: rgba(255,252,246,0.6);
        border: 1px solid rgba(120,80,20,0.10);
      }
      .light-mode .bm-proof-pill:hover {
        border-color: rgba(120,80,20,0.18);
        background: rgba(255,252,246,0.85);
      }
      .light-mode .bm-hero-badge {
        background: rgba(201,162,39,0.10);
        border: 1px solid rgba(201,162,39,0.28);
        color: rgba(140,105,10,0.95);
        box-shadow: 0 0 16px rgba(201,162,39,0.10), inset 0 1px 0 rgba(255,255,255,0.6);
      }

      /* ── Section entry animations ─────────────────────────────────────────── */
      @keyframes bm-section-reveal {
        from { opacity: 0; transform: translateY(20px); filter: blur(2px); }
        to   { opacity: 1; transform: translateY(0); filter: blur(0); }
      }

      /* ── Testimonial card hover ───────────────────────────────────────────── */
      .bm-landing-skin blockquote {
        transition: border-color .25s ease, box-shadow .25s ease, transform .2s var(--spring-fast);
      }
      .bm-landing-skin blockquote:hover {
        border-color: rgba(255,255,255,0.13) !important;
        box-shadow: 0 8px 32px rgba(0,0,0,0.45), 0 0 0 1px rgba(232,197,71,0.06);
        transform: translateY(-3px);
      }

      /* ── Feature grid card icons — neutral; each card's badge carries the color ── */
      .bm-feature-icon-wrap {
        display: flex;
        align-items: center;
        justify-content: center;
        width: 42px; height: 42px;
        border-radius: 11px;
        background: var(--bm-bg4);
        border: 1px solid var(--bm-border2);
        color: var(--bm-text3);
        position: relative;
        overflow: hidden;
        transition: background .25s ease, border-color .25s ease, box-shadow .25s ease;
      }
      .bm-feature-icon-wrap::after {
        content: '';
        position: absolute;
        inset: 0;
        background: radial-gradient(ellipse at 50% 0%, rgba(255,255,255,0.06) 0%, transparent 65%);
        opacity: 0;
        transition: opacity .25s ease;
      }
      .bm-glass-hover:hover .bm-feature-icon-wrap {
        background: var(--bm-bg3);
        border-color: var(--bm-border3);
      }
      .bm-glass-hover:hover .bm-feature-icon-wrap::after {
        opacity: 1;
      }

      /* ── Scroll progress indicator (decorative top bar) ──────────────────── */
      .bm-scroll-indicator {
        position: fixed;
        top: 0; left: 0;
        height: 2px;
        background: linear-gradient(90deg, #E8C547, #4AB8B0, #9B7FE8);
        z-index: 100;
        transform-origin: left;
        box-shadow: 0 0 10px rgba(232,197,71,0.5);
      }

      /* ── Break My Startup — textarea focus ring ───────────────────────────── */
      .bm-break-textarea:focus {
        border-color: rgba(232,197,71,0.45) !important;
        box-shadow: 0 0 0 1px rgba(232,197,71,0.18), 0 0 28px rgba(232,197,71,0.08) !important;
        outline: none;
      }

      /* ── Final CTA section — aurora background ────────────────────────────── */
      .bm-cta-section-bg {
        position: absolute; inset: 0;
        background:
          radial-gradient(ellipse 80% 60% at 50% 100%, rgba(232,197,71,0.07) 0%, transparent 65%),
          radial-gradient(ellipse 40% 40% at 20% 50%, rgba(74,184,176,0.04) 0%, transparent 65%),
          radial-gradient(ellipse 40% 40% at 80% 50%, rgba(155,127,232,0.04) 0%, transparent 65%);
        pointer-events: none;
        animation: bm-aurora-shift 12s ease-in-out infinite;
      }
    `}</style>
  );
}

function track(step: string) {
  try {
    if (isQaBrowser()) return; // QA visits never count
    const t = firstTouch();
    void fetch("/api/analytics/funnel-event", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ step, vid: t?.vid, source: t?.source, medium: t?.medium, campaign: t?.campaign, referrer: document.referrer?.slice(0, 200) }), keepalive: true }).catch(() => {});
  } catch { /* analytics must never break the page */ }
}

export default function LandingPageClient({ initialStats }: { initialStats?: PublicStats }) {
  const { theme } = useTheme();
  const [stats, setStats] = useState(() => normalizePublicStats(initialStats));
  const [demoOpen, setDemoOpen] = useState(false);
  useEffect(() => { track("landing_view"); }, []);
  const showStats = stats.founders >= 25; // small counters read as weak proof, so show them only once they are impressive
  const [scrollProgress, setScrollProgress] = useState(0);
  const [navScrolled, setNavScrolled] = useState(false);

  useEffect(() => {
    function handleScroll() {
      const scrollTop = window.scrollY;
      const docHeight = document.documentElement.scrollHeight - window.innerHeight;
      setScrollProgress(docHeight > 0 ? scrollTop / docHeight : 0);
      setNavScrolled(scrollTop > 32);
    }
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  // Fix #9: Fetch stats immediately on mount (no stale module-level promise),
  // then subscribe to Supabase realtime for instant live updates.
  useEffect(() => {
    // 1. Fetch current counts immediately
    fetch("/api/public/stats", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: PublicStats) =>
        setStats(normalizePublicStats(d))
      )
      .catch(() => {});

    // 2. Subscribe to realtime changes — re-fetch on any project/milestone insert
    let channel: { unsubscribe: () => void } | null = null;
    import("@/lib/supabase/client").then(({ createClient }) => {
      const supabase = createClient();
      const refresh = () =>
        fetch("/api/public/stats", { cache: "no-store" })
          .then((r) => r.json())
          .then((d: PublicStats) =>
            setStats((prev) => ({
              ...normalizePublicStats(d),
              weekly_tasks: d.weekly_tasks ?? prev.weekly_tasks,
            }))
          )
          .catch(() => {});

      channel = supabase
        .channel("public-stats-live")
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "projects" }, refresh)
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "milestones" }, refresh)
        .subscribe();
    }).catch(() => {});

    return () => {
      import("@/lib/supabase/client").then(({ createClient }) => {
        if (channel) channel.unsubscribe();
      }).catch(() => {});
    };
  }, []);

  return (
    <div className="bm-landing-skin min-h-screen flex flex-col" style={landingShellStyle}>
      <LandingAestheticLayer />

      {/* Scroll progress bar */}
      <div
        className="bm-scroll-indicator"
        style={{ width: `${scrollProgress * 100}%`, transition: "width 0.1s linear" }}
      />

      {/* ── Ambient atmosphere: dark = deep space, light = sunrise + neural network ── */}
      {theme === "light" ? <NeuralDawnCanvas /> : <WorldCanvas />}

      {/* Navbar */}
      <nav
        className={`sticky top-0 z-50 flex h-16 items-center justify-between gap-3 px-4 sm:px-6${navScrolled ? " bm-nav-scrolled" : ""}`}
        style={{
          background: theme === "light" ? "rgba(255,252,246,0.72)" : "rgba(9,9,10,0.75)",
          backdropFilter: "blur(20px) saturate(150%)",
          WebkitBackdropFilter: "blur(20px) saturate(150%)",
          borderBottom: subtleSectionBorder,
          boxShadow: "0 1px 0 rgba(232,197,71,0.06)",
          position: "relative",
          zIndex: 50,
        }}
      >
        <div className="flex items-center gap-2">
          <BrandMark size={32} href="/" />
          <span className="font-semibold text-sm text-[var(--bm-text)]">BuildMind</span>
        </div>

        <div className="hidden md:flex items-center gap-6 text-sm text-[var(--bm-text2)]">
          <a href="#how" className="hover:text-[var(--bm-text)] transition-colors">How it works</a>
          <a href="#features" className="hover:text-[var(--bm-text)] transition-colors">Features</a>
          <a href="/break" className="hover:text-[var(--bm-text)] transition-colors">Stress-Test</a>
          <a href="#pricing" className="hover:text-[var(--bm-text)] transition-colors">Pricing</a>
        </div>

        <div className="flex shrink-0 items-center gap-2 sm:gap-3">
          <Link href="/auth/login" className="hidden sm:block">
            <Button variant="ghost" size="sm">Log in</Button>
          </Link>
          <Link href="/auth/login?tab=signup">
            <Button size="sm">
              <span className="sm:hidden">Start</span>
              <span className="hidden sm:inline">Get Started →</span>
            </Button>
          </Link>
        </div>
      </nav>

      {/* Hero */}
      <section className="html-section flex min-h-[calc(100vh-64px)] items-center px-4 pb-12 pt-10 sm:px-8 sm:pb-20 sm:pt-20 md:px-12 lg:px-20 lg:pb-24 xl:px-28">
        {/* Ambient glow — hidden on mobile via max-width to prevent overflow */}
        <div className="bm-hero-glow hidden sm:block" style={{ width: 700, height: 700, top: "0%", right: "-12%", background: "radial-gradient(ellipse, rgba(232,197,71,0.09) 0%, rgba(74,184,176,0.04) 45%, transparent 70%)" }} />
        <div className="bm-hero-glow hidden sm:block" style={{ width: 450, height: 450, bottom: "5%", left: "25%", background: "radial-gradient(ellipse, rgba(91,108,240,0.06) 0%, transparent 70%)" }} />
        <div className="bm-hero-glow hidden sm:block" style={{ width: 300, height: 300, top: "20%", left: "-5%", background: "radial-gradient(ellipse, rgba(155,127,232,0.05) 0%, transparent 70%)" }} />

        <div className="bm-hero-window mx-auto w-full max-w-[1080px] px-4 py-8 sm:px-10 sm:py-16 lg:px-14 lg:py-20">
          <div className="bm-hero-window-glow-line" />
          <div className="bm-hero-burst" />

          <div className="relative z-[3] grid w-full items-center gap-8 sm:gap-12 md:grid-cols-2 lg:gap-16" style={{ isolation: "isolate" }}>
          {/* Left */}
          <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6 }} className="flex flex-col gap-5 sm:gap-6">
            {/* Live pill */}
            <span className="bm-hero-badge">
              <span className="bm-live-dot" />
              For solo founders
            </span>

            <h1 style={{ fontSize: "clamp(2rem,4.5vw,4rem)", fontWeight: 800, lineHeight: 1.06, letterSpacing: "-0.03em", color: "var(--bm-text)" }}>
              One clear move
              <br />
              <span className="font-display italic gradient-text">for your startup, every day.</span>
            </h1>

            <p style={{ maxWidth: 460, fontSize: 17, lineHeight: 1.65, color: "var(--bm-text2)" }}>
              You tell BuildMind where your startup is and what you did today. It picks the one action to take next and shows you why. Free to start.
            </p>

            <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
              <Link href="/auth/login?tab=signup" onClick={() => track("landing_cta_click")} className="w-full sm:w-auto">
                <Button size="lg" className="w-full sm:w-auto">
                  Start free <ArrowRight size={16} />
                </Button>
              </Link>
              <Link href="/try" className="html-btn-secondary inline-flex h-12 w-full items-center justify-center rounded-md border border-[var(--bm-border2)] px-6 text-sm font-medium text-[var(--bm-text2)] transition-colors hover:bg-[var(--bm-bg3)] hover:text-[var(--bm-text)] sm:w-auto">
                Try an action, no signup
              </Link>
              <div className="flex w-full flex-wrap items-center gap-4 text-sm text-[var(--bm-text2)]">
                <Link href="/break" className="underline-offset-4 hover:underline">Free startup stress-test</Link>
                <button type="button" onClick={() => { track("demo_play"); setDemoOpen(true); }} className="inline-flex items-center gap-2 underline-offset-4 hover:underline">
                  <Play size={12} /> Watch the 30-second demo
                </button>
              </div>
            </div>

            {showStats ? (
            <div className="flex flex-wrap gap-2 pt-1 sm:pt-2">
              {[
                { label: "Founders signed up", val: stats.founders },
                { label: "Projects created", val: stats.projects },
                { label: "Milestones created", val: stats.milestones },
              ].map((s) => (
                <div
                  key={s.label}
                  className="bm-proof-pill"
                >
                  <span style={{ fontWeight: 600, color: "var(--bm-text)" }}>{s.val.toLocaleString()}</span>
                  <span style={{ color: "var(--bm-text3)" }}>{s.label}</span>
                </div>
              ))}
              {stats.weekly_tasks >= 10 && (
                <div
                  className="bm-proof-pill"
                  style={{ background: "rgba(232,197,71,0.07)", border: "1px solid rgba(232,197,71,0.22)" }}
                >
                  <span className="bm-live-dot" style={{ width: 5, height: 5 }} />
                  <span style={{ fontWeight: 600, color: "var(--bm-accent)" }}>
                    {stats.weekly_tasks.toLocaleString()}
                  </span>
                  <span style={{ color: "var(--bm-text3)" }}>daily tasks completed this week</span>
                </div>
              )}
            </div>
            ) : (
              <p style={{ fontSize: 13, color: "var(--bm-text3)", margin: 0 }}>Early access. Built by a solo founder in Ghana, with real founders shaping what comes next.</p>
            )}
          </motion.div>

          {/* Right — Reflexion Loop agent pipeline */}
          <motion.div initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.7, delay: 0.15 }} className="relative mt-2 md:mt-0">
            <div className="absolute inset-0 -z-10" style={{ background: "transparent", filter: "blur(20px)", transform: "scale(1.2)" }} />
            <HeroTodayCard />
          </motion.div>
          </div>
        </div>

        {showStats && (<>
        {/* Floating ambient widgets — real live stats, not decoration.
            Zoom+fade in on mount via .bm-float-card, then drift forever
            via .bm-drift — both classes already power the agent pipeline
            above; reused here so the whole hero moves as one system. */}
        <div
          className="bm-float-card bm-drift bm-glass-gold absolute z-[2] hidden rounded-2xl px-4 py-3 lg:block"
          style={{
            top: "8%",
            left: "1%",
            ["--float-delay" as string]: "0.9s",
            ["--drift-duration" as string]: "7.5s",
          }}
        >
          <div className="mb-1 flex items-center gap-1.5 text-[9px] font-bold uppercase tracking-[0.1em] text-[var(--bm-text4)]">
            <span className="bm-live-dot" style={{ width: 5, height: 5 }} />
            Founders signed up
          </div>
          <div className="font-display text-2xl font-bold text-[var(--bm-text)]">
            {stats.founders.toLocaleString()}
          </div>
        </div>

        <div
          className="bm-float-card bm-drift bm-glass absolute z-[2] hidden rounded-2xl px-4 py-3 xl:block"
          style={{
            top: "4%",
            right: "3%",
            ["--float-delay" as string]: "1.15s",
            ["--drift-duration" as string]: "6.2s",
          }}
        >
          <div className="mb-1 text-[9px] font-bold uppercase tracking-[0.1em] text-[var(--bm-text4)]">
            Projects created
          </div>
          <div className="font-display text-2xl font-bold text-[var(--bm-text)]">
            {stats.projects.toLocaleString()}
          </div>
        </div>

        {stats.weekly_tasks >= 10 && (
          <div
            className="bm-float-card bm-drift bm-glass absolute z-[2] hidden rounded-2xl px-4 py-3 lg:block"
            style={{
              bottom: "10%",
              right: "2%",
              ["--float-delay" as string]: "1.4s",
              ["--drift-duration" as string]: "8s",
            }}
          >
            <div className="mb-1 flex items-center gap-1.5 text-[9px] font-bold uppercase tracking-[0.1em] text-[var(--bm-text4)]">
              <span className="bm-live-dot" style={{ width: 5, height: 5 }} />
              Tasks completed this week
            </div>
            <div className="font-display text-2xl font-bold text-[var(--bm-accent)]">
              {stats.weekly_tasks.toLocaleString()}
            </div>
          </div>
        )}
        </>)}
      </section>

      {/* How it works: what you give it, what it does, what you do. Only things that exist today. */}
      <section aria-labelledby="how-it-works-title" className="px-5 py-12 sm:px-8 sm:py-16" style={{ borderTop: subtleSectionBorder }}>
        <div className="mx-auto max-w-[1080px]">
          <h2 id="how-it-works-title" className="mb-2 text-2xl font-bold tracking-tight text-[var(--bm-text)] sm:text-3xl">How BuildMind works</h2>
          <p className="mb-8 max-w-2xl text-[15px] leading-relaxed text-[var(--bm-text2)]">You give it what you know. It works out the next step and shows why. You decide what to do and do it yourself.</p>
          <ol className="m-0 grid list-none gap-4 p-0 md:grid-cols-3">
            {[
              { n: "1", title: "You provide", lead: "What you type in", items: ["Your idea, your stage and your goals", "A short daily check-in: what you did and what you skipped", "What happened when you reached out: replies, interest, payments", "Optional: connect GitHub, Notion or Linear so it can see activity there"] },
              { n: "2", title: "BuildMind helps you decide", lead: "What it works out", items: ["One action for today, with the reasons", "What is checked, what you reported and what is only an assumption", "A stress-test of your idea that says where the evidence is thin"] },
              { n: "3", title: "You take action", lead: "What you do next", items: ["Read the drafts, change them and send them yourself. Nothing is sent for you", "Record what happened. Interest is not counted as a sale", "The next step follows from what you recorded"] },
            ].map((c) => (
              <li key={c.n} className="rounded-2xl p-5" style={{ border: "1px solid var(--bm-border)", background: "var(--bm-bg2)" }}>
                <div className="mb-1 text-[12px] text-[var(--bm-text3)]">Step {c.n}</div>
                <h3 className="mb-1 text-[17px] font-semibold text-[var(--bm-text)]">{c.title}</h3>
                <p className="mb-3 text-[13px] text-[var(--bm-text3)]">{c.lead}</p>
                <ul className="m-0 flex list-disc flex-col gap-2 pl-5 text-[14px] leading-[1.55] text-[var(--bm-text2)]">
                  {c.items.map((it) => <li key={it}>{it}</li>)}
                </ul>
              </li>
            ))}
          </ol>
          <p className="mt-5 max-w-2xl text-[13px] leading-relaxed text-[var(--bm-text3)]">BuildMind only knows what you enter or connect. It does not watch your screen or guess what you did, and it does not message anyone for you.</p>
        </div>
      </section>

      {/* A real founder's words, used with his permission */}
      <section aria-label="What a founder said" className="px-5 py-10 sm:px-8 sm:py-14" style={{ borderTop: subtleSectionBorder }}>
        <figure className="mx-auto max-w-[680px] text-center">
          <blockquote className="text-[18px] leading-[1.6] text-[var(--bm-text)] sm:text-[21px]">
            &ldquo;BuildMind is a highly encouraging platform, and highly useful for founders. The way it replied didn&rsquo;t sound rigid or programmed. It spoke like it knew the vision and the value of my product.&rdquo;
          </blockquote>
          <figcaption className="mt-4 text-[14px] text-[var(--bm-text3)]">
            Chinaza Success Joseph, Founder of Chixus
          </figcaption>
        </figure>
      </section>

      <section id="how" className="html-section px-5 py-[60px] sm:px-8 sm:py-24" style={{ borderTop: subtleSectionBorder }}>
        <div className="mx-auto max-w-[1100px]">
          <DayTimeline />
        </div>
      </section>

      {/* Interactive Reflexion Loop Demo */}
      <section className="html-section px-5 py-[60px] sm:px-8 sm:py-24" style={{ borderTop: subtleSectionBorder }}>
        <div className="max-w-3xl mx-auto">
          <motion.div initial={{ opacity: 0, y: 12, scale: 0.94 }} whileInView={{ opacity: 1, y: 0, scale: 1 }} viewport={{ once: true }} className="mb-8">
            <Badge variant="info" dot className="mb-4">Try it live — no account needed</Badge>
            <h2 className="text-3xl font-bold tracking-tight text-[var(--bm-text)] mb-3">
              Watch the system decide your next move
            </h2>
            <p className="text-[var(--bm-text2)] text-base leading-relaxed">
              This is the same loop that runs every night while you sleep. Enter your startup idea and watch it generate the one action you should take tomorrow — then go verify it yourself.
            </p>
          </motion.div>
          <motion.div initial={{ opacity: 0, y: 10, scale: 0.94 }} whileInView={{ opacity: 1, y: 0, scale: 1 }} viewport={{ once: true }} transition={{ delay: 0.1 }}>
            <ReflexionPipelineDemo />
          </motion.div>
        </div>
      </section>

      {/* Feature Grid */}
      <section id="features" className="html-section px-5 py-[60px] sm:px-8 sm:py-24" style={{ borderTop: subtleSectionBorder }}>
        <div className="mx-auto max-w-[1100px]">
          <motion.div initial={{ opacity: 0, y: 12, scale: 0.94 }} whileInView={{ opacity: 1, y: 0, scale: 1 }} viewport={{ once: true }} className="mb-10 text-left sm:mb-14 sm:text-center">
            <h2 className="mb-3 text-3xl font-bold tracking-tight sm:text-3xl">
              Built for the founder who is alone with every decision.
            </h2>
            <p className="text-base leading-relaxed text-[var(--bm-text2)]">
              No co-founder to push back, no advisor on call. BuildMind is the part of a good team you were missing: it remembers, it challenges you, and it asks for proof.
            </p>
          </motion.div>

          <div
            className="mt-14 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3"
            style={{ gap: 12 }}
          >
            {FEATURES.map((f, i) => {
              const Icon = f.icon;
              return (
                <motion.div
                  key={f.title}
                  initial={{ opacity: 0, y: 16, scale: 0.97 }}
                  whileInView={{ opacity: 1, y: 0, scale: 1 }}
                  viewport={{ once: true, margin: "-40px" }}
                  transition={{ delay: i * 0.07, duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
                  whileHover={{ y: -4, transition: { duration: 0.2 } }}
                  className="bm-glass bm-glass-hover"
                  style={{ borderRadius: 16, padding: "24px", display: "flex", flexDirection: "column", gap: 12 }}
                >
                  <div className="flex items-center justify-between">
                    <div className="bm-feature-icon-wrap">
                      <Icon size={20} />
                    </div>
                      <span style={{ fontSize: 9, fontWeight: 700, color: f.badgeColor, background: f.badgeColor + "18", border: `1px solid ${f.badgeColor}40`, padding: "2px 8px", borderRadius: 10, textTransform: "uppercase", letterSpacing: "0.06em", backdropFilter: "blur(4px)" }}>
                        {f.badge}
                      </span>
                    </div>
                    <h3 style={{ fontSize: 13, fontWeight: 600, letterSpacing: "-0.01em", color: "var(--bm-text)", margin: 0 }}>{f.title}</h3>
                    <p style={{ fontSize: 12, lineHeight: 1.65, color: "var(--bm-text3)", margin: 0 }}>{f.desc}</p>
                </motion.div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Who it is for + what changes — premium, founder-specific */}
      <section className="html-section px-5 py-[60px] sm:px-8 sm:py-24" style={{ borderTop: subtleSectionBorder }}>
        <div className="mx-auto grid max-w-[1100px] gap-10 md:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] md:gap-16">
          <motion.div initial={{ opacity: 0, y: 12 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }}>
            <h2 className="text-3xl font-bold leading-tight tracking-tight text-[var(--bm-text)] sm:text-4xl">
              Most founders do not fail from a bad idea. They fail from drifting.
            </h2>
            <p className="mt-4 text-base leading-relaxed text-[var(--bm-text2)]">
              Weeks go into research, design and tooling while the one conversation that would settle everything keeps getting postponed. BuildMind exists to close that gap.
            </p>
            <Link href="/auth/login?tab=signup" className="mt-6 inline-block">
              <Button size="md">Start free <ArrowRight size={14} /></Button>
            </Link>
          </motion.div>
          <div className="flex flex-col divide-y" style={{ borderColor: "var(--bm-border)" }}>
            {[
              { before: "A to-do list that grows faster than you can clear it", after: "One action today, chosen for your stage and explained" },
              { before: "Advice from tools that forget you after every chat", after: "A memory of what you shipped, avoided and learned" },
              { before: "An idea that feels right because nobody has pushed back", after: "A stress-test that shows its evidence, and where it disagrees with itself" },
              { before: "Moving to the next stage because the checklist is done", after: "Moving on because real customers gave you proof" },
            ].map((row) => (
              <div key={row.after} className="grid gap-1 py-5 first:pt-0 sm:grid-cols-2 sm:gap-6">
                <p className="text-sm leading-relaxed text-[var(--bm-text4)] line-through decoration-[var(--bm-border2)]">{row.before}</p>
                <p className="text-sm font-medium leading-relaxed text-[var(--bm-text)]">{row.after}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Break My Startup — interactive hook, no login needed */}
      <div id="break"><BreakMyStartupSection /></div>

      <WorkSection />

      {/* §4 Pricing + Testimonials */}
      <div id="pricing"><PricingSection /></div>

      {/* Final CTA */}
      <section
        className="relative overflow-hidden px-5 py-[60px] text-center sm:px-8 sm:py-24"
        style={{ borderTop: "1px solid var(--bm-border)" }}
      >
        <div
          aria-hidden
          className="bm-cta-section-bg pointer-events-none"
        />
        <motion.div
          initial={{ opacity: 0, y: 12, scale: 0.94 }}
          whileInView={{ opacity: 1, y: 0, scale: 1 }}
          viewport={{ once: true }}
          transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
          className="relative z-[1] mx-auto max-w-[560px]"
        >
          <h2
            className="font-display italic text-[clamp(2rem,4vw,3.2rem)] font-bold leading-[1.1] tracking-tight text-[var(--bm-text)]"
            style={{ marginBottom: 16 }}
          >
            Build the thing
            <br />
            that is actually true.
          </h2>
          <p className="mx-auto mb-8 text-[15px] leading-[1.65] text-[var(--bm-text2)]">
            Your first move is waiting. Free to start, and your stress-test shows its evidence.
          </p>
          <div className="flex flex-wrap justify-center gap-3">
            <Link href="/auth/login?tab=signup">
              <button
                className="bm-cta-primary inline-flex h-[46px] items-center gap-1.5 rounded-[var(--r-xl)] px-7 text-[15px] font-semibold transition-all hover:brightness-108 active:scale-95"
                style={{ background: "var(--grad-primary)", color: "#0C0C0D" }}
              >
                Start free <ArrowRight size={16} />
              </button>
            </Link>
          </div>
        </motion.div>
      </section>

      {/* Footer */}
      <footer className="py-10 px-6 text-center text-xs" style={{ borderTop: subtleSectionBorder, color: "var(--bm-text3)", background: theme === "light" ? "rgba(255,252,246,0.6)" : "rgba(9,9,10,0.6)", backdropFilter: "blur(8px)" }}>
        <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: "6px 20px", marginBottom: 16 }}>
          <a href="/founder-execution-intelligence" style={{ color: "var(--bm-text3)", textDecoration: "none" }}>Founder Execution Intelligence</a>
          <a href="/founder-drift" style={{ color: "var(--bm-text3)", textDecoration: "none" }}>Founder Drift</a>
          <a href="/execution-memory" style={{ color: "var(--bm-text3)", textDecoration: "none" }}>Execution Memory</a>
          <a href="/startup-cognitive-load" style={{ color: "var(--bm-text3)", textDecoration: "none" }}>Startup Cognitive Load</a>
        </div>
        <nav aria-label="BuildMind social media" className="mb-3 flex flex-wrap items-center justify-center gap-x-2">
          {/* Brand icon paths: Font Awesome Free 7.3.1 by Fonticons, Inc. (https://fontawesome.com), CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). */}
          {[
            ["TikTok", "https://www.tiktok.com/@buildmind_gh", "0 0 448 512", "M448.5 209.9c-44 .1-87-13.6-122.8-39.2l0 178.7c0 33.1-10.1 65.4-29 92.6s-45.6 48-76.6 59.6-64.8 13.5-96.9 5.3-60.9-25.9-82.7-50.8-35.3-56-39-88.9 2.9-66.1 18.6-95.2 40-52.7 69.6-67.7 62.9-20.5 95.7-16l0 89.9c-15-4.7-31.1-4.6-46 .4s-27.9 14.6-37 27.3-14 28.1-13.9 43.9 5.2 31 14.5 43.7 22.4 22.1 37.4 26.9 31.1 4.8 46-.1 28-14.4 37.2-27.1 14.2-28.1 14.2-43.8l0-349.4 88 0c-.1 7.4 .6 14.9 1.9 22.2 3.1 16.3 9.4 31.9 18.7 45.7s21.3 25.6 35.2 34.6c19.9 13.1 43.2 20.1 67 20.1l0 87.4z"],
            ["YouTube", "https://www.youtube.com/channel/UCWgwlSZPiwr3nNHRaJDTyNw", "0 0 576 512", "M549.7 124.1C543.5 100.4 524.9 81.8 501.4 75.5 458.9 64 288.1 64 288.1 64S117.3 64 74.7 75.5C51.2 81.8 32.7 100.4 26.4 124.1 15 167 15 256.4 15 256.4s0 89.4 11.4 132.3c6.3 23.6 24.8 41.5 48.3 47.8 42.6 11.5 213.4 11.5 213.4 11.5s170.8 0 213.4-11.5c23.5-6.3 42-24.2 48.3-47.8 11.4-42.9 11.4-132.3 11.4-132.3s0-89.4-11.4-132.3zM232.2 337.6l0-162.4 142.7 81.2-142.7 81.2z"],
            ["LinkedIn", "https://www.linkedin.com/company/buildmind-live/", "0 0 448 512", "M416 32L31.9 32C14.3 32 0 46.5 0 64.3L0 447.7C0 465.5 14.3 480 31.9 480L416 480c17.6 0 32-14.5 32-32.3l0-383.4C448 46.5 433.6 32 416 32zM135.4 416l-66.4 0 0-213.8 66.5 0 0 213.8-.1 0zM102.2 96a38.5 38.5 0 1 1 0 77 38.5 38.5 0 1 1 0-77zM384.3 416l-66.4 0 0-104c0-24.8-.5-56.7-34.5-56.7-34.6 0-39.9 27-39.9 54.9l0 105.8-66.4 0 0-213.8 63.7 0 0 29.2 .9 0c8.9-16.8 30.6-34.5 62.9-34.5 67.2 0 79.7 44.3 79.7 101.9l0 117.2z"],
            ["X", "https://x.com/BuildMind_gh", "0 0 448 512", "M357.2 48L427.8 48 273.6 224.2 455 464 313 464 201.7 318.6 74.5 464 3.8 464 168.7 275.5-5.2 48 140.4 48 240.9 180.9 357.2 48zM332.4 421.8l39.1 0-252.4-333.8-42 0 255.3 333.8z"],
          ].map(([label, href, viewBox, path]) => (
            <a
              key={label}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={label}
              title={label}
              className="inline-flex size-11 items-center justify-center rounded-md text-[var(--bm-text2)] hover:bg-[var(--bm-bg3)] hover:text-[var(--bm-text)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--bm-text2)]"
            >
              <svg aria-hidden="true" focusable="false" width="20" height="20" viewBox={viewBox} fill="currentColor">
                <path d={path} />
              </svg>
            </a>
          ))}
        </nav>
        © {new Date().getFullYear()} BuildMind. Built for founders who ship.
      </footer>

      {demoOpen && <DemoModal onClose={() => setDemoOpen(false)} />}
    </div>
  );
  }
