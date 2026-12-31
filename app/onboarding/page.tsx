"use client";

/**
 * app/onboarding/page.tsx — Onboarding v2 (Playbook §2.1)
 *
 * Screen 1: One sentence input. Nothing else.
 * Screen 2: Reflexion Strike — market gap + first task in ~15 seconds.
 * Screen 3: Identity begins. Momentum Score appears. Founder is inside the product.
 *
 * RULE: Value before explanation. The founder feels BuildMind before they understand it.
 */

import { useState, useRef, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useRouter } from "next/navigation";
import { createProjectWithRoadmap, getCurrentUser, getOnboardingStatus } from "@/lib/buildmind";
import { getActiveProjectId, setActiveProjectId } from "@/lib/api";
import { buildFirstAction, describeFirstActionBlocker, hasCompetingFirstActionConcerns, pickFirstActionConcern, readFirstAction } from "@/lib/onboarding/firstAction";
import { createClient } from "@/lib/supabase/client";
import { saveFirstStep } from "@/lib/onboarding/firstStepStore";
import { identifyUser } from "@/lib/analytics";
import { trackFunnelStep } from "@/lib/onboarding-analytics";
import { clearOnboardingOAuthDraft, loadOnboardingOAuthDraft, saveOnboardingOAuthDraft } from "@/lib/onboarding/oauthDraft";
import { firstTouch } from "@/lib/funnel/source";
import { clearTeardownDraft, readTeardownDraft } from "@/lib/break/frontDoor";
import BuildMindLoader from "@/components/BuildMindLoader";
import { BrandMark } from "@/components/layout/logo";
import { ArrowRight, Loader2, Zap } from "lucide-react";
import { Suspense } from "react";

type Screen = "identity_input" | "input" | "strike" | "founder_state" | "depth" | "stage" | "identity" | "promise" | "integrations" | "saving";

// ── IntegrationCard sub-component ────────────────────────────────────────────
function IntegrationCard({
  name, description, icon, iconBg, iconColor, status, onConnect,
}: {
  name: string;
  description: string;
  icon: string;
  iconBg: string;
  iconColor: string;
  status: "idle" | "connecting" | "connected";
  onConnect: () => void;
}) {
  return (
    <div style={{
      display: "flex", alignItems: "center", gap: 14,
      padding: "16px 18px",
      background: status === "connected" ? "rgba(92,200,138,0.05)" : VIZ.panel,
      border: `1px solid ${status === "connected" ? "rgba(92,200,138,0.25)" : VIZ.border}`,
      borderRadius: 12, transition: "all 0.2s",
    }}>
      <div style={{ width: 36, height: 36, borderRadius: 9, background: iconBg, color: iconColor,
        display: "flex", alignItems: "center", justifyContent: "center",
        fontSize: 15, fontWeight: 700, flexShrink: 0 }}>
        {icon}
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 14, fontWeight: 600, color: VIZ.text, marginBottom: 2 }}>{name}</div>
        <div style={{ fontSize: 12, color: VIZ.text3, lineHeight: 1.45 }}>{description}</div>
      </div>
      {status === "connected" ? (
        <div style={{ fontSize: 11, fontWeight: 600, color: "var(--bm-green)",
          background: "rgba(92,200,138,0.08)", border: "1px solid rgba(92,200,138,0.2)",
          borderRadius: 6, padding: "4px 10px", flexShrink: 0 }}>
          Connected ✓
        </div>
      ) : (
        <button
          onClick={onConnect}
          style={{ fontSize: 12, fontWeight: 600, color: VIZ.text2, background: VIZ.bg3,
            border: `1px solid ${VIZ.border2}`, borderRadius: 7, padding: "6px 14px",
            cursor: "pointer", fontFamily: "inherit", flexShrink: 0, whiteSpace: "nowrap",
            transition: "all 0.15s" }}>
          Connect →
        </button>
      )}
    </div>
  );
}

// ── IntegrationsScreen ────────────────────────────────────────────────────────
// ── Promise Screen — what happens in your first 7 days ────────────────────────
// Shown after the Strike result. Sets the arc so the product feels intentional.
function PromiseScreen({ onComplete, startupName, stage }: {
  onComplete: () => void;
  startupName?: string;
  stage?: string;
}) {
  const stageLabel = stage ?? "Idea";
  const days = [
    {
      day: "Today",
      color: "var(--bm-accent)",
      bg: "rgba(232,197,71,0.08)",
      bd: "rgba(232,197,71,0.2)",
      headline: "Your first calibrated task",
      sub: "Generated overnight from your startup context. Not generic advice — a specific move for your stage.",
    },
    {
      day: "Day 3",
      color: "var(--bm-teal, #4AB8B0)",
      bg: "rgba(74,184,176,0.07)",
      bd: "rgba(74,184,176,0.2)",
      headline: "Your first behavioral pattern",
      sub: "BuildMind notices what you avoid, what you execute well, and what slows you down. It tells you.",
    },
    {
      day: "Day 7",
      color: "#9B7FE8",
      bg: "rgba(155,127,232,0.07)",
      bd: "rgba(155,127,232,0.2)",
      headline: "Your first weekly synthesis",
      sub: "A behavioral report: what you shipped vs planned, your momentum trajectory, and what to fix next week.",
    },
  ];

  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -16 }}
      transition={{ duration: 0.4, ease: "easeOut" }}
      style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
        minHeight: "100dvh", padding: "clamp(20px, 5vw, 40px) clamp(16px, 5vw, 32px)", background: VIZ.bg }}
    >
      <div style={{ width: "100%", maxWidth: 480 }}>
        {/* Header */}
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.1 }}
          style={{ marginBottom: "clamp(20px, 4vw, 32px)" }}>
          <p style={{ fontFamily: "'DM Mono', monospace", fontSize: 9,
            textTransform: "uppercase" as const, letterSpacing: "0.10em",
            color: "var(--bm-text3)", marginBottom: 8 }}>
            Your execution system is ready
          </p>
          <h1 style={{ fontFamily: "'Syne', sans-serif",
            fontSize: "clamp(22px, 5vw, 30px)", fontWeight: 800,
            letterSpacing: "-0.03em", color: "var(--bm-text)", lineHeight: 1.15,
            margin: "0 0 10px" }}>
            Here&apos;s what happens next{startupName ? ` for ${startupName}` : ""}
          </h1>
          <p style={{ fontSize: 13, color: "var(--bm-text3)", lineHeight: 1.6, margin: 0 }}>
            BuildMind runs overnight. Every morning you wake up to one task — calibrated to your {stageLabel} stage and what you did yesterday.
          </p>
        </motion.div>

        {/* 7-day arc */}
        <div style={{ display: "flex", flexDirection: "column", gap: 10, marginBottom: "clamp(20px, 4vw, 28px)" }}>
          {days.map(({ day, color, bg, bd, headline, sub }, i) => (
            <motion.div key={day}
              initial={{ opacity: 0, x: -12 }} animate={{ opacity: 1, x: 0 }}
              transition={{ delay: 0.2 + i * 0.1 }}
              style={{ display: "flex", gap: 14, padding: "clamp(12px, 3vw, 16px)", borderRadius: 12,
                border: `1px solid ${bd}`, background: bg }}>
              <div style={{ flexShrink: 0, paddingTop: 2 }}>
                <span style={{ fontFamily: "'DM Mono', monospace", fontSize: 10, fontWeight: 700,
                  color, padding: "3px 8px", borderRadius: 6,
                  border: `1px solid ${bd}`, background: "rgba(0,0,0,0.2)",
                  whiteSpace: "nowrap" as const }}>
                  {day}
                </span>
              </div>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 700, color: "var(--bm-text)", marginBottom: 4 }}>
                  {headline}
                </div>
                <div style={{ fontSize: 12, color: "var(--bm-text3)", lineHeight: 1.55 }}>
                  {sub}
                </div>
              </div>
            </motion.div>
          ))}
        </div>

        {/* The compound effect line */}
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.55 }}
          style={{ padding: "clamp(12px, 3vw, 16px)", borderRadius: 12,
            border: "1px solid var(--bm-border)", background: "var(--bm-bg2)", marginBottom: "clamp(20px, 4vw, 28px)" }}>
          <p style={{ fontSize: 12, color: "var(--bm-text2)", lineHeight: 1.65, margin: 0 }}>
            <strong style={{ color: "var(--bm-text)" }}>After 30 days</strong> of daily use, BuildMind knows your avoidance patterns, your working style, your execution strengths, and your startup&apos;s survival risks — and every task it gives you is calibrated against all of that. That&apos;s not a tool. That&apos;s an unfair advantage.
          </p>
        </motion.div>

        {/* CTA */}
        <motion.button
          initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.65 }}
          onClick={onComplete}
          style={{ width: "100%", padding: "clamp(13px, 3vw, 16px) 0",
            borderRadius: 12, border: "none", background: "var(--bm-accent)",
            color: "#000", fontFamily: "'Inter', sans-serif",
            fontSize: "clamp(13px, 3vw, 15px)", fontWeight: 700,
            cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }}>
          Start day one →
        </motion.button>
        <p style={{ textAlign: "center", fontSize: 11, color: "var(--bm-text4)", marginTop: 10 }}>
          Free to start. No card required.
        </p>
      </div>
    </motion.div>
  );
}

function IntegrationsScreen({ onComplete, onBeforeConnect, error }: {
  onComplete: () => void;
  onBeforeConnect: () => boolean;
  error: string | null;
}) {
  const [notionStatus, setNotionStatus] = useState<"idle" | "connecting" | "connected">("idle");
  const [linearStatus, setLinearStatus] = useState<"idle" | "connecting" | "connected">("idle");

  // Check if we just returned from an OAuth redirect with a connected integration
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const integration = params.get("integration");
    const status = params.get("status");
    if (integration === "notion" && status === "connected") setNotionStatus("connected");
    if (integration === "linear" && status === "connected") setLinearStatus("connected");
    // Also check live integration status from server
    fetch("/api/integrations/status")
      .then(r => r.ok ? r.json() : null)
      .then((d: { notion?: boolean; linear?: boolean } | null) => {
        if (d?.notion) setNotionStatus("connected");
        if (d?.linear) setLinearStatus("connected");
      })
      .catch(() => {});
    // Clean OAuth params from URL without remounting
    if (integration) window.history.replaceState({}, "", "/onboarding");
  }, []);

  function connectNotion() {
    if (onBeforeConnect()) window.location.href = "/api/integrations/notion/connect?return=/onboarding";
  }

  function connectLinear() {
    if (onBeforeConnect()) window.location.href = "/api/integrations/linear/connect?return=/onboarding";
  }

  const anyConnected = notionStatus === "connected" || linearStatus === "connected";

  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -16 }}
      transition={{ duration: 0.4, ease: "easeOut" }}
      style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
        minHeight: "100dvh", padding: "24px", background: VIZ.bg }}
    >
      {/* Logo */}
      <div style={{ marginBottom: 40, display: "flex", alignItems: "center", gap: 10 }}>
        <BrandMark size={32} href="/" />
        <span style={{ fontWeight: 700, fontSize: 18, color: VIZ.text, letterSpacing: "-0.02em" }}>BuildMind</span>
      </div>

      <div style={{ width: "100%", maxWidth: 480 }}>
        <motion.h2 initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }}
          style={{ fontSize: "clamp(22px, 4vw, 30px)", fontWeight: 800, color: VIZ.text,
            letterSpacing: "-0.03em", lineHeight: 1.2, margin: "0 0 10px", textAlign: "center" }}>
          Connect your tools (optional)
        </motion.h2>
        <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.2 }}
          style={{ fontSize: 14, color: VIZ.text2, lineHeight: 1.6, textAlign: "center", margin: "0 0 32px" }}>
          Optional. If you connect Notion or Linear, your daily action comes from your real backlog. If you do not, it comes from your project details and your stress-test results instead. You can connect later in Settings.
        </motion.p>

        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.25 }}
          style={{ display: "flex", flexDirection: "column", gap: 10, marginBottom: 24 }}>
          <IntegrationCard
            name="Notion" description="Pull tasks and pages from your Notion workspace into daily actions."
            icon="N" iconBg="#191919" iconColor="#fff"
            status={notionStatus} onConnect={connectNotion} />
          <IntegrationCard
            name="Linear" description="Surface open Linear issues directly into your daily execution focus."
            icon="L" iconBg="#5E6AD2" iconColor="#fff"
            status={linearStatus} onConnect={connectLinear} />
        </motion.div>

        {error && <p role="alert" style={{ color: "var(--bm-text)", fontSize: 13, margin: "8px 0" }}>{error}</p>}
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.35 }}
          style={{ display: "flex", flexDirection: "column", gap: 8, alignItems: "center" }}>
          <button onClick={onComplete} style={{
            width: "100%", padding: "14px 0", borderRadius: 10, border: "none",
            background: anyConnected ? VIZ.grad : VIZ.bg3,
            color: anyConnected ? "#fff" : VIZ.text2,
            fontSize: 15, fontWeight: 600, cursor: "pointer", fontFamily: "inherit", transition: "all 0.2s",
          }}>
            {anyConnected ? "Continue with connected tools →" : "Continue →"}
          </button>
          <button onClick={onComplete} style={{
            background: "none", border: "none", color: VIZ.text3,
            fontSize: 12, cursor: "pointer", fontFamily: "inherit", padding: "4px 0",
          }}>
            Skip for now. I&apos;ll connect later in Settings
          </button>
        </motion.div>
      </div>
    </motion.div>
  );
}

// ── Depth screen answers ──────────────────────────────────────────────────────
interface DepthAnswers {
  avoidance: string;
  revenueModel: string;
  targetUsers: string;
}

interface StrikeResult {
  marketGap: string;
  firstTask: string;
  rationale: string;
  /** True when the AI call failed and this is the stock answer. */
  generic?: boolean;
}

// ── Shared visual tokens ──────────────────────────────────────────────────────
const VIZ = {
  bg: "var(--bm-bg)",
  text: "var(--bm-text)",
  text2: "var(--bm-text2)",
  text3: "var(--bm-text3)",
  text4: "var(--bm-text4)",
  accent: "var(--bm-accent)",
  panel: "var(--bm-bg2)",
  bg3: "var(--bm-bg3)",
  border: "var(--bm-border)",
  border2: "var(--bm-border2)",
  grad: "var(--grad-primary)",
};

// ── Onboarding shell — logo mark + progress dots ──────────────────────────────
const STEP_LABELS = ["Identity", "Startup", "Founder State", "Analysis", "First Task"];

function OnboardingShell({
  step,
  children,
  maxWidth = 520,
}: {
  step: number; // 0-indexed (0–4)
  children: React.ReactNode;
  maxWidth?: number;
}) {
  return (
    <div style={{
      minHeight: "100dvh",
      background: "var(--bm-bg)",
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      justifyContent: "flex-start",
      padding: "32px 24px 48px",
    }}>
      {/* Logo mark */}
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 36 }}>
        <BrandMark size={28} href="/" />
        <span style={{
          fontFamily: "'Syne', sans-serif",
          fontWeight: 700,
          fontSize: 16,
          letterSpacing: "-0.025em",
          color: "var(--bm-text)",
        }}>
          BuildMind
        </span>
      </div>

      {/* Progress dots */}
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 32 }}>
        {STEP_LABELS.map((label, i) => (
          <div key={i} style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <div style={{
              width: i === step ? 10 : 6,
              height: i === step ? 10 : 6,
              borderRadius: "50%",
              background: i < step
                ? "var(--bm-text3)"
                : i === step
                ? "var(--bm-accent)"
                : "var(--bm-border2)",
              transform: i === step ? "scale(1.4)" : "scale(1)",
              transition: "all 0.2s",
            }} />
            {i < STEP_LABELS.length - 1 && (
              <div style={{
                width: 16,
                height: 1,
                background: i < step ? "var(--bm-border2)" : "var(--bm-border)",
              }} />
            )}
          </div>
        ))}
        <span style={{
          fontFamily: "'DM Mono', monospace",
          fontSize: 10,
          color: "var(--bm-text3)",
          marginLeft: 8,
          letterSpacing: "0.04em",
        }}>
          {STEP_LABELS[step]} · {step + 1} of 5
        </span>
      </div>

      {/* Content */}
      <div style={{ width: "100%", maxWidth }}>
        {children}
      </div>
    </div>
  );
}

// ── Step 1 — Identity (first name + startup name) ───────────────────────────
function IdentityInputScreen({
  onSubmit, error,
}: {
  onSubmit: (firstName: string, startupName: string) => void;
  error?: string | null;
}) {
  const [firstName, setFirstName] = useState("");
  const [startupName, setStartupName] = useState("");

  const canContinue = firstName.trim().length > 0 && startupName.trim().length > 0;

  return (
    <OnboardingShell step={0}>
      {error && <p role="alert" style={{ color: "var(--bm-text)", fontSize: 13 }}>{error}</p>}
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -12 }}
        transition={{ duration: 0.3 }}
      >
        <p style={{
          fontFamily: "'DM Mono', monospace",
          fontSize: 9,
          textTransform: "uppercase" as const,
          letterSpacing: "0.10em",
          color: "var(--bm-text3)",
          marginBottom: 10,
        }}>Welcome</p>
        <h1 style={{
          fontFamily: "'Syne', sans-serif",
          fontSize: 26,
          fontWeight: 700,
          letterSpacing: "-0.025em",
          color: "var(--bm-text)",
          lineHeight: 1.2,
          marginBottom: 8,
        }}>
          Tell us who you <em style={{ fontStyle: "normal", color: "var(--bm-accent)" }}>are</em>
        </h1>
        <p style={{
          fontFamily: "'Inter', sans-serif",
          fontSize: 12.5,
          color: "var(--bm-text2)",
          lineHeight: 1.6,
          marginBottom: 28,
        }}>
          Two quick things. You&apos;ll get one small task a day, and BuildMind helps you do it.
        </p>

        <div style={{ display: "flex", flexDirection: "column", gap: 12, marginBottom: 24 }}>
          <div>
            <label style={{
              fontFamily: "'DM Mono', monospace",
              fontSize: 9,
              textTransform: "uppercase" as const,
              letterSpacing: "0.08em",
              color: "var(--bm-text3)",
              display: "block",
              marginBottom: 6,
            }}>
              Your first name
            </label>
            <input
              value={firstName}
              onChange={e => setFirstName(e.target.value)}
              placeholder="e.g. Kwame"
              onKeyDown={e => { if (e.key === "Enter" && canContinue) onSubmit(firstName.trim(), startupName.trim()); }}
              style={{
                width: "100%",
                padding: "11px 14px",
                background: "var(--bm-bg2)",
                border: "1px solid var(--bm-border2)",
                borderRadius: "var(--r-lg)",
                fontSize: 14,
                color: "var(--bm-text)",
                fontFamily: "'Inter', sans-serif",
                outline: "none",
                boxSizing: "border-box" as const,
              }}
              onFocus={e => { e.target.style.borderColor = "var(--bm-accent-bd)"; }}
              onBlur={e => { e.target.style.borderColor = "var(--bm-border2)"; }}
            />
          </div>
          <div>
            <label style={{
              fontFamily: "'DM Mono', monospace",
              fontSize: 9,
              textTransform: "uppercase" as const,
              letterSpacing: "0.08em",
              color: "var(--bm-text3)",
              display: "block",
              marginBottom: 6,
            }}>
              Your startup name
            </label>
            <input
              value={startupName}
              onChange={e => setStartupName(e.target.value)}
              placeholder="e.g. BuildMind"
              onKeyDown={e => { if (e.key === "Enter" && canContinue) onSubmit(firstName.trim(), startupName.trim()); }}
              style={{
                width: "100%",
                padding: "11px 14px",
                background: "var(--bm-bg2)",
                border: "1px solid var(--bm-border2)",
                borderRadius: "var(--r-lg)",
                fontSize: 14,
                color: "var(--bm-text)",
                fontFamily: "'Inter', sans-serif",
                outline: "none",
                boxSizing: "border-box" as const,
              }}
              onFocus={e => { e.target.style.borderColor = "var(--bm-accent-bd)"; }}
              onBlur={e => { e.target.style.borderColor = "var(--bm-border2)"; }}
            />
          </div>
        </div>

        {/* No skip here: the two fields are the least BuildMind needs to build a first task. */}
        <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center" }}>
          <button
            onClick={() => canContinue && onSubmit(firstName.trim(), startupName.trim())}
            disabled={!canContinue}
            style={{
              padding: "11px 24px",
              background: canContinue ? "var(--bm-accent)" : "var(--bm-bg3)",
              border: "none",
              borderRadius: "var(--r-lg)",
              color: canContinue ? "var(--bm-text-inv)" : "var(--bm-text3)",
              fontSize: 13,
              fontWeight: 500,
              cursor: canContinue ? "pointer" : "not-allowed",
              fontFamily: "'Inter', sans-serif",
              display: "flex",
              alignItems: "center",
              gap: 6,
              transition: "all 0.15s",
            }}
          >
            Continue <ArrowRight size={13} />
          </button>
        </div>
        {/* Direct property access so Next inlines the flag in the client bundle. Off: nothing renders. */}
        {process.env.NEXT_PUBLIC_DISCOVERY_ENABLED === "1" && (
          <p style={{ marginTop: 16, fontSize: 13, color: "var(--bm-text3)" }}>
            No company yet? <a href="/discover" style={{ color: "var(--bm-accent)" }}>Explore a problem first</a>. It does not create a project.
          </p>
        )}
      </motion.div>
    </OnboardingShell>
  );
}

// ── Step 3 — Founder State (what's worrying you) ─────────────────────────────
const WORRY_CHIPS = [
  "I need customers",
  "Production costs are too high",
  "I don't have the tools or help I need",
  "No budget for this",
  "Too little time",
  "Not finishing things fast enough",
  "A competitor is ahead of me",
  "Avoiding talking to customers",
  "Don't know if people want this",
  "Running out of money",
  "Problems with my partner",
  "Feeling exhausted",
  "Too many things at once",
];

type FounderStateNext = "start" | "integrations" | "analysis";

function FounderStateScreen({
  onSubmit,
  onBack,
  initialWorries,
  initialNote,
  error,
}: {
  onSubmit: (worries: string[], note: string, next: FounderStateNext) => void;
  onBack: () => void;
  initialWorries: string[];
  initialNote: string;
  error: string | null;
}) {
  const [selected, setSelected] = useState<string[]>(initialWorries);
  const [note, setNote] = useState(initialNote);
  const competingGoals = hasCompetingFirstActionConcerns(selected);
  const firstConcern = pickFirstActionConcern(selected);
  const firstTool = firstConcern && { customers: "Find Customers", experiment: "Experiments", competition: "Break My Startup", resources: "Work" }[firstConcern.kind];
  const readyToStart = Boolean(firstTool || competingGoals);

  function toggle(chip: string) {
    setSelected(prev =>
      prev.includes(chip) ? prev.filter(c => c !== chip) : [...prev, chip]
    );
  }

  return (
    <OnboardingShell step={2} maxWidth={560}>
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -12 }}
        transition={{ duration: 0.3 }}
      >
        {error && <p role="alert" style={{ color: "var(--bm-text)", fontSize: 13 }}>{error}</p>}
        <p style={{
          fontFamily: "'DM Mono', monospace",
          fontSize: 9,
          textTransform: "uppercase" as const,
          letterSpacing: "0.10em",
          color: "var(--bm-text3)",
          marginBottom: 10,
        }}>Founder state</p>
        <h1 style={{
          fontFamily: "'Syne', sans-serif",
          fontSize: 26,
          fontWeight: 700,
          letterSpacing: "-0.025em",
          color: "var(--bm-text)",
          lineHeight: 1.2,
          marginBottom: 8,
        }}>
          What&apos;s actually <em style={{ fontStyle: "normal", color: "var(--bm-accent)" }}>worrying</em> you?
        </h1>
        <p style={{
          fontFamily: "'Inter', sans-serif",
          fontSize: 12.5,
          color: "var(--bm-text2)",
          lineHeight: 1.6,
          marginBottom: 22,
        }}>
          Not a trick question. BuildMind uses this to pick tasks that fit you.
        </p>

        {/* Multi-select worry chips */}
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 18 }}>
          {WORRY_CHIPS.map(chip => {
            const active = selected.includes(chip);
            return (
              <button
                key={chip}
                onClick={() => toggle(chip)}
                aria-pressed={active}
                style={{
                  padding: "8px 14px",
                  border: `1px solid ${active ? "var(--bm-accent-bd)" : "var(--bm-border2)"}`,
                  borderRadius: "var(--r-lg)",
                  background: active ? "var(--bm-accent-dim)" : "var(--bm-bg2)",
                  color: active ? "var(--bm-accent)" : "var(--bm-text2)",
                  fontSize: 12.5,
                  fontFamily: "'Inter', sans-serif",
                  cursor: "pointer",
                  transition: "all 0.12s",
                  fontWeight: active ? 500 : 400,
                }}
              >
                {chip}
              </button>
            );
          })}
        </div>

        {competingGoals && (
          <p style={{ color: "var(--bm-text2)", fontSize: 13, margin: "0 0 14px" }}>
            Pick one main goal for a focused start, or continue without choosing one.
          </p>
        )}

        {/* Optional text */}
        <label style={{
          fontFamily: "'DM Mono', monospace",
          fontSize: 9,
          textTransform: "uppercase" as const,
          letterSpacing: "0.08em",
          color: "var(--bm-text3)",
          display: "block",
          marginBottom: 6,
        }}>
          Anything specific to add? <span style={{ textTransform: "none", fontSize: 10 }}>(optional)</span>
        </label>
        <textarea
          value={note}
          onChange={e => setNote(e.target.value)}
          rows={2}
          placeholder="The thing keeping you up at night..."
          style={{
            width: "100%",
            padding: "11px 14px",
            background: "var(--bm-bg2)",
            border: "1px solid var(--bm-border2)",
            borderRadius: "var(--r-lg)",
            fontSize: 13,
            color: "var(--bm-text)",
            fontFamily: "'Inter', sans-serif",
            outline: "none",
            resize: "none",
            boxSizing: "border-box" as const,
            lineHeight: 1.5,
            marginBottom: 20,
          }}
          onFocus={e => { e.target.style.borderColor = "var(--bm-accent-bd)"; }}
          onBlur={e => { e.target.style.borderColor = "var(--bm-border2)"; }}
        />

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <button onClick={onBack} style={{
            background: "none",
            border: "1px solid var(--bm-border)",
            borderRadius: "var(--r-lg)",
            color: "var(--bm-text2)",
            fontSize: 12,
            cursor: "pointer",
            fontFamily: "'Inter', sans-serif",
            padding: "10px 18px",
          }}>
            ← Back
          </button>
          <button
            onClick={() => onSubmit(selected, note, readyToStart ? "start" : "analysis")}
            style={{
              padding: "11px 20px",
              background: "var(--bm-accent)",
              border: "none",
              borderRadius: "var(--r-lg)",
              color: "var(--bm-text-inv)",
              fontSize: 13,
              fontWeight: 500,
              cursor: "pointer",
              fontFamily: "'Inter', sans-serif",
              display: "flex",
              alignItems: "center",
              gap: 6,
            }}
          >
            {firstTool ? `Start with ${firstTool}` : competingGoals ? "Start with Today" : "Run Break My Startup"} <ArrowRight size={13} />
          </button>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "flex-end", gap: "8px 16px", marginTop: 14 }}>
          {!readyToStart && (
            <button type="button" onClick={() => onSubmit(selected, note, "start")} style={{
              background: "none", border: "none", color: "var(--bm-text2)", fontSize: 12,
              cursor: "pointer", fontFamily: "inherit", padding: "8px 0", textDecoration: "underline",
            }}>Start with Today instead</button>
          )}
          <button type="button" onClick={() => onSubmit(selected, note, "integrations")} style={{
            background: "none", border: "none", color: "var(--bm-text2)", fontSize: 12,
            cursor: "pointer", fontFamily: "inherit", padding: "8px 0", textDecoration: "underline",
          }}>Connect tools first (optional)</button>
        </div>
        <p style={{ color: "var(--bm-text3)", fontSize: 12, marginTop: 8, textAlign: "right" }}>
          You can connect Notion or Linear later in Settings.
        </p>
      </motion.div>
    </OnboardingShell>
  );
}

// ── Screen 2 — Startup description + stage chips ─────────────────────────────
const STAGE_CHIPS = [
  "Just an idea",
  "Building the first version",
  "Launched, no sales yet",
  "First paying customers",
  "Growing, finding what works",
];

function InputScreen({ initialIdea, onSubmit, onBack }: { initialIdea: string; onSubmit: (idea: string, stage: string) => void; onBack?: () => void }) {
  const [idea, setIdea] = useState(initialIdea);
  const [stage, setStage] = useState("");
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => { inputRef.current?.focus(); }, []);

  const canContinue = idea.trim().length > 0 && stage.length > 0 && !loading;

  const handleSubmit = () => {
    if (!canContinue) return;
    setLoading(true);
    onSubmit(idea.trim(), stage);
  };

  return (
    <OnboardingShell step={1} maxWidth={560}>
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -16 }}
        transition={{ duration: 0.4, ease: "easeOut" }}
      >
        <p style={{
          fontFamily: "'DM Mono', monospace", fontSize: 9,
          textTransform: "uppercase" as const, letterSpacing: "0.10em",
          color: "var(--bm-text3)", marginBottom: 10,
        }}>Your startup</p>
        <h1 style={{
          fontFamily: "'Syne', sans-serif", fontSize: 26, fontWeight: 700,
          letterSpacing: "-0.025em", color: "var(--bm-text)", lineHeight: 1.2, marginBottom: 8,
        }}>
          Describe what you&apos;re <em style={{ fontStyle: "normal", color: "var(--bm-accent)" }}>building</em>
        </h1>
        <p style={{
          fontFamily: "'Inter', sans-serif", fontSize: 12.5,
          color: "var(--bm-text2)", lineHeight: 1.6, marginBottom: 20,
        }}>
          Be honest, not polished. The more real this is, the better BuildMind works.
        </p>

        <label style={{
          fontFamily: "'DM Mono', monospace", fontSize: 9,
          textTransform: "uppercase" as const, letterSpacing: "0.08em",
          color: "var(--bm-text3)", display: "block", marginBottom: 6,
        }}>
          What does it do, and who is it for?
        </label>
        <textarea
          ref={inputRef}
          value={idea}
          onChange={e => setIdea(e.target.value)}
          placeholder="e.g. I'm building a tool that helps African SMEs manage compliance without lawyers."
          rows={3}
          style={{
            width: "100%", padding: "12px 14px", fontSize: 13.5,
            fontFamily: "'Inter', sans-serif", color: "var(--bm-text)",
            background: "var(--bm-bg2)", border: "1px solid var(--bm-border2)",
            borderRadius: "var(--r-lg)", outline: "none", resize: "none",
            lineHeight: 1.6, boxSizing: "border-box" as const,
            transition: "border-color 0.15s", marginBottom: 4,
          }}
          onFocus={e => { e.target.style.borderColor = "var(--bm-accent-bd)"; }}
          onBlur={e => { e.target.style.borderColor = "var(--bm-border2)"; }}
        />
        <p style={{
          fontFamily: "'DM Mono', monospace", fontSize: 9,
          color: "var(--bm-text4)", marginBottom: 20, letterSpacing: "0.04em",
        }}>
          No jargon. Write it like you&apos;d explain it to a friend.
        </p>

        <label style={{
          fontFamily: "'DM Mono', monospace", fontSize: 9,
          textTransform: "uppercase" as const, letterSpacing: "0.08em",
          color: "var(--bm-text3)", display: "block", marginBottom: 8,
        }}>
          Where are you right now?
        </label>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 24 }}>
          {STAGE_CHIPS.map(chip => {
            const active = stage === chip;
            return (
              <button
                key={chip}
                onClick={() => setStage(chip)}
                style={{
                  padding: "8px 14px",
                  border: `1px solid ${active ? "var(--bm-accent-bd)" : "var(--bm-border2)"}`,
                  borderRadius: "var(--r-lg)",
                  background: active ? "var(--bm-accent-dim)" : "var(--bm-bg2)",
                  color: active ? "var(--bm-accent)" : "var(--bm-text2)",
                  fontFamily: "'Inter', sans-serif", fontSize: 12.5,
                  cursor: "pointer", transition: "all 0.12s",
                  fontWeight: active ? 500 : 400,
                }}
              >
                {chip}
              </button>
            );
          })}
        </div>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <button
            onClick={onBack}
            style={{
              background: "none", border: "1px solid var(--bm-border)",
              borderRadius: "var(--r-lg)", color: "var(--bm-text2)", fontSize: 12,
              cursor: "pointer", fontFamily: "'Inter', sans-serif", padding: "10px 18px",
            }}
          >
            ← Back
          </button>
          <button
            onClick={handleSubmit}
            disabled={!canContinue}
            style={{
              padding: "11px 24px",
              background: canContinue ? "var(--bm-accent)" : "var(--bm-bg3)",
              border: "none", borderRadius: "var(--r-lg)",
              color: canContinue ? "var(--bm-text-inv)" : "var(--bm-text3)",
              fontFamily: "'Inter', sans-serif", fontSize: 13, fontWeight: 500,
              cursor: canContinue ? "pointer" : "not-allowed",
              display: "flex", alignItems: "center", gap: 6, transition: "all 0.15s",
            }}
          >
            {loading
              ? <><Loader2 size={14} style={{ animation: "spin 1s linear infinite" }} /> Analysing…</>
              : <>Continue <ArrowRight size={13} /></>
            }
          </button>
        </div>
        <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
      </motion.div>
    </OnboardingShell>
  );
}

// ── Step 4 — Break My Startup Result ─────────────────────────────────────────
function StrikeScreen({ idea, result, onContinue, onBack }: { 
  idea: string; 
  result: StrikeResult; 
  onContinue: () => void;
  onBack?: () => void;
}) {
  const attackCards = [
    {
      role: "The gap",
      roleColor: "var(--bm-red)",
      roleBg: "var(--bm-red-dim)",
      roleBd: "var(--bm-red-bd)",
      content: result.marketGap,
    },
    {
      role: "Your first move",
      roleColor: "var(--bm-accent)",
      roleBg: "var(--bm-accent-dim)",
      roleBd: "var(--bm-accent-bd)",
      content: result.firstTask,
    },
    {
      role: "Why this first",
      roleColor: "var(--bm-blue)",
      roleBg: "var(--bm-blue-dim)",
      roleBd: "var(--bm-blue-bd)",
      content: result.rationale,

    },
  ].filter((c) => c.content);

  return (
    <OnboardingShell step={3} maxWidth={560}>
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -16 }}
        transition={{ duration: 0.4 }}
      >
        {/* Header */}
        <p style={{
          fontFamily: "'DM Mono', monospace", fontSize: 9,
          textTransform: "uppercase" as const, letterSpacing: "0.10em",
          color: "var(--bm-text3)", marginBottom: 10,
        }}>Break My Startup · Live result</p>
        <h1 style={{
          fontFamily: "'Syne', sans-serif", fontSize: 26, fontWeight: 700,
          letterSpacing: "-0.025em", color: "var(--bm-text)", lineHeight: 1.2, marginBottom: 8,
        }}>
          Your gap, and your <em style={{ fontStyle: "normal", color: "var(--bm-accent)" }}>first move</em>
        </h1>
        <p style={{
          fontFamily: "'Inter', sans-serif", fontSize: 12.5,
          color: "var(--bm-text2)", lineHeight: 1.55, marginBottom: 22,
        }}>
          The gap nobody has claimed yet, and the one thing to do about it today.
        </p>

        {result.generic && (
          <p style={{ fontFamily: "'DM Mono', monospace", fontSize: 9, color: "var(--bm-text4)", letterSpacing: "0.05em", marginBottom: 16 }}>
            A general first read. Your first real task will be sharper.
          </p>
        )}

        {/* Attack cards */}
        <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 16 }}>
          {attackCards.map(({ role, roleColor, roleBg, roleBd, content: cardContent }, i) => (
            <motion.div
              key={role}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.1 + i * 0.12 }}
              style={{
                border: "1px solid var(--bm-border)",
                borderRadius: "var(--r-lg)",
                overflow: "hidden",
              }}
            >
              <div style={{
                background: "var(--bm-bg3)",
                borderBottom: "1px solid var(--bm-border)",
                padding: "9px 13px",
                display: "flex",
                alignItems: "center",
                gap: 8,
              }}>
                <span style={{
                  fontFamily: "'DM Mono', monospace",
                  fontSize: 9,
                  textTransform: "uppercase" as const,
                  letterSpacing: "0.08em",
                  color: roleColor,
                  padding: "2px 6px",
                  background: roleBg,
                  border: `1px solid ${roleBd}`,
                  borderRadius: "var(--r-sm)",
                }}>
                  {role}
                </span>
              </div>
              <div style={{ padding: "12px 13px" }}>
                <p style={{
                  fontFamily: "'Inter', sans-serif",
                  fontSize: 12.5,
                  color: "var(--bm-text2)",
                  lineHeight: 1.55,
                  margin: 0,
                }}>
                  {cardContent}
                </p>
              </div>
            </motion.div>
          ))}
        </div>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <button
            onClick={onBack}
            style={{
              background: "none", border: "1px solid var(--bm-border)",
              borderRadius: "var(--r-lg)", color: "var(--bm-text2)", fontSize: 12,
              cursor: "pointer", fontFamily: "'Inter', sans-serif", padding: "10px 18px",
            }}
          >
            ← Back
          </button>
          <button
            onClick={onContinue}
            style={{
              padding: "11px 20px",
              background: "var(--bm-accent)", border: "none",
              borderRadius: "var(--r-lg)", color: "var(--bm-text-inv)",
              fontFamily: "'Inter', sans-serif", fontSize: 13, fontWeight: 500,
              cursor: "pointer", display: "flex", alignItems: "center", gap: 6,
            }}
          >
            See your first task <ArrowRight size={13} />
          </button>
        </div>
      </motion.div>
    </OnboardingShell>
  );
}

// ── Screen 3 — Richer Depth (Product Improvement #6) ─────────────────────────
// Conversational 3-question screen. Feels like a chat, not a form.
// All questions optional — skippable — but "30 points" nudge encourages completion.
function DepthScreen({ onComplete }: { onComplete: (answers: DepthAnswers) => void }) {
  const [avoidance,    setAvoidance]    = useState("");
  const [revenueModel, setRevenueModel] = useState("");
  const [targetUsers,  setTargetUsers]  = useState("");
  const [step,         setStep]         = useState<0|1|2>(0);
  // Whoever it is for decides the first task, so a blank answer gets one gentle second ask before moving on.
  const [nudged,       setNudged]       = useState(false);

  const questions = [
    {
      emoji:       "🚫",
      heading:     "What kind of work do you keep putting off?",
      sub:         "Sales calls? Writing? Talking to users? Be honest — AI uses this to call you out.",
      placeholder: "I avoid…",
      value:       avoidance,
      onChange:    setAvoidance,
    },
    {
      emoji:       "💰",
      heading:     "How do you plan to charge?",
      sub:         "Subscription, one-time, usage-based, freemium, B2B deals? Even \"not sure yet\" is useful.",
      placeholder: "We'll charge by…",
      value:       revenueModel,
      onChange:    setRevenueModel,
    },
    {
      emoji:       "🎯",
      heading:     "Who exactly are you building this for?",
      sub:         "Job title, frustration, situation. The more specific, the better your AI advice.",
      placeholder: "Founders who are…",
      value:       targetUsers,
      onChange:    setTargetUsers,
    },
  ] as const;

  const q = questions[step];
  const totalFilled = [avoidance, revenueModel, targetUsers].filter(s => s.trim()).length;
  const pointsUnlocked = totalFilled * 10; // rough nudge: each answer = 10 quality pts

  const handleNext = () => {
    if (step < 2) { setStep((step + 1) as 1 | 2); return; }
    if (!targetUsers.trim() && !nudged) { setNudged(true); return; }
    onComplete({ avoidance, revenueModel, targetUsers });
  };

  const handleSkip = handleNext;

  return (
    <motion.div
      key={`depth-${step}`}
      initial={{ opacity: 0, y: 18 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -18 }}
      transition={{ duration: 0.35, ease: "easeOut" }}
      style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", minHeight: "100dvh", padding: "24px", background: VIZ.bg }}
    >
      {/* Progress dots */}
      <div style={{ display: "flex", gap: 6, marginBottom: 40 }}>
        {[0,1,2].map(i => (
          <div key={i} style={{
            width: i === step ? 20 : 6, height: 6, borderRadius: 3,
            background: i <= step ? VIZ.accent : "var(--bm-border2)",
            transition: "all 0.3s",
          }} />
        ))}
      </div>

      <div style={{ width: "100%", maxWidth: 520 }}>
        {/* Quality nudge */}
        {pointsUnlocked > 0 && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            style={{
              marginBottom: 20, padding: "8px 14px",
              background: "rgba(16,185,129,0.08)", border: "1px solid rgba(16,185,129,0.2)",
              borderRadius: 8, fontSize: 12, color: "#10b981",
              display: "flex", alignItems: "center", gap: 6,
            }}
          >
            <Zap size={11} /> AI advice quality +{pointsUnlocked} points so far
          </motion.div>
        )}
        {pointsUnlocked === 0 && step === 0 && (
          <div style={{ marginBottom: 20, padding: "8px 14px", background: "var(--bm-border)", border: "1px solid var(--bm-border)", borderRadius: 8, fontSize: 12, color: VIZ.text3 }}>
            <Zap size={11} style={{ display: "inline", marginRight: 5 }} />
            These 3 questions improve your AI advice quality by up to 30 points
          </div>
        )}

        <div style={{ fontSize: 32, marginBottom: 14 }}>{q.emoji}</div>

        <h2 style={{ fontSize: 22, fontWeight: 800, color: VIZ.text, letterSpacing: "-0.03em", margin: "0 0 8px", lineHeight: 1.25 }}>
          {q.heading}
        </h2>
        <p style={{ fontSize: 13, color: VIZ.text3, margin: "0 0 24px", lineHeight: 1.5 }}>{q.sub}</p>

        <input
          value={q.value}
          onChange={e => q.onChange(e.target.value.slice(0, 80))}
          placeholder={q.placeholder}
          maxLength={80}
          autoFocus
          onKeyDown={e => { if (e.key === "Enter") handleNext(); }}
          style={{
            width: "100%", background: VIZ.panel, border: `1px solid ${VIZ.border}`,
            borderRadius: 10, padding: "14px 16px", fontSize: 16, color: VIZ.text,
            outline: "none", fontFamily: "inherit", boxSizing: "border-box",
            transition: "border-color 0.15s",
          }}
          onFocus={e => { e.target.style.borderColor = VIZ.accent; }}
          onBlur={e => { e.target.style.borderColor = VIZ.border; }}
        />
        <div style={{ fontSize: 11, color: "var(--bm-border3)", textAlign: "right", marginTop: 4 }}>
          {q.value.length}/80
        </div>
        {step === 2 && nudged && !targetUsers.trim() && (
          <p role="note" style={{ fontSize: 13, color: VIZ.text3, margin: "8px 0 0", lineHeight: 1.5 }}>
            Even a guess is fine. Your first task is about real people, so it needs to know who. For example: "small restaurant owners in Accra." You can change it later.
          </p>
        )}

        <div style={{ display: "flex", gap: 10, marginTop: 20 }}>
          <motion.button
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.97 }}
            onClick={handleNext}
            style={{
              flex: 1, padding: "13px 20px", background: VIZ.grad, color: "#fff",
              border: "none", borderRadius: 10, fontSize: 14, fontWeight: 600,
              cursor: "pointer", fontFamily: "inherit",
              display: "flex", alignItems: "center", justifyContent: "center", gap: 7,
            }}
          >
            {step < 2 ? "Next →" : "Start building →"}
          </motion.button>
          <button
            onClick={handleSkip}
            style={{
              padding: "13px 16px", background: "transparent", color: VIZ.text3,
              border: `1px solid ${VIZ.border}`, borderRadius: 10, fontSize: 13,
              cursor: "pointer", fontFamily: "inherit",
            }}
          >
            Skip
          </button>
        </div>
      </div>
    </motion.div>
  );
}

const STAGE_OPTIONS: {
  value: string;
  emoji: string;
  label: string;
  sub: string;
}[] = [
  {
    value: "Idea",
    emoji: "💡",
    label: "Idea",
    sub: "I have an idea and haven't talked to the people it's for yet.",
  },
  {
    value: "Validation",
    emoji: "🧪",
    label: "Validation",
    sub: "I'm talking to people who might use it, to find out if the problem is real.",
  },
  {
    value: "MVP",
    emoji: "🛠️",
    label: "MVP / Prototype",
    sub: "I'm building it, or it's built but few or no outside people have used it yet.",
  },
  {
    value: "Launch",
    emoji: "🚀",
    label: "Launched",
    sub: "It's live and I'm working on getting my first real users.",
  },
  {
    value: "Growth",
    emoji: "📈",
    label: "Growth",
    sub: "I already have users and I'm working on getting more.",
  },
  {
    value: "Revenue",
    emoji: "💰",
    label: "Revenue / Scale",
    sub: "People are paying me and I'm working on keeping them.",
  },
];

function StageScreen({ onComplete }: { onComplete: (stage: string) => void }) {
  const [selected, setSelected] = useState<string | null>(null);

  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -16 }}
      transition={{ duration: 0.35, ease: "easeOut" }}
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        minHeight: "100dvh",
        padding: "24px",
        background: VIZ.bg,
      }}
    >
      <div style={{ width: "100%", maxWidth: 520 }}>
        <div style={{ marginBottom: 28, textAlign: "center" }}>
          <h2
            style={{
              fontSize: "clamp(22px, 4vw, 30px)",
              fontWeight: 800,
              color: VIZ.text,
              letterSpacing: "-0.03em",
              lineHeight: 1.2,
              margin: "0 0 10px",
            }}
          >
            Where are you right now?
          </h2>
          <p
            style={{
              fontSize: 13,
              color: VIZ.text3,
              lineHeight: 1.5,
              margin: 0,
            }}
          >
            Be honest - BuildMind fits everything to where you really are.
            <br />
            You can change this later.
          </p>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 9, marginBottom: 22 }}>
          {STAGE_OPTIONS.map((opt) => {
            const isSelected = selected === opt.value;
            return (
              <motion.button
                key={opt.value}
                onClick={() => setSelected(opt.value)}
                whileHover={{ scale: 1.01 }}
                whileTap={{ scale: 0.98 }}
                style={{
                  display: "flex",
                  alignItems: "flex-start",
                  gap: 14,
                  padding: "14px 16px",
                  borderRadius: 12,
                  border: `1px solid ${isSelected ? VIZ.accent : VIZ.border}`,
                  background: isSelected
                    ? `color-mix(in srgb, ${VIZ.accent} 8%, ${VIZ.panel})`
                    : VIZ.panel,
                  cursor: "pointer",
                  fontFamily: "inherit",
                  textAlign: "left",
                  transition: "all 0.15s",
                  width: "100%",
                }}
              >
                <span style={{ fontSize: 22, lineHeight: 1, flexShrink: 0, marginTop: 1 }}>
                  {opt.emoji}
                </span>
                <div>
                  <div
                    style={{
                      fontSize: 14,
                      fontWeight: 700,
                      color: isSelected ? VIZ.accent : VIZ.text,
                      marginBottom: 3,
                      letterSpacing: "-0.01em",
                    }}
                  >
                    {opt.label}
                  </div>
                  <div
                    style={{
                      fontSize: 12,
                      color: VIZ.text3,
                      lineHeight: 1.45,
                    }}
                  >
                    {opt.sub}
                  </div>
                </div>
                <div
                  style={{
                    marginLeft: "auto",
                    width: 18,
                    height: 18,
                    borderRadius: "50%",
                    flexShrink: 0,
                    border: `2px solid ${isSelected ? VIZ.accent : VIZ.border}`,
                    background: isSelected ? VIZ.accent : "transparent",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    transition: "all 0.15s",
                    marginTop: 2,
                  }}
                >
                  {isSelected && (
                    <div
                      style={{
                        width: 6,
                        height: 6,
                        borderRadius: "50%",
                        background: "#fff",
                      }}
                    />
                  )}
                </div>
              </motion.button>
            );
          })}
        </div>

        <motion.button
          onClick={() => {
            if (selected) onComplete(selected);
          }}
          disabled={!selected}
          whileHover={selected ? { scale: 1.02 } : {}}
          whileTap={selected ? { scale: 0.98 } : {}}
          style={{
            width: "100%",
            padding: "14px 24px",
            background: selected ? VIZ.grad : VIZ.panel,
            color: selected ? "#fff" : VIZ.text3,
            border: "none",
            borderRadius: 10,
            fontSize: 15,
            fontWeight: 600,
            cursor: selected ? "pointer" : "not-allowed",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 8,
            fontFamily: "inherit",
            transition: "all 0.2s",
          }}
        >
          <ArrowRight size={15} />
          {selected ? `Continue as ${selected} stage ->` : "Select your stage to continue"}
        </motion.button>
      </div>
    </motion.div>
  );
}

// ── Step 5 — First Task + Profile ───────────────────────────────────────────
function IdentityScreen({ onComplete, startupStage, founderWorries }: {
  onComplete: () => void;
  startupStage?: string;
  founderWorries?: string[];
}) {
  const stage = startupStage || "Early stage";
  const worries = founderWorries || [];

  // Derive memory chips from what we know
  const memoryChips = [
    { key: "Stage", value: stage },
    { key: "Risk", value: worries[0] || "Not specified" },
    { key: "Avoiding", value: worries.find(w => w.toLowerCase().includes("avoid") || w.toLowerCase().includes("sales")) || "Identified in Step 3" },
    { key: "Fear", value: worries.find(w => w.toLowerCase().includes("exhausted") || w.toLowerCase().includes("money")) || worries[1] || "Calibrated" },
    { key: "Strength", value: "Shipping focus" },
  ];

  return (
    <OnboardingShell step={4} maxWidth={520}>
      <motion.div
        initial={{ opacity: 0, scale: 0.97 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.4, ease: "easeOut" }}
      >
        {/* Header */}
        <p style={{
          fontFamily: "'DM Mono', monospace", fontSize: 9,
          textTransform: "uppercase" as const, letterSpacing: "0.10em",
          color: "var(--bm-text3)", marginBottom: 10,
        }}>Day 1 · Execution starts now</p>
        <h1 style={{
          fontFamily: "'Syne', sans-serif", fontSize: 26, fontWeight: 700,
          letterSpacing: "-0.025em", color: "var(--bm-text)", lineHeight: 1.2, marginBottom: 8,
        }}>
          Your <em style={{ fontStyle: "normal", color: "var(--bm-accent)" }}>first task</em>
        </h1>
        <p style={{
          fontFamily: "'Inter', sans-serif", fontSize: 12.5,
          color: "var(--bm-text2)", lineHeight: 1.55, marginBottom: 20,
        }}>
          Generated from your startup description, your stage, and what you said worries you.
        </p>

        {/* Primary task card */}
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.15 }}
          style={{
            background: "var(--bm-bg3)",
            border: "1px solid var(--bm-accent-bd)",
            borderRadius: "var(--r-lg)",
            padding: "20px 22px",
            marginBottom: 14,
          }}
        >
          {/* Meta row */}
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 16, flexWrap: "wrap" }}>
            {[
              { text: stage, color: "var(--bm-text3)" },
              { text: "High priority", color: "var(--bm-red)" },
              { text: "30 min", color: "var(--bm-text3)" },
            ].map(({ text, color }) => (
              <span key={text} style={{
                fontFamily: "'DM Mono', monospace", fontSize: 9,
                textTransform: "uppercase" as const, letterSpacing: "0.06em",
                color, padding: "2px 8px",
                border: "1px solid var(--bm-border2)",
                borderRadius: "var(--r-sm)",
              }}>{text}</span>
            ))}
          </div>

          {/* Objective block */}
          <div style={{ display: "flex", alignItems: "flex-start", gap: 12, marginBottom: 14 }}>
            <div style={{
              flexShrink: 0, width: 28, height: 28,
              borderRadius: "var(--r-md)",
              background: "var(--bm-accent)",
              display: "flex", alignItems: "center", justifyContent: "center",
              fontFamily: "'DM Mono', monospace", fontSize: 11,
              fontWeight: 500, color: "var(--bm-text-inv)",
            }}>01</div>
            <div>
              <p style={{
                fontFamily: "'DM Mono', monospace", fontSize: 8,
                textTransform: "uppercase" as const, letterSpacing: "0.10em",
                color: "var(--bm-text3)", margin: "2px 0 6px",
              }}>Primary Objective</p>
              <h3 style={{
                fontFamily: "'Syne', sans-serif", fontSize: 20, fontWeight: 700,
                letterSpacing: "-0.02em", color: "var(--bm-text)",
                lineHeight: 1.2, margin: "0 0 6px",
              }}>
                Talk to one real person who has this problem
              </h3>
              <p style={{
                fontFamily: "'Inter', sans-serif", fontSize: 12,
                color: "var(--bm-text2)", lineHeight: 1.55, margin: 0,
              }}>
                Send a message in the next 30 minutes. Ask what they currently do about it. One conversation beats a week of planning every time.
              </p>
            </div>
          </div>

          {/* Rationale box */}
          <div style={{
            background: "var(--bm-bg2)",
            border: "1px solid var(--bm-border)",
            borderRadius: "var(--r-md)",
            padding: "10px 12px",
          }}>
            <p style={{
              fontFamily: "'DM Mono', monospace", fontSize: 9,
              textTransform: "uppercase" as const, letterSpacing: "0.06em",
              color: "var(--bm-text3)", marginBottom: 6,
            }}>↻ Strategic rationale</p>
            <p style={{
              fontFamily: "'Inter', sans-serif", fontSize: 12,
              color: "var(--bm-text3)", lineHeight: 1.55, margin: 0,
            }}>
              Your Break My Startup score was low on survival probability. The fastest way to move it is external validation. One conversation is measurable. Everything else is storytelling.
            </p>
          </div>
        </motion.div>

        {/* Memory chips */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.3 }}
          style={{
            background: "var(--bm-bg2)",
            border: "1px solid var(--bm-border)",
            borderRadius: "var(--r-lg)",
            padding: "14px 16px",
            marginBottom: 24,
          }}
        >
          <p style={{
            fontFamily: "'DM Mono', monospace", fontSize: 9,
            textTransform: "uppercase" as const, letterSpacing: "0.08em",
            color: "var(--bm-text3)", marginBottom: 10,
          }}>
            What BuildMind already knows about you
          </p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {memoryChips.map(({ key, value }) => (
              <div key={key} style={{
                display: "flex", alignItems: "center", gap: 6,
                padding: "4px 10px",
                background: "var(--bm-bg3)",
                border: "1px solid var(--bm-border)",
                borderRadius: "var(--r-sm)",
              }}>
                <span style={{
                  fontFamily: "'DM Mono', monospace", fontSize: 8,
                  textTransform: "uppercase" as const, letterSpacing: "0.06em",
                  color: "var(--bm-text3)", flexShrink: 0,
                }}>{key}</span>
                <span style={{
                  fontFamily: "'DM Mono', monospace", fontSize: 9,
                  color: "var(--bm-text2)",
                }}>{value}</span>
              </div>
            ))}
          </div>
        </motion.div>

        {/* CTAs */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.42 }}
          style={{ display: "flex", flexDirection: "column", gap: 8 }}
        >
          <button
            onClick={onComplete}
            style={{
              width: "100%", padding: "13px 0",
              background: "var(--bm-accent)", border: "none",
              borderRadius: "var(--r-lg)", color: "var(--bm-text-inv)",
              fontFamily: "'Inter', sans-serif", fontSize: 14, fontWeight: 600,
              cursor: "pointer", display: "flex", alignItems: "center",
              justifyContent: "center", gap: 8,
            }}
          >
            Go to your dashboard <ArrowRight size={14} />
          </button>
          <button
            onClick={onComplete}
            style={{
              background: "none", border: "none",
              color: "var(--bm-text3)", fontSize: 12,
              cursor: "pointer", fontFamily: "'Inter', sans-serif",
              padding: "8px 0", textAlign: "center" as const,
            }}
          >
            Skip — I&apos;ll explore on my own
          </button>
        </motion.div>
      </motion.div>
    </OnboardingShell>
  );
}

// ── Main Onboarding Component ─────────────────────────────────────────────────
function OnboardingInner() {
  const router = useRouter();
  const [screen, setScreen] = useState<Screen>("identity_input");
  const [founderName, setFounderName] = useState("");
  const [startupName, setStartupName] = useState("");
  const [idea, setIdea] = useState("");
  const [strikeResult, setStrikeResult] = useState<StrikeResult | null>(null);
  const [depthAnswers, setDepthAnswers] = useState<DepthAnswers>({ avoidance: "", revenueModel: "", targetUsers: "" });
  const [founderWorries, setFounderWorries] = useState<string[]>([]);
  const [startupStage, setStartupStage] = useState<string>("Idea");
  const [error, setError] = useState<string | null>(null);

  // Safety net: ensures a trial is always started for anyone who reaches
  // onboarding, regardless of which signup path got them here. Idempotent
  // (see app/api/billing/start-trial/route.ts) — a no-op if already set.
  // Also silently captures country for the Founder Context Engine — same
  // idempotent, first-write-wins pattern, no user-facing step added.
  useEffect(() => {
    fetch("/api/billing/start-trial", { method: "POST" }).catch(() => {});
    fetch("/api/founder/detect-country", { method: "POST" }).catch(() => {});
  }, []);

  const onboardingUser = useRef<string | null>(null);
  const saving = useRef(false);

  // OAuth fully reloads this page. Reopen Integrations only after validating a same-owner draft.
  useEffect(() => {
    let active = true;
    const recover = async () => {
      const params = new URLSearchParams(window.location.search);
      const integration = params.get("integration");
      const fromIntegration = integration === "notion" || integration === "linear";
      const user = await getCurrentUser();
      if (!active) return;
      if (!user) { router.replace("/auth"); return; }
      onboardingUser.current = user.id;
      const onboarded = await getOnboardingStatus(user.id);
      if (!active) return;
      if (onboarded) {
        try { clearOnboardingOAuthDraft(window.sessionStorage); } catch { /* browser storage denied */ }
        router.replace("/today");
        return;
      }

      let draft = null;
      try { draft = loadOnboardingOAuthDraft(window.sessionStorage, user.id); } catch { /* browser storage denied */ }
      if (draft) {
        setFounderName(draft.founderName);
        setStartupName(draft.startupName);
        setIdea(draft.idea);
        setStartupStage(draft.startupStage);
        setDepthAnswers(draft.depthAnswers);
        setFounderWorries(draft.worries);
        if (fromIntegration && params.get("status") !== "connected") {
          setError("The tool connection didn’t finish. Your project details are still here; you can continue without it.");
        }
        setScreen("integrations");
        return;
      }

      if (fromIntegration) {
        setError("We couldn’t recover your project details. Enter them again to continue; nothing was saved.");
        params.delete("integration");
        params.delete("status");
        params.delete("reason");
        window.history.replaceState({}, "", window.location.pathname + (params.size ? `?${params}` : ""));
      }
      const touch = firstTouch(false);
      if (touch) trackFunnelStep("signup", { source: touch.source, vid: touch.vid });
    };
    void recover().catch(() => {
      if (active) setError("We couldn’t check your onboarding status. Try refreshing before connecting a tool.");
    });
    return () => { active = false; };
  }, [router]);

  function keepDraftForIntegration(): boolean {
    try {
      if (onboardingUser.current && saveOnboardingOAuthDraft(window.sessionStorage, onboardingUser.current, {
        founderName, startupName, idea, startupStage, depthAnswers, worries: founderWorries,
      })) {
        setError(null);
        return true;
      }
    } catch { /* browser storage denied */ }
    setError("We couldn’t keep your project details through that connection. Continue without it and connect later in Settings.");
    return false;
  }

  const handleIdentityInput = (firstName: string, sName: string) => {
    setFounderName(firstName);
    setStartupName(sName);
    if (!idea) setIdea(readTeardownDraft());
    setScreen("input");
    trackFunnelStep("identity_input_complete");
  };

  // Keep the legacy strike for unclear choices, without spending a model call
  // before the founder tells us which tool they need.
  const strikeRequestId = useRef(0);

  const handleIdeaSubmit = (submittedIdea: string, submittedStage?: string) => {
    clearTeardownDraft();
    setIdea(submittedIdea);
    if (submittedStage) setStartupStage(submittedStage);
    setError(null);
    setStrikeResult(null);
    ++strikeRequestId.current;
    setScreen("founder_state");
  };

  const runLegacyStrike = async (submittedIdea: string, stage: string) => {
    trackFunnelStep("reflexion_strike_started");
    const requestId = ++strikeRequestId.current;
    try {
      const res = await fetch("/api/ai/reflexion-strike", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ startupDescription: submittedIdea, stage }),
      });
      const data = await res.json();
      if (requestId !== strikeRequestId.current) return;
      if (data.ok && data.data) {
        setStrikeResult({ ...data.data, generic: Boolean(data.fallback) });
        trackFunnelStep("reflexion_strike_shown");
      } else {
        throw new Error("Strike failed");
      }
    } catch {
      if (requestId !== strikeRequestId.current) return;
      // Graceful fallback — never show an error to a new user
      setStrikeResult({
        marketGap: "The crowded part of this market is generic solutions. The gap nobody has claimed yet is serving your exact type of user with deep specificity.",
        firstTask: "Find one person who has this problem. Send them a message in the next 30 minutes asking what they currently do about it.",
        rationale: "Because talking to one real person beats a week of planning every time.",
        generic: true,
      });
      trackFunnelStep("reflexion_strike_fallback");
    }
  };

  const handleStrikeContinue = () => {
    trackFunnelStep("reflexion_strike_accepted");
    setScreen("integrations");
  };

  async function saveOnboarding(options?: { worries?: string[]; avoidanceNote?: string; directStart?: boolean }) {
    if (saving.current) return;
    const projectName = (startupName || idea).slice(0, 60).replace(/[.!?]+$/, "").trim();
    if (!projectName || !idea.trim()) {
      setError("Enter your project name and idea before continuing.");
      setScreen("identity_input");
      return;
    }
    saving.current = true;
    setError(null);
    setScreen("saving");
    try {
      const user = await getCurrentUser();
      if (!user) { router.replace("/auth"); return; }
      if (!onboardingUser.current || onboardingUser.current !== user.id) {
        setError("Your account changed during onboarding. Refresh to start again with the signed-in account.");
        setScreen("identity_input");
        return;
      }

      const resolvedWorries = options?.worries ?? founderWorries;
      const resolvedDepthAnswers = {
        ...depthAnswers,
        avoidance: options?.avoidanceNote ?? depthAnswers.avoidance,
      };

      // Map onboarding v2 fields to createProjectWithRoadmap's expected params.
      const newProject = await createProjectWithRoadmap({
        project_name: projectName,
        idea_description: idea,
        // Left empty when the founder didn't say: a made-up audience ("founders") sent everyone's first task to the wrong people.
        target_users: resolvedDepthAnswers.targetUsers.trim(),
        // The founder's own words. The AI's market-gap sentence is a guess, and it used to be saved here as if the founder had said it.
        problem: idea,
        startup_stage: startupStage,
        biggest_blocker: describeFirstActionBlocker(resolvedWorries),
      });
      // FIX: return value was previously discarded. For a founder's first
      // project this happened to work — selectActiveProject() falls back to
      // whichever project has the most recent activity when there's no
      // stored active_project_id. But an existing founder's second-project
      // onboarding still had their FIRST project's id stored as active, and
      // that id still matches a real project in their summaries list, so the
      // fallback never triggers — they'd land on /today after finishing
      // onboarding for a brand-new project and see their old one instead.
      if (newProject?.id) setActiveProjectId(newProject.id);
      const firstAction = buildFirstAction({
        ownerId: user.id,
        projectId: newProject?.id,
        worries: resolvedWorries,
        audience: resolvedDepthAnswers.targetUsers,
      });

      // Persist founder name into user metadata
      if (founderName) {
        const supabaseForMeta = createClient();
        supabaseForMeta.auth.updateUser({ data: { full_name: founderName } }).catch(() => {});
      }

      // Persist founder worries into founder_memory
      if (resolvedWorries.length > 0) {
        fetch("/api/onboarding/founder-state", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ worries: resolvedWorries }),
        }).catch(() => {});
      }

      identifyUser(user.id, user.email ?? null);
      trackFunnelStep("onboarding_complete");

      // Persist any answers we still collected before this shorter flow.
      if (resolvedDepthAnswers.avoidance.trim() || resolvedDepthAnswers.revenueModel.trim()) {
        fetch("/api/onboarding/depth-answers", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(resolvedDepthAnswers),
        }).catch(() => {});
      }

      const supabase = createClient();
      // Keep the strike's first task (only a real answer, never the generic fallback) so Today can open with it.
      const firstTask = !options?.directStart && !firstAction && strikeResult && !strikeResult.generic && strikeResult.firstTask?.trim()
        ? { task: strikeResult.firstTask.trim().slice(0, 600), why: (strikeResult.rationale ?? "").trim().slice(0, 200), at: new Date().toISOString() }
        : undefined;
      await supabase.auth.updateUser({ data: { onboarding_completed: true, ...(firstTask ? { first_task: firstTask } : {}) } });
      fetch("/api/user/welcome-email", { method: "POST" }).catch(() => {});

      try { clearOnboardingOAuthDraft(window.sessionStorage); } catch { /* browser storage denied */ }
      // Only open a tool if the newly created project is still selected.
      const scopedAction = firstAction && getActiveProjectId() === firstAction.projectId
        ? readFirstAction(firstAction, user.id, firstAction.projectId)
        : null;
      if (scopedAction) saveFirstStep(scopedAction);
      router.push(scopedAction?.href ?? "/today?first_session=true");
    } catch {
      setError("Something went wrong saving your project. Please try again.");
      setScreen(options?.directStart ? "founder_state" : "integrations");
    } finally {
      saving.current = false;
    }
  }

  const handleFounderState = (worries: string[], note: string, next: FounderStateNext) => {
    setFounderWorries(worries);
    setDepthAnswers(prev => ({ ...prev, avoidance: note }));
    setError(null);
    trackFunnelStep("founder_state_complete");
    // Only an explicit analysis choice should enter the legacy AI flow.
    ++strikeRequestId.current;
    setStrikeResult(null);
    if (next === "integrations") {
      setScreen("integrations");
      return;
    }
    if (next === "start" || pickFirstActionConcern(worries) || hasCompetingFirstActionConcerns(worries)) {
      void saveOnboarding({ worries, avoidanceNote: note, directStart: true });
      return;
    }
    setScreen("strike");
    void runLegacyStrike(idea, startupStage);
  };

  const handleDepthComplete = (answers: DepthAnswers) => {
    setDepthAnswers(answers);
    setScreen("stage");
    trackFunnelStep("depth_questions_answered");
  };

  const handleStageComplete = (stage: string) => {
    setStartupStage(stage);
    setScreen("identity");
    trackFunnelStep("stage_selected");
  };

  const handleIdentityComplete = async () => {
    trackFunnelStep("identity_complete");
    await saveOnboarding();
  };

  const handleIntegrationsComplete = async () => {
    await saveOnboarding();
  };

  if (screen === "saving") {
    return (
      <motion.div
        initial={{ opacity: 0 }} animate={{ opacity: 1 }}
        style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
          minHeight: "100dvh", background: VIZ.bg, padding: "clamp(24px, 6vw, 48px) clamp(16px, 5vw, 32px)" }}
      >
        <div style={{ width: "100%", maxWidth: 420, textAlign: "center" }}>
          <BuildMindLoader />
          <h2 style={{ fontFamily: "'Syne', sans-serif", fontSize: "clamp(18px, 4vw, 24px)",
            fontWeight: 800, color: VIZ.text, letterSpacing: "-0.03em",
            margin: "clamp(16px, 3vw, 24px) 0 8px" }}>
            Building your founder profile
          </h2>
          <p style={{ fontSize: 13, color: VIZ.text3, lineHeight: 1.6, marginBottom: "clamp(24px, 4vw, 36px)" }}>
            Your startup context, stage, and avoidance patterns are being wired into the reflexion loop.
          </p>

          {/* What's being set up */}
          <div style={{ display: "flex", flexDirection: "column", gap: 8, textAlign: "left" }}>
            {[
              { icon: "⚡", label: "Reflexion Loop calibrated to your stage" },
              { icon: "🧠", label: "Founder memory initialised" },
              { icon: "📊", label: "Momentum baseline set" },
              { icon: "🌅", label: "First morning briefing scheduled" },
            ].map(({ icon, label }, i) => (
              <motion.div key={label}
                initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }}
                transition={{ delay: 0.3 + i * 0.15 }}
                style={{ display: "flex", alignItems: "center", gap: 10,
                  padding: "10px 14px", borderRadius: 10,
                  border: "1px solid var(--bm-border)", background: "var(--bm-bg2)" }}>
                <span style={{ fontSize: 14, flexShrink: 0 }}>{icon}</span>
                <span style={{ fontSize: 12, color: "var(--bm-text2)" }}>{label}</span>
                <motion.span
                  initial={{ opacity: 0 }} animate={{ opacity: 1 }}
                  transition={{ delay: 0.6 + i * 0.15 }}
                  style={{ marginLeft: "auto", fontSize: 11, color: "var(--bm-green)", fontWeight: 700 }}>
                  ✓
                </motion.span>
              </motion.div>
            ))}
          </div>
        </div>
      </motion.div>
    );
  }

  return (
    <AnimatePresence mode="wait">
      {screen === "identity_input" && (
        <IdentityInputScreen key="identity_input" onSubmit={handleIdentityInput} error={error} />
      )}
      {screen === "input" && (
        <InputScreen key="input" initialIdea={idea} onSubmit={handleIdeaSubmit} onBack={() => setScreen("identity_input")} />
      )}
      {screen === "strike" && !strikeResult && (
        <OnboardingShell key="strike_loading" step={3} maxWidth={560}>
          <div style={{ textAlign: "center", padding: "56px 0" }}>
            <p style={{ fontFamily: "'Syne', sans-serif", fontSize: 18, fontWeight: 700, color: "var(--bm-text)", marginBottom: 8 }}>
              Checking your idea…
            </p>
            <p style={{ fontSize: 13, color: "var(--bm-text2)", lineHeight: 1.6 }}>
              BuildMind is looking for what makes your idea different. This takes a few seconds.
            </p>
          </div>
        </OnboardingShell>
      )}
      {screen === "strike" && strikeResult && (
        <StrikeScreen key="strike" idea={idea} result={strikeResult} onContinue={handleStrikeContinue} onBack={() => setScreen("founder_state")} />
      )}
      {screen === "founder_state" && (
        <FounderStateScreen
          key="founder_state"
          onSubmit={handleFounderState}
          onBack={() => { setError(null); setScreen("input"); }}
          initialWorries={founderWorries}
          initialNote={depthAnswers.avoidance}
          error={error}
        />
      )}
      {screen === "depth" && (
        <DepthScreen key="depth" onComplete={handleDepthComplete} />
      )}
      {screen === "stage" && (
        <StageScreen key="stage" onComplete={handleStageComplete} />
      )}
      {screen === "identity" && (
        <IdentityScreen
          key="identity"
          onComplete={handleIdentityComplete}
          startupStage={startupStage}
          founderWorries={founderWorries}
        />
      )}
      {screen === "integrations" && (
        // FIX: was onComplete={() => setScreen("promise")} — chained into
        // PromiseScreen, a separate orphaned screen that wasn't part of
        // what was asked for. Goes straight to save now, matching "just
        // the integrations, without major additions."
        <IntegrationsScreen key="integrations" onComplete={handleIntegrationsComplete} onBeforeConnect={keepDraftForIntegration} error={error} />
      )}
      {screen === "promise" && (
        <PromiseScreen
          key="promise"
          onComplete={handleIntegrationsComplete}
          startupName={idea?.split(" ").slice(0, 3).join(" ")}
          stage={startupStage}
        />
      )}
    </AnimatePresence>
  );
}

export default function OnboardingPage() {
  return (
    <Suspense fallback={
      <div style={{ display: "flex", alignItems: "center", justifyContent: "center", minHeight: "100dvh" }}>
        <Loader2 size={20} style={{ animation: "spin 1s linear infinite" }} />
        <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
      </div>
    }>
      <OnboardingInner />
    </Suspense>
  );
  }
