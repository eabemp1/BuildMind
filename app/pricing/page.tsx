import type { Metadata } from "next";
import Link from "next/link";
import Image from "next/image";
import { Check, Zap, ArrowRight } from "lucide-react";
import { Price, RegionalNote } from "@/components/Price";
import { PLAN_LIMITS, TRIAL_DURATION_DAYS } from "@/lib/plan";
import { PLAN_DAILY_LIMITS, PLAN_MONTHLY_LIMITS, CORE_DAILY_LIMITS, CORE_MONTHLY_LIMITS } from "@/lib/aiLimits";

export const metadata: Metadata = {
  title: "Pricing — BuildMind",
  description: "Free to start. Builder plan gives you the full AI execution system — daily briefings, behavioral memory, and weekly synthesis.",
};

const FREE_FEATURES = [
  `${PLAN_LIMITS.free.maxProjects} startup project`,
  `${PLAN_LIMITS.free.actionsPerWeek} AI-powered daily tasks per week`,
  "Optional onboarding startup analysis",
  "Break My Startup — one preview",
  `Morning briefing up to ${PLAN_LIMITS.free.morningBriefingDaysPerWeek} days per week`,
  `Up to ${PLAN_DAILY_LIMITS.free} general AI uses per day, ${PLAN_MONTHLY_LIMITS.free} per month`,
  "Momentum Score (basic)",
];

const BUILDER_FEATURES = [
  { label: "Daily Morning Briefing", note: "A daily briefing based on your project context and recorded evidence." },
  { label: "Founder Memory", note: "Uses your check-ins and reflections to identify execution patterns when there is sufficient evidence." },
  { label: "Higher AI allowances", note: `General AI: up to ${PLAN_DAILY_LIMITS.builder}/day and ${PLAN_MONTHLY_LIMITS.builder}/month. Daily-action and reflection AI: up to ${CORE_DAILY_LIMITS.builder}/day and ${CORE_MONTHLY_LIMITS.builder}/month. Shared safety and usage limits apply.` },
  { label: "Full Momentum Score + decay warnings", note: "See execution trends when the underlying evidence is available." },
  { label: "Recovery Mode", note: "Offers smaller next steps when recorded activity supports a recovery suggestion." },
  { label: "Full Break My Startup", note: "Multiple critic perspectives, with evidence and uncertainty called out." },
  { label: "Weekly synthesis", note: "Review the actions, evidence and conclusions you recorded." },
  { label: "Optional evening check-in nudges", note: "Enable reminders in your preferences." },
  { label: "Evidence-gated stage progression", note: "See what evidence supports the next stage and what is still missing." },
  { label: "Unlimited projects", note: "Track multiple ideas simultaneously." },
];

const PROOF_POINTS = [
  { stat: "Choose", text: "Set your startup stage and goal to get a relevant next action." },
  { stat: "Act", text: "Work on the suggested action and record what happened." },
  { stat: "Learn", text: "Review actual check-ins, reflections and evidence to see what changed." },
  { stat: "Adapt", text: "Guidance can become more specific as you record more evidence. No fixed learning timeline is promised." },
];

export default function PricingPage() {
  return (
    <main style={{ minHeight: "100vh", background: "var(--bm-bg)", fontFamily: "inherit", overflowX: "hidden" }}>

      {/* Nav */}
      <nav style={{
        display: "flex", alignItems: "center", justifyContent: "space-between",
        padding: "0 clamp(16px, 5vw, 32px)", height: 56,
        borderBottom: "1px solid var(--bm-border)", position: "sticky", top: 0,
        background: "color-mix(in srgb, var(--bm-bg) 92%, transparent)",
        backdropFilter: "blur(10px)", zIndex: 10,
      }}>
        <Link href="/" style={{ display: "flex", alignItems: "center", gap: 9, textDecoration: "none" }}>
          <div style={{ width: 28, height: 28, borderRadius: 8, overflow: "hidden",
            background: "var(--bm-bg3)", border: "1px solid var(--bm-border)",
            display: "flex", alignItems: "center", justifyContent: "center" }}>
            <Image src="/logo/buildmind-mark.svg" alt="BuildMind" width={20} height={20} priority />
          </div>
          <span style={{ fontSize: 14, fontWeight: 700, color: "var(--bm-text)" }}>BuildMind</span>
        </Link>
        <Link href="/auth/login?tab=signup" style={{ padding: "8px clamp(12px, 3vw, 16px)", borderRadius: 9,
          background: "var(--bm-accent)", color: "#000",
          fontSize: 13, textDecoration: "none", fontWeight: 600, whiteSpace: "nowrap" }}>
          Get started free
        </Link>
      </nav>

      <div style={{ maxWidth: 900, margin: "0 auto", padding: "clamp(40px, 8vw, 80px) clamp(16px, 5vw, 32px) clamp(48px, 8vw, 80px)" }}>

        {/* Hero */}
        <div style={{ textAlign: "center", marginBottom: "clamp(40px, 7vw, 64px)" }}>
          <p style={{ fontFamily: "'DM Mono', monospace", fontSize: 10, textTransform: "uppercase",
            letterSpacing: "0.12em", color: "var(--bm-text3)", marginBottom: 14 }}>
            Pricing
          </p>
          <h1 style={{ fontFamily: "'Syne', sans-serif",
            fontSize: "clamp(28px, 6vw, 48px)", fontWeight: 900,
            letterSpacing: "-0.04em", color: "var(--bm-text)", lineHeight: 1.1,
            margin: "0 0 clamp(12px, 2vw, 16px)" }}>
            Free to start.<br />
            <span style={{ color: "var(--bm-accent)" }}><Price kind="month" /></span> when you&apos;re serious.
          </h1>
          <p style={{ fontSize: "clamp(14px, 2.5vw, 16px)", color: "var(--bm-text2)",
            lineHeight: 1.7, maxWidth: 520, margin: "0 auto" }}>
            Most productivity tools give you features. BuildMind builds a behavioral model of how you specifically execute — and uses it to give you one task a day that actually moves the needle.
          </p>
        </div>

        {/* What you get by day */}
        <div style={{ marginBottom: "clamp(40px, 7vw, 64px)" }}>
          <p style={{ fontFamily: "'DM Mono', monospace", fontSize: 10, textTransform: "uppercase",
            letterSpacing: "0.1em", color: "var(--bm-text3)", textAlign: "center", marginBottom: "clamp(20px, 3vw, 28px)" }}>
            How BuildMind works
          </p>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: "clamp(8px, 2vw, 12px)" }}>
            {PROOF_POINTS.map(({ stat, text }) => (
              <div key={stat} style={{ padding: "clamp(14px, 3vw, 20px)", borderRadius: 12,
                border: "1px solid var(--bm-border)", background: "var(--bm-bg2)" }}>
                <div style={{ fontFamily: "'DM Mono', monospace", fontSize: "clamp(18px, 4vw, 24px)",
                  fontWeight: 900, color: "var(--bm-text)", letterSpacing: "-0.03em", marginBottom: 8 }}>
                  {stat}
                </div>
                <div style={{ fontSize: "clamp(11px, 2vw, 12px)", color: "var(--bm-text2)", lineHeight: 1.6 }}>
                  {text}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Plans */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
          gap: "clamp(12px, 3vw, 20px)", marginBottom: "clamp(40px, 7vw, 64px)", alignItems: "start" }}>

          {/* Free */}
          <div style={{ borderRadius: 16, border: "1px solid var(--bm-border)", background: "var(--bm-bg2)",
            padding: "clamp(20px, 4vw, 28px)" }}>
            <div style={{ marginBottom: "clamp(16px, 3vw, 24px)" }}>
              <p style={{ fontFamily: "'DM Mono', monospace", fontSize: 10, textTransform: "uppercase",
                letterSpacing: "0.1em", color: "var(--bm-text3)", marginBottom: 10 }}>Free</p>
              <div style={{ display: "flex", alignItems: "baseline", gap: 6, marginBottom: 6 }}>
                <span style={{ fontSize: "clamp(32px, 7vw, 42px)", fontWeight: 900,
                  color: "var(--bm-text)", letterSpacing: "-0.04em" }}>$0</span>
              </div>
              <p style={{ fontSize: 13, color: "var(--bm-text3)", lineHeight: 1.55, marginBottom: 20 }}>
                Try the daily focus and evidence loop before paying. No card required.
              </p>
              <Link href="/auth/login?tab=signup" style={{ display: "flex", alignItems: "center", justifyContent: "center",
                gap: 6, width: "100%", padding: "clamp(10px, 2.5vw, 13px) 0",
                borderRadius: 10, border: "1px solid var(--bm-border)",
                background: "transparent", color: "var(--bm-text2)", fontWeight: 600,
                fontSize: 14, textDecoration: "none", boxSizing: "border-box" as const }}>
                Start free
              </Link>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 9 }}>
              {FREE_FEATURES.map(f => (
                <div key={f} style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
                  <Check size={12} color="var(--bm-text3)" strokeWidth={2.5} style={{ flexShrink: 0, marginTop: 2 }} />
                  <span style={{ fontSize: "clamp(11px, 2vw, 13px)", color: "var(--bm-text3)" }}>{f}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Builder */}
          <div style={{ borderRadius: 16,
            border: "2px solid rgba(232,197,71,0.35)",
            background: "linear-gradient(160deg, rgba(232,197,71,0.06) 0%, var(--bm-bg2) 60%)",
            padding: "clamp(20px, 4vw, 28px)", position: "relative", overflow: "hidden" }}>
            {/* Glow */}
            <div style={{ position: "absolute", top: -60, right: -60, width: 200, height: 200,
              borderRadius: "50%", background: "radial-gradient(ellipse, rgba(232,197,71,0.12) 0%, transparent 70%)",
              pointerEvents: "none" }} />
            <div style={{ marginBottom: "clamp(16px, 3vw, 24px)" }}>
              <p style={{ fontFamily: "'DM Mono', monospace", fontSize: 10, textTransform: "uppercase",
                letterSpacing: "0.1em", color: "var(--bm-accent)", marginBottom: 10 }}>Builder</p>
              <div style={{ display: "flex", alignItems: "baseline", gap: 6, marginBottom: 4 }}>
                <span style={{ fontSize: "clamp(32px, 7vw, 42px)", fontWeight: 900,
                  color: "var(--bm-text)", letterSpacing: "-0.04em" }}>
                  <Price kind="amount" />
                </span>
                <span style={{ fontSize: 14, color: "var(--bm-text3)" }}>/month</span>
              </div>
              <RegionalNote style={{ marginBottom: 6 }} />
              <p style={{ fontSize: 12, color: "var(--bm-text4)", marginBottom: 20 }}>
                Monthly subscription. Available payment options are shown when you upgrade.
              </p>
              <Link href="/upgrade" style={{ display: "flex", alignItems: "center", justifyContent: "center",
                gap: 8, width: "100%", padding: "clamp(12px, 2.5vw, 14px) 0",
                borderRadius: 10, border: "none",
                background: "var(--bm-accent)", color: "#000",
                fontWeight: 700, fontSize: "clamp(13px, 2.5vw, 15px)",
                textDecoration: "none", boxSizing: "border-box" as const }}>
                <Zap size={14} /> View Builder options
              </Link>
              <p style={{ textAlign: "center", fontSize: 11, color: "var(--bm-text4)", marginTop: 8 }}>
                {TRIAL_DURATION_DAYS}-day trial for eligible new accounts
              </p>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              {BUILDER_FEATURES.map(({ label, note }) => (
                <div key={label} style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
                  <Check size={13} color="var(--bm-text3)" strokeWidth={2.5} style={{ flexShrink: 0, marginTop: 2 }} />
                  <div>
                    <div style={{ fontSize: "clamp(12px, 2vw, 13px)", fontWeight: 600, color: "var(--bm-text)", marginBottom: 2 }}>{label}</div>
                    <div style={{ fontSize: "clamp(10px, 1.8vw, 11px)", color: "var(--bm-text4)", lineHeight: 1.5 }}>{note}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* FAQ */}
        <div style={{ borderTop: "1px solid var(--bm-border)", paddingTop: "clamp(32px, 5vw, 48px)" }}>
          <p style={{ fontFamily: "'DM Mono', monospace", fontSize: 10, textTransform: "uppercase",
            letterSpacing: "0.1em", color: "var(--bm-text3)", textAlign: "center", marginBottom: "clamp(20px, 3vw, 32px)" }}>
            Common questions
          </p>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: "clamp(16px, 3vw, 24px)" }}>
            {[
              { q: "What makes this worth the price?", a: "BuildMind connects your project goal, daily action, check-in and reflection. Guidance can become more specific as you record evidence, rather than assuming your progress or a fixed learning timeline." },
              { q: "What's the free plan actually good for?", a: `Free includes ${PLAN_LIMITS.free.actionsPerWeek} daily tasks per week, ${PLAN_LIMITS.free.maxProjects} project, and morning briefings up to ${PLAN_LIMITS.free.morningBriefingDaysPerWeek} days per week, within the listed allowances.` },
              { q: "How is this different from Notion AI or ChatGPT?", a: "BuildMind is organized around your startup stage, current project goal and the action you choose to complete. Your recorded evidence and reflections help inform the next recommendation." },
              { q: "Can I cancel anytime?", a: "Builder is a monthly subscription. You can manage your subscription from Settings. Free plan access and history limits apply after paid access ends." },
            ].map(({ q, a }) => (
              <div key={q} style={{ padding: "clamp(14px, 3vw, 20px)", borderRadius: 12,
                border: "1px solid var(--bm-border)", background: "var(--bm-bg2)" }}>
                <p style={{ fontSize: "clamp(12px, 2vw, 13px)", fontWeight: 700, color: "var(--bm-text)", marginBottom: 8 }}>{q}</p>
                <p style={{ fontSize: "clamp(11px, 2vw, 12px)", color: "var(--bm-text3)", lineHeight: 1.65, margin: 0 }}>{a}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Bottom CTA */}
        <div style={{ textAlign: "center", marginTop: "clamp(40px, 7vw, 64px)" }}>
          <Link href="/auth/login?tab=signup" style={{ display: "inline-flex", alignItems: "center", gap: 8,
            padding: "clamp(12px, 2.5vw, 14px) clamp(24px, 5vw, 36px)", borderRadius: 12,
            background: "var(--bm-accent)", color: "#000",
            fontWeight: 700, fontSize: "clamp(13px, 2.5vw, 15px)", textDecoration: "none" }}>
            Start free today <ArrowRight size={15} />
          </Link>
          <p style={{ fontSize: 12, color: "var(--bm-text4)", marginTop: 10 }}>
            No card required to start free. Eligible new accounts can try Builder before choosing whether to pay.
          </p>
        </div>

      </div>
    </main>
  );
    }
