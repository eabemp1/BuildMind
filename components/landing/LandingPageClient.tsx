"use client";

import { useRef, useState, useEffect } from "react";
import Link from "next/link";
import {
  Target, Zap, Flame, LayoutDashboard, Globe,
  ArrowRight, Play, AlertTriangle, Shield,
  AlertCircle, X, Brain, ChevronRight, Sparkles,
  Clock, TrendingUp, Activity, Sun, Moon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { BrandMark } from "@/components/layout/logo";
import { Price } from "@/components/Price";
import { PLAN_LIMITS } from "@/lib/plan";
import { firstTouch, isQaBrowser } from "@/lib/funnel/source";
import LandingStudioStory from "@/components/landing/LandingStudioStory";
import { useTheme } from "@/components/layout/theme-provider";
import "./landing-studio.css";

// ── Feature cards ─────────────────────────────────────────────────────────────
const FEATURES = [
  { icon: Target, title: "A clear daily priority", desc: "One action, a reason to do it, and a first move you can actually take.", label: "Today" },
  { icon: Brain, title: "Context that carries forward", desc: "Use your recorded goals, actions and outcomes to see what moved and what needs another test.", label: "Memory" },
  { icon: Shield, title: "Progress backed by evidence", desc: "Keep assumptions, reported observations and verified evidence distinct. Interest is not a sale.", label: "Experiments" },
  { icon: TrendingUp, title: "See what you have learned", desc: "Review recorded activity and momentum to notice patterns, not just accumulate checkmarks.", label: "Progress" },
  { icon: Sparkles, title: "A coach for decisions", desc: "Bring a question about your project and use its context to work through the next move.", label: "AI Coach" },
  { icon: Flame, title: "Challenge the idea", desc: "Use the stress-test to surface risks and decide what to investigate; an estimate is not proof.", label: "Break My Startup" },
] as const;

// ── Demo Modal ────────────────────────────────────────────────────────────────
function DemoModal({ onClose }: { onClose: () => void }) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (dialog && !dialog.open) dialog.showModal();
    closeRef.current?.focus();
    return () => {
      if (dialog?.open) dialog.close();
      trigger?.focus();
    };
  }, []);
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
    <dialog
      ref={dialogRef}
      aria-labelledby="landing-demo-title"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      className="m-auto w-[calc(100%_-_24px)] max-w-5xl max-h-[92vh] overflow-y-auto rounded-[var(--r-xl)] p-0 text-[var(--bm-text)] backdrop:bg-black/70"
      style={{ background: "var(--bm-bg2)", border: "1px solid var(--bm-border2)" }}
    >
      <div>
        <div className="flex items-center justify-between px-5 py-4" style={{ borderBottom: "1px solid var(--bm-border)" }}>
          <div>
            <div id="landing-demo-title" className="text-xs font-bold uppercase tracking-widest text-[var(--bm-accent)]">30-second demo</div>
            <div className="text-sm text-[var(--bm-text3)]">BuildMind product walkthrough</div>
          </div>
          <button ref={closeRef} type="button" onClick={onClose} className="p-2 rounded-lg text-[var(--bm-text3)] hover:text-[var(--bm-text)] hover:bg-[var(--bm-bg3)]" aria-label="Close demo">
            <X size={18} />
          </button>
        </div>
        <div className="p-4 sm:p-6">
          <div className="relative rounded-[var(--r-xl)] overflow-hidden" style={{ background: "var(--bm-bg)", border: "1px solid var(--bm-border)" }}>
            <button
              type="button"
              onClick={handlePlay}
              tabIndex={playing ? -1 : 0}
              aria-hidden={playing}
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
              className="block h-auto w-full aspect-video bg-black"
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
            <div className="flex flex-wrap items-center gap-3">
              <a href="/demo/buildmind_demo_30s.mp4" download className="inline-flex min-h-10 items-center rounded-md border border-[var(--bm-border2)] px-3 text-sm font-medium text-[var(--bm-text2)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Download walkthrough</a>
              <Link href="/auth/login?tab=signup" className="inline-flex min-h-10 items-center gap-2 rounded-md px-3 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" style={{ background: "var(--bm-accent)", color: "var(--bm-on-accent)" }}>
                Start free <ArrowRight size={14} aria-hidden="true" />
              </Link>
            </div>
          </div>
        </div>
      </div>
    </dialog>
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

// ── Break My Startup — a short hook; the stress test itself lives on /break ──
function BreakMyStartupSection() {
  return (
    <div className="min-w-0">
      <h3 className="mb-2 text-xl font-semibold tracking-tight text-[var(--bm-text)]">Break My Startup</h3>
      <p className="mb-5 text-sm leading-relaxed text-[var(--bm-text2)]">Open the full stress-test to explore risks and possible next tests. Available results depend on the information and analysis; hypotheses are not verified evidence.</p>
      <form action="/break" method="get" className="ph-no-capture ph-mask flex flex-col gap-3">
        <label htmlFor="landing-idea" className="text-sm font-medium text-[var(--bm-text)]">Describe your startup idea</label>
        <textarea
          id="landing-idea"
          name="idea"
          maxLength={600}
          placeholder="What are you building, who is it for, and what problem are you solving?"
          className="bm-break-textarea ph-no-capture ph-ignore-input ph-mask min-h-32 w-full resize-y rounded-xl border border-[var(--bm-border2)] bg-[var(--bm-bg2)] p-3 text-base text-[var(--bm-text)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--bm-accent-text)]"
        />
        <p className="m-0 text-xs leading-relaxed text-[var(--bm-text2)]">Your idea is sent to the stress-test page only when you submit this form.</p>
        <Button type="submit" size="lg" className="w-full self-start sm:w-auto">
          Break My Startup <ArrowRight size={16} aria-hidden="true" />
        </Button>
      </form>
    </div>
  );
}

function PricingSection() {
  return (
    <section id="pricing" aria-labelledby="landing-pricing-title" className="studio-lower studio-pricing bm-section-editorial relative z-[1] px-5 py-12 sm:px-8 sm:py-20">
      <div className="mx-auto max-w-[1080px]">
        <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-[var(--bm-accent-text)]">Pricing</p>
        <h2 id="landing-pricing-title" className="mb-3 text-[clamp(1.75rem,3.6vw,2.5rem)] font-semibold leading-tight tracking-tight text-[var(--bm-text)]">Start free. Upgrade when it helps.</h2>
        <p className="mb-7 max-w-2xl text-base leading-relaxed text-[var(--bm-text2)]">Try the example without an account, or start a free workspace. Review the current plan limits, payment options and price before choosing an upgrade.</p>
        <div className="grid min-w-0 gap-5 md:grid-cols-2 md:gap-6">
          <article className="flex min-w-0 flex-col border-t border-[var(--bm-border2)] py-5 sm:py-7">
            <h3 className="mb-2 text-lg font-semibold text-[var(--bm-text)]">Free</h3>
            <p className="mb-2 text-4xl font-semibold tracking-tight text-[var(--bm-text)]">$0</p>
            <p className="mb-5 text-sm leading-relaxed text-[var(--bm-text2)]">A place to begin with one project and learn the execution method.</p>
            <ul className="m-0 flex flex-1 list-none flex-col gap-3 p-0 text-sm leading-relaxed text-[var(--bm-text2)]">
              {[
                `${PLAN_LIMITS.free.actionsPerWeek} actions per week`,
                `${PLAN_LIMITS.free.aiMessagesPerDay} AI messages per day`,
                `${PLAN_LIMITS.free.morningBriefingDaysPerWeek} briefing days per week`,
                `${PLAN_LIMITS.free.maxProjects} project`,
                "Basic Momentum Score",
              ].map(f=><li key={f} className="flex items-start gap-2"><ChevronRight size={14} aria-hidden="true" className="mt-0.5 shrink-0 text-[var(--bm-accent-text)]" />{f}</li>)}
            </ul>
            <Link href="/auth/login?tab=signup" onClick={()=>track("landing_cta_click")} className="mt-7 inline-flex min-h-12 items-center justify-center rounded-md border border-[var(--bm-border2)] px-4 text-sm font-semibold text-[var(--bm-text)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">
              Create a free workspace
            </Link>
          </article>
          <article className="flex min-w-0 flex-col border-t border-[var(--bm-accent-bd)] py-5 sm:py-7">
            <h3 className="mb-2 text-lg font-semibold text-[var(--bm-text)]">Builder</h3>
            <p className="mb-2 text-4xl font-semibold tracking-tight text-[var(--bm-text)]"><Price kind="amount" /> <span className="text-sm font-normal text-[var(--bm-text2)]">/ month</span></p>
            <p className="mb-5 text-sm leading-relaxed text-[var(--bm-text2)]">For founders who want more frequent guidance, more project context and higher usage limits.</p>
            <ul className="m-0 flex flex-1 list-none flex-col gap-3 p-0 text-sm leading-relaxed text-[var(--bm-text)]">
              {[
                "Daily briefing and next-action reasoning",
                `Up to ${PLAN_LIMITS.builder.aiMessagesPerDay} AI messages per day; other usage limits apply`,
                "Full stress-test and evidence-based guidance",
                "Founder memory, progress and recovery guidance",
                PLAN_LIMITS.builder.maxProjects===-1?"Multiple projects (no plan project limit)":`${PLAN_LIMITS.builder.maxProjects} projects`,
              ].map(f=><li key={f} className="flex items-start gap-2"><ChevronRight size={14} aria-hidden="true" className="mt-0.5 shrink-0 text-[var(--bm-accent-text)]" />{f}</li>)}
            </ul>
            <Link href="/pricing" prefetch={false} className="mt-7 inline-flex min-h-12 items-center justify-center gap-2 rounded-md px-4 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" style={{background:"var(--bm-accent)",color:"var(--bm-on-accent)"}}>
              Compare plans and payment options <ArrowRight size={15} aria-hidden="true" />
            </Link>
          </article>
        </div>
        <p className="mt-4 max-w-3xl text-sm leading-relaxed text-[var(--bm-text2)]">The price displayed is a monthly plan reference. Review the current pricing and supported payment options before you upgrade. Starting a workspace is not a paid checkout.</p>
      </div>
    </section>
  );
}

function EarlyFeedback() {
  return (
    <section aria-labelledby="landing-feedback-title" className="studio-lower studio-feedback bm-section-editorial relative z-[1] px-5 py-12 sm:px-8 sm:py-20">
      <div className="mx-auto max-w-[1080px]">
        <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-[var(--bm-accent-text)]">Early feedback</p>
        <h2 id="landing-feedback-title" className="mb-6 text-[clamp(1.75rem,3.6vw,2.5rem)] font-semibold leading-tight tracking-tight text-[var(--bm-text)]">What people who tried it told us.</h2>
        <figure className="m-0 max-w-4xl">
          <blockquote className="m-0 text-xl font-medium leading-relaxed tracking-tight text-[var(--bm-text)] sm:text-2xl">
            &ldquo;BuildMind is a highly encouraging platform, and highly useful for founders. The way it replied didn&rsquo;t sound rigid or programmed. It spoke like it knew the vision and the value of my product.&rdquo;
          </blockquote>
          <figcaption className="mt-4 text-sm leading-relaxed text-[var(--bm-text2)]">Chinaza Success Joseph, Founder of Chixus</figcaption>
        </figure>
        <div className="mt-10">
          <h3 className="mb-2 text-[15px] font-semibold text-[var(--bm-text)]">Feedback from friends and family</h3>
          <p className="mb-5 max-w-2xl text-sm leading-relaxed text-[var(--bm-text2)]">They tried an early build as a favor. These comments are feedback, not independent traction or verified business results.</p>
          <div className="grid min-w-0 gap-6 lg:grid-cols-3">
            {[
              { quote: "BuildMind helped me move from scattered ideas to a focused daily execution rhythm.", name: "Julius Abbey" },
              { quote: "The milestones made the next step obvious, so I spent less time guessing and more time shipping.", name: "Israel Akortia" },
              { quote: "It feels like having a calm operator beside me, keeping the work practical and measurable.", name: "Samuel Bempong" },
            ].map(t=>(
              <blockquote key={t.name} className="m-0 min-w-0">
                <p className="m-0 text-[15px] leading-relaxed text-[var(--bm-text)]">&ldquo;{t.quote}&rdquo;</p>
                <footer className="mt-3 text-xs font-medium text-[var(--bm-text2)]">{t.name}</footer>
              </blockquote>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

function track(step: string) {
  try {
    if (isQaBrowser()) return; // QA visits never count
    const t = firstTouch();
    void fetch("/api/analytics/funnel-event", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ step, vid: t?.vid, source: t?.source, medium: t?.medium, campaign: t?.campaign, referrer: document.referrer?.slice(0, 200) }), keepalive: true }).catch(() => {});
  } catch { /* analytics must never break the page */ }
}

export default function LandingPageClient() {
  const [demoOpen, setDemoOpen] = useState(false);
  useEffect(() => { track("landing_view"); }, []);
  const {theme,toggle}=useTheme();
  return (
    <div className="bm-landing-skin bm-studio min-h-screen">
      <header className="shell nav">
        <Link href="/" className="brand" aria-label="BuildMind home"><BrandMark href="" size={32}/>BuildMind</Link>
        <nav className="nav-mid" aria-label="Main navigation"><a href="#how">How it works</a><a href="#features">Features</a><a href="#break">Stress-test</a><a href="#pricing">Pricing</a></nav>
        <div className="nav-tail">
          <Link href="/auth/login">Log in</Link>
          <Link href="/auth/login?tab=signup" className="start" onClick={()=>track("landing_cta_click")}>Start free</Link>
          <button type="button" className="switch" onClick={toggle} aria-label="Dark theme" aria-pressed={theme==="dark"} title={theme==="dark"?"Switch to light theme":"Switch to dark theme"}>
            <Sun className="theme-sun" size={19} strokeWidth={1.75} aria-hidden="true" focusable="false" />
            <Moon className="theme-moon" size={19} strokeWidth={1.75} aria-hidden="true" focusable="false" />
          </button>
        </div>
      </header>
      <main>
      <LandingStudioStory onSignup={()=>track("landing_cta_click")} onDemo={()=>{track("demo_play");setDemoOpen(true);}} />
      { /* Early access. No traction claim. */ }
      {/* Useful product capabilities, grouped by founder jobs rather than a wall of badges. */}
      <section id="features" aria-labelledby="landing-features-title" className="studio-lower studio-details bm-section-editorial relative z-[1] px-5 py-12 sm:px-8 sm:py-20">
        <div className="mx-auto max-w-[1080px]">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-[var(--bm-accent-text)]">One workspace, practical tools</p>
          <h2 id="landing-features-title" className="mb-3 text-[clamp(1.75rem,3.6vw,2.5rem)] font-semibold leading-tight tracking-tight text-[var(--bm-text)]">Less scattered work. More evidence.</h2>
          <p className="mb-8 max-w-2xl text-base leading-relaxed text-[var(--bm-text2)]">Your decisions, experiments and learning in one workspace.</p>
          <div className="grid min-w-0 grid-cols-1 gap-x-10 gap-y-7 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map(({icon:Icon,title,desc,label})=>(
              <article key={title} className="min-w-0">
                <Icon size={21} aria-hidden="true" className="mb-3 text-[var(--bm-accent-text)]" />
                <p className="mb-1 text-xs font-medium text-[var(--bm-text2)]">{label}</p>
                <h3 className="mb-1.5 text-[17px] font-semibold leading-snug tracking-tight text-[var(--bm-text)]">{title}</h3>
                <p className="m-0 text-[15px] leading-relaxed text-[var(--bm-text2)]">{desc}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* One idea field for the full stress-test. The adjacent example does not invoke a model. */}
      <section id="break" aria-labelledby="landing-break-title" className="studio-lower studio-stress bm-section-editorial relative z-[1] px-5 py-12 sm:px-8 sm:py-20">
        <div className="mx-auto max-w-[1080px]">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-[var(--bm-accent-text)]">Pressure-test the idea</p>
          <h2 id="landing-break-title" className="mb-3 text-[clamp(1.75rem,3.6vw,2.5rem)] font-semibold leading-tight tracking-tight text-[var(--bm-text)]">Find the assumption worth testing.</h2>
          <p className="mb-7 max-w-3xl text-base leading-relaxed text-[var(--bm-text2)]">Test an idea before building. Identify risks, then choose the next thing to investigate.</p>
          <div className="grid min-w-0 items-start gap-9 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)] lg:gap-14">
            <BreakMyStartupSection />
            <div className="border-y border-[var(--bm-border)] py-5 sm:py-8">
              <p className="mb-2 text-xs font-semibold uppercase tracking-widest text-[var(--bm-accent-text)]">Example · Café booking</p>
              <p className="mb-4 text-xl font-semibold text-[var(--bm-text)]">Is the problem frequent enough to solve?</p>
              <dl className="m-0 space-y-4 text-base">
                <div><dt className="font-semibold text-[var(--bm-text)]">Assumption</dt><dd className="m-0 leading-relaxed text-[var(--bm-text2)]">Café owners regularly miss bookings.</dd></div>
                <div><dt className="font-semibold text-[var(--bm-text)]">Risk</dt><dd className="m-0 leading-relaxed text-[var(--bm-text2)]">The existing paper log may be good enough.</dd></div>
                <div><dt className="font-semibold text-[var(--bm-text)]">Evidence to gather</dt><dd className="m-0 leading-relaxed text-[var(--bm-text2)]">Ask owners about their most recent missed booking.</dd></div>
              </dl>
              <p className="mb-0 mt-4 text-sm text-[var(--bm-text2)]">Illustrative example only. No live assessment or market evidence.</p>
            </div>
          </div>
        </div>
      </section>

      <EarlyFeedback />
      <PricingSection />

      {/* A small final invitation, not a second hero or a purchase gate. */}
      <section aria-labelledby="landing-final-title" className="studio-lower studio-end bm-section-editorial relative z-[1] px-5 py-12 sm:px-8 sm:py-20">
        <div className="mx-auto max-w-[760px] text-center">
          <h2 id="landing-final-title" className="font-display italic text-[clamp(2rem,4vw,3rem)] font-bold leading-[1.1] tracking-tight text-[var(--bm-text)]">Make the next decision count.</h2>
          <p className="mx-auto mb-6 mt-4 max-w-xl text-[15px] leading-relaxed text-[var(--bm-text2)]">Explore an example first, then bring your own startup when you are ready.</p>
          <div className="flex flex-wrap justify-center gap-3">
            <Link href="/try" className="inline-flex min-h-12 items-center justify-center gap-2 rounded-md px-5 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" style={{background:"var(--bm-accent)",color:"var(--bm-on-accent)"}}>Try interactive demo <ArrowRight size={15} aria-hidden="true" /></Link>
          </div>
        </div>
      </section>

      </main>
      {/* Footer */}
      <footer className="studio-footer relative z-[1] px-5 py-10 text-center text-sm text-[var(--bm-text2)] sm:px-8 sm:py-12">
        <div className="mx-auto max-w-[1080px]">
        <p className="mb-3 font-semibold text-[var(--bm-text)]">BuildMind</p>
        <p className="mb-5 text-sm leading-relaxed text-[var(--bm-text2)]">Built for founders taking the next honest step.</p>
        <nav aria-label="BuildMind resources" className="mb-5 flex flex-wrap justify-center gap-x-4 gap-y-3 text-sm">
          <a href="/founder-execution-intelligence" style={{ color: "var(--bm-text2)" }}>Founder Execution Intelligence</a>
          <a href="/founder-drift" style={{ color: "var(--bm-text2)" }}>Founder Drift</a>
          <a href="/execution-memory" style={{ color: "var(--bm-text2)" }}>Execution Memory</a>
          <a href="/startup-cognitive-load" style={{ color: "var(--bm-text2)" }}>Startup Cognitive Load</a>
          <a href="/legal/privacy" className="text-[var(--bm-text2)]">Privacy</a>
          <a href="/legal/terms" className="text-[var(--bm-text2)]">Terms</a>
        </nav>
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
        <p className="mt-3 text-xs text-[var(--bm-text2)]">© {new Date().getFullYear()} BuildMind.</p>
        </div>
      </footer>

      {demoOpen && <DemoModal onClose={() => setDemoOpen(false)} />}
    </div>
  );
  }
