"use client";

import { useRef, useState, useEffect, type CSSProperties } from "react";
import Link from "next/link";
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
import { Price } from "@/components/Price";
import { PLAN_LIMITS } from "@/lib/plan";
import { firstTouch, isQaBrowser } from "@/lib/funnel/source";
import LandingProductProof, { ProductScreen, ScreenPreviewButton } from "@/components/landing/LandingProductProof";

// ── "A Day With BuildMind" timeline data ──────────────────────────────────────
const DAY_TIMELINE = [
  {
    label: "Context",
    title: "Start with the real question.",
    short: "A booking tool for independent cafés, still in validation.",
    detail: "The sample founder wants to know whether café owners actually miss bookings. The idea and audience are known; customer behavior is still an assumption.",
    note: "Input: goal, stage and audience",
  },
  {
    label: "Action",
    title: "Choose one useful task.",
    short: "Interview three independent café owners.",
    detail: "Instead of building more features, the sample recommendation is to ask about their last booking. Prepare questions, then have the conversation yourself.",
    note: "Output: recommendation and prepared work",
  },
  {
    label: "Reflect",
    title: "Record what actually happened.",
    short: "Example: an owner kept a paper booking log.",
    detail: "The founder records the conversation and what they observed. It is reported evidence about one person, not a sale, a proven market or a completed task for everyone.",
    note: "Input: example founder-reported outcome",
  },
  {
    label: "Adapt",
    title: "Let the next test follow the evidence.",
    short: "Example next move: observe how the booking log is used.",
    detail: "The next recommendation can change as the founder records results. In this illustrative scenario, observing the actual workflow is more useful than assuming a reminder feature is needed.",
    note: "Output: illustrative next action, not a live result",
  },
] as const;

function DayTimeline() {
  const [active, setActive] = useState(0);
  const [hasChanged, setHasChanged] = useState(false);
  const selected = DAY_TIMELINE[active];

  return (
    <div className="grid min-w-0 items-center gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-14">
      <div className="min-w-0">
        <ol className="m-0 grid grid-cols-4 list-none gap-1 p-0">
          {DAY_TIMELINE.map((item, i) => (
            <li key={item.label}>
              <button type="button" aria-pressed={active===i} aria-controls="landing-timeline-detail" onClick={()=>{if (i !== active) { setHasChanged(true); setActive(i); }}}
                className="flex min-h-12 w-full flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-2 text-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--bm-accent-text)]"
                style={{background:active===i?"var(--bm-accent-dim)":"transparent",color:active===i?"var(--bm-accent-text)":"var(--bm-text2)"}}>
                <span aria-hidden="true" className="text-[10px] font-semibold tabular-nums">0{i+1}</span>
                <span className="text-xs font-semibold sm:text-sm">{item.label}</span>
              </button>
            </li>
          ))}
        </ol>
        <div id="landing-timeline-detail" aria-live="polite" className="mt-5 min-w-0 sm:mt-7">
          <div key={active} data-journey-label={hasChanged ? "true" : undefined}>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-[var(--bm-accent-text)]">Illustrative journey · {selected.label}</p>
          <h3 className="mb-2 text-2xl font-semibold leading-snug tracking-tight text-[var(--bm-text)] sm:text-3xl">{selected.title}</h3>
          <p className="mb-2 text-[15px] leading-relaxed text-[var(--bm-text)]">{selected.short}</p>
          <p className="mb-3 text-sm leading-relaxed text-[var(--bm-text2)]">{selected.detail}</p>
          <p className="m-0 text-xs font-medium leading-relaxed text-[var(--bm-text2)]">{selected.note}</p>
          <p className="mt-2 text-xs leading-relaxed text-[var(--bm-text2)]">Sample scenario only. No live model, real customer or recorded outcome in this example.</p>
          </div>
        </div>
      </div>
      <figure className="bm-story-figure m-0 min-w-0 px-3 py-5 sm:p-6">
        <div key={active} data-journey-scene={selected.label.toLowerCase()} data-scene-transition={hasChanged ? "true" : undefined}>
        {active === 0 ? (
          <div className="bm-context-sheet">
            <div className="bm-context-route"><span aria-hidden="true">01</span><span>Context → a focused decision</span></div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-widest text-[var(--bm-accent-text)]">Example startup context</p>
            <p className="mb-5 text-2xl font-semibold text-[var(--bm-text)]">Café booking tool</p>
            <dl className="m-0 grid gap-4 text-base">
              <div><dt className="text-sm text-[var(--bm-text2)]">Stage</dt><dd className="m-0 font-medium text-[var(--bm-text)]">Validation</dd></div>
              <div><dt className="text-sm text-[var(--bm-text2)]">Audience</dt><dd className="m-0 font-medium text-[var(--bm-text)]">Independent café owners</dd></div>
              <div><dt className="text-sm text-[var(--bm-text2)]">Open question</dt><dd className="m-0 font-medium text-[var(--bm-text)]">Do they actually miss bookings?</dd></div>
            </dl>
          </div>
        ) : active === 1 ? (
          <div key="action">
            <ProductScreen scene="work" variant="journey" />
            <ScreenPreviewButton scene="work" />
          </div>
        ) : active === 2 ? (
          <div key="reflect">
            <ProductScreen scene="reflect" variant="journey" />
            <ScreenPreviewButton scene="reflect" />
          </div>
        ) : (
          <div className="bm-context-sheet bm-adapt-sheet">
            <div className="bm-context-route"><span aria-hidden="true">04</span><span>Reported observation → next test</span></div>
            <p className="bm-adapt-evidence"><span aria-hidden="true">↳</span> An owner kept a paper booking log.</p>
            <p className="mb-2 text-xs font-semibold uppercase tracking-widest text-[var(--bm-accent-text)]">Example adapted task</p>
            <p className="mb-3 text-2xl font-semibold text-[var(--bm-text)]">Observe how the booking log is used.</p>
            <p className="text-base leading-relaxed text-[var(--bm-text2)]">One reported observation changed the next question. This is a suggested test, not proof of demand.</p>
          </div>
        )}
        </div>
        <figcaption className="mt-3 text-center text-sm leading-relaxed text-[var(--bm-text2)]">{active === 1 ? "Illustrative Work flow · actual screen available" : active === 2 ? "Reflect illustration · fictional project, actual screen available" : "Illustrative scenario · not a live result"}</figcaption>
      </figure>
    </div>
  );
}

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

const WORK_EXAMPLES = [
  { label: "Interview kit", blurb: "Questions and a draft invitation" },
  { label: "Outreach", blurb: "Messages and follow-ups to tailor" },
  { label: "Customer discovery", blurb: "Potential places and people to investigate" },
  { label: "Survey", blurb: "Questions about actual behavior" },
  { label: "Offer and objections", blurb: "Prepare a testable proposition and honest replies" },
  { label: "Launch planning", blurb: "Organize actions and prepared work for the next milestone" },
] as const;
function WorkSection() {
  return (
    <section id="work" aria-labelledby="landing-work-title" className="bm-section-editorial relative z-[1] bg-[var(--bm-bg)] px-5 py-12 sm:px-8 sm:py-20">
      <div className="mx-auto grid max-w-[1160px] min-w-0 items-center gap-7 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,0.75fr)] lg:gap-12">
        <figure className="bm-story-figure m-0 min-w-0 px-3 py-4 sm:p-6">
          <ProductScreen scene="work" />
          <ScreenPreviewButton scene="work" />
          <figcaption className="mt-3 text-center text-xs leading-relaxed text-[var(--bm-text2)]">Illustrative Work setup. Sample questions, not a newly generated result.</figcaption>
        </figure>
        <div className="row-start-1 lg:col-start-2">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-[var(--bm-accent-text)]">Work</p>
          <h2 id="landing-work-title" className="mb-3 text-[clamp(1.75rem,3.6vw,2.8rem)] font-semibold leading-tight tracking-tight text-[var(--bm-text)]">Start with something ready to use.</h2>
          <p className="mb-4 text-base leading-relaxed text-[var(--bm-text2)]">Interview questions, outreach drafts and launch plans, ready to review, edit and send yourself.</p>
          <ul className="m-0 flex list-none flex-wrap gap-x-4 gap-y-2 p-0 text-sm text-[var(--bm-text)]">
            {WORK_EXAMPLES.map(w=><li key={w.label} className="flex items-center gap-1.5"><span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[var(--bm-accent)]" />{w.label}</li>)}
          </ul>
        </div>
      </div>
    </section>
  );
}

function PricingSection() {
  return (
    <section id="pricing" aria-labelledby="landing-pricing-title" className="bm-section-editorial relative z-[1] bg-[var(--bm-bg)] px-5 py-12 sm:px-8 sm:py-20">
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
    <section aria-labelledby="landing-feedback-title" className="bm-section-editorial relative z-[1] bg-[var(--bm-bg)] px-5 py-12 sm:px-8 sm:py-20">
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

// ── Main landing page ─────────────────────────────────────────────────────────
// ── World Canvas — ambient atmosphere layer ───────────────────────────────────
const landingShellStyle = {
  background: "var(--bm-bg)",
  color: "var(--bm-text)",
  position: "relative",
} as CSSProperties;


function LandingAestheticLayer() {
  return (
    <style>{`
      /* Accessible editorial product storytelling. */

      /* ── Motion tokens — respect prefers-reduced-motion ──────────────────── */
      @media (prefers-reduced-motion: reduce) {
        *, *::before, *::after {
          animation-duration: 0.01ms !important;
          animation-iteration-count: 1 !important;
          transition-duration: 0.01ms !important;
        }
      }

      /* Native product storytelling: one coherent scene in the page palette,
         not a white cropped screenshot pasted onto a dark landing. */
      .bm-hero-proof { background: transparent; border-radius: 0; }
      .bm-story-figure { background: transparent; border-radius: 0; }
      .bm-story-scene { position: relative; min-width: 0; isolation: isolate; }
      .bm-story-viewport {
        position: relative; min-width: 0; display: grid; align-items: center;
        padding: 30px 10px 19px; isolation: isolate; overflow: visible;
      }
      .bm-story-aura {
        position: absolute; inset: 3% 0 0; border-radius: 50%; pointer-events: none;
        z-index: -1; background: radial-gradient(ellipse at 50% 59%, var(--bm-accent-dim), transparent 67%);
      }
      .bm-story-viewport > [data-product-layer] { position: relative; min-width: 0; z-index: 1; transform-origin: center; }
      .bm-decision-orbit { position: absolute; inset: 0; pointer-events: none; z-index: 2; }
      .bm-orbit-ring {
        position: absolute; right: 4%; top: 6%; width: 92%; height: 76%;
        border: 1px solid color-mix(in srgb, var(--bm-accent) 28%, transparent);
        border-radius: 50%; transform: rotate(-14deg); opacity: .7;
      }
      .bm-orbit-signal {
        position: absolute; top: 1px; right: 4px; width: 38px; height: 38px;
        display: grid; place-items: center; border-radius: 50%;
        color: var(--bm-accent-text); border: 1px solid color-mix(in srgb, var(--bm-accent) 54%, transparent);
        background: var(--bm-bg2); box-shadow: 0 0 28px var(--bm-accent-dim);
      }
      .bm-orbit-signal svg { width: 32px; height: 32px; }
      .bm-story-trail {
        position: absolute; pointer-events: none; inset: 15% 4% 4%; z-index: -1;
        display: flex; justify-content: center; align-items: flex-end; gap: 12px;
      }
      .bm-story-trail span { width: 75%; height: 1px; display: block; position: absolute; border-radius: 100%; background: linear-gradient(90deg, transparent, color-mix(in srgb,var(--bm-accent) 50%,transparent), transparent); }
      .bm-story-trail span:nth-child(1) { bottom: 4%; }
      .bm-story-trail span:nth-child(2) { bottom: 9%; width: 60%; opacity: .6; }
      .bm-story-trail span:nth-child(3) { bottom: 14%; width: 45%; opacity: .35; }
      .bm-native-device { position: relative; min-width: 0; margin-inline: auto; transform-origin: center; }
      .bm-native-device-today { width: 100%; transform: perspective(1200px) rotateY(-3deg) rotateZ(-1deg); }
      .bm-native-device-work { width: 100%; transform: perspective(1200px) rotateY(3deg) rotateZ(1deg); }
      .bm-native-device-reflect { max-width: 340px; width: 100%; transform: perspective(1000px) rotateY(-3deg) rotateZ(-1.5deg); }
      .bm-native-shell {
        padding: 5px; border-radius: 19px; overflow: hidden;
        border: 1px solid color-mix(in srgb,var(--bm-text) 15%,transparent);
        background: linear-gradient(145deg,color-mix(in srgb,var(--bm-bg3) 90%,var(--bm-text)),var(--bm-bg2) 33%,var(--bm-bg) 100%);
        box-shadow: inset 0 1px 0 color-mix(in srgb,var(--bm-text) 11%,transparent), 0 22px 52px -25px color-mix(in srgb,var(--bm-text) 35%,transparent);
        color: var(--bm-text);
      }
      .bm-native-device-reflect .bm-native-shell { border-radius: 30px; padding: 7px; }
      .bm-native-chrome {
        display: flex; align-items: center; gap: 8px; justify-content: space-between;
        padding: 12px 11px; border-radius: 13px 13px 0 0; min-width: 0;
        background: var(--bm-bg2); color: var(--bm-text2);
        box-shadow: inset 0 -1px 0 color-mix(in srgb,var(--bm-text) 9%,transparent);
      }
      .bm-native-device-reflect .bm-native-chrome { border-radius: 22px 22px 0 0; }
      .bm-native-mark { display: flex; gap: 3px; flex: 0 0 auto; align-items: center; }
      .bm-native-mark span { display: block; width: 4px; height: 4px; border-radius: 1px; transform: rotate(45deg); background: var(--bm-accent); }
      .bm-native-mark span:nth-child(2) { height: 7px; width: 7px; }
      .bm-native-brand { flex: 1; min-width: 0; font-size: 12px; font-weight: 700; line-height: 1.3; }
      .bm-native-brand span { opacity: .5; }
      .bm-native-sample { flex: none; font-size: 10px; letter-spacing: .06em; text-transform: uppercase; color: var(--bm-text2); }
      .bm-native-body {
        background-color: var(--bm-bg2); min-width: 0; padding: 16px; border-radius: 0 0 13px 13px;
        color: var(--bm-text); font-size: 14px; line-height: 1.5;
      }
      .bm-native-device-reflect .bm-native-body { border-radius: 0 0 22px 22px; }
      .bm-ui-kicker {
        margin: 0 0 8px; display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px;
        font-size: 10px; font-weight: 700; line-height: 1.45; text-transform: uppercase; letter-spacing: .09em; color: var(--bm-accent-text);
      }
      .bm-ui-kicker span { color: var(--bm-text2); letter-spacing: .03em; }
      .bm-ui-title { margin: 0 0 7px; font-size: 20px; font-weight: 750; line-height: 1.24; letter-spacing: -.03em; color: var(--bm-text); overflow-wrap: anywhere; }
      .bm-ui-today-title { font-size: clamp(20px, 2.4vw, 28px); }
      .bm-ui-subtitle { margin: 0; font-size: 14px; line-height: 1.46; color: var(--bm-text); }
      .bm-ui-next {
        display: grid; grid-template-columns: auto minmax(0,1fr); gap: 10px; align-items: start; margin-top: 18px; padding: 13px;
        border-radius: 10px; background: color-mix(in srgb,var(--bm-accent-dim) 58%,var(--bm-bg));
      }
      .bm-ui-next-icon { color: var(--bm-accent-text); font-size: 19px; line-height: 1.2; }
      .bm-ui-next p { margin: 0; }
      .bm-ui-next .bm-ui-kicker { margin-bottom: 3px; }
      .bm-ui-meta { display: flex; flex-wrap: wrap; gap: 5px 14px; margin-top: 13px; font-size: 11px; color: var(--bm-text2); }
      .bm-ui-meta span span { color: var(--bm-accent-text); }
      .bm-ui-fields { display: grid; gap: 11px; margin: 14px 0 12px; }
      .bm-ui-fields dt { font-size: 12px; font-weight: 600; color: var(--bm-text2); }
      .bm-ui-fields dd { margin: 5px 0 0; padding: 9px 10px; background: var(--bm-bg); border-radius: 8px; font-size: 14px; font-weight: 500; }
      .bm-ui-receipt { font-size: 12px; font-weight: 600; color: var(--bm-accent-text); margin: 12px 0 0; }
      .bm-ui-outcomes { display: grid; gap: 7px; margin-top: 14px; }
      .bm-ui-outcomes > div { display: flex; align-items: center; gap: 9px; min-width: 0; padding: 8px 10px; background: var(--bm-bg); border-radius: 8px; font-size: 13px; font-weight: 500; }
      .bm-ui-outcomes > div > span { flex: none; color: var(--bm-text2); width: 14px; text-align: center; }
      .bm-ui-outcomes > .bm-ui-outcome-selected { background: var(--bm-accent-dim); color: var(--bm-accent-text); font-weight: 700; }
      .bm-ui-outcome-selected small { font-size: 9px; margin-left: auto; font-weight: 600; color: var(--bm-accent-text); }
      .bm-native-laptop-base { width: 102%; margin: -1px 0 0 -1%; height: 8px; border-radius: 1px 1px 50% 50%; background: linear-gradient(to bottom,color-mix(in srgb,var(--bm-text) 24%,var(--bm-bg3)),var(--bm-bg3)); position: relative; box-shadow: 0 5px 12px -4px color-mix(in srgb,var(--bm-text) 15%,transparent); }
      .bm-native-laptop-base span { position: absolute; width: 18%; height: 2px; top: 0; left: 41%; border-radius: 0 0 6px 6px; background: color-mix(in srgb,var(--bm-text) 20%,transparent); }
      .bm-story-note {
        position: relative; z-index: 3; width: min(92%, 345px); margin: -3px 13px 6px auto; padding: 15px;
        border-radius: 12px; background: var(--bm-bg2); color: var(--bm-text);
        box-shadow: inset 0 1px 0 color-mix(in srgb,var(--bm-text) 10%,transparent), 0 12px 30px -23px color-mix(in srgb,var(--bm-text) 42%,transparent);
        min-width: 0;
      }
      [data-story-kind="reflect"] .bm-story-note { margin-left: 13px; margin-right: auto; }
      .bm-note-rail { display: flex; align-items: center; gap: 6px; font-size: 10px; font-weight: 700; color: var(--bm-accent-text); text-transform: uppercase; letter-spacing: .08em; }
      .bm-note-rail > span:first-child { width: 19px; height: 1px; background: var(--bm-accent); position: relative; flex: none; }
      .bm-note-rail > span:first-child::before { content: ""; position: absolute; left: 0; top:-2px; width: 5px; height: 5px; border-radius: 50%; background: var(--bm-accent); }
      .bm-note-title { font-size: 16px; font-weight: 700; line-height: 1.32; margin: 7px 0 5px; letter-spacing: -.015em; }
      .bm-note-detail { font-size: 13px; line-height: 1.5; color: var(--bm-text2); }
      .bm-note-detail p { margin: 0; }
      .bm-note-list { margin: 0; padding-left: 18px; }
      .bm-note-list li+li { margin-top: 4px; }
      .bm-context-sheet {
        max-width: 400px; margin: 12px auto; padding: 22px;
        background: var(--bm-bg2); border-radius: 16px;
        box-shadow: inset 0 1px 0 color-mix(in srgb,var(--bm-text) 11%,transparent), 0 20px 45px -32px color-mix(in srgb,var(--bm-text) 30%,transparent);
      }
      .bm-context-route { display: flex; align-items: center; gap: 9px; margin-bottom: 21px; font-size: 12px; font-weight: 600; color: var(--bm-text2); }
      .bm-context-route span:first-child { flex: none; width: 28px; height: 28px; display: grid; place-items: center; background: var(--bm-accent-dim); border-radius: 50%; color: var(--bm-accent-text); font-weight: 700; }
      .bm-adapt-evidence { margin: 0 0 16px; padding: 10px 12px; background: var(--bm-bg); border-radius: 8px; font-size: 13px; color: var(--bm-text2); }
      .bm-adapt-evidence span { color: var(--bm-accent-text); }
      @media (min-width: 640px) {
        .bm-story-viewport { padding: 47px 25px 28px; }
        .bm-native-body { padding: 23px 24px; }
        .bm-native-chrome { padding: 14px 19px; }
        .bm-native-device-today { transform: perspective(1200px) rotateY(-7deg) rotateZ(-2deg); }
        .bm-native-device-work { transform: perspective(1200px) rotateY(6deg) rotateX(2deg) rotateZ(1deg); }
        .bm-native-device-reflect { max-width: 326px; }
        .bm-native-laptop-base { height: 10px; }
        .bm-orbit-signal { width: 49px; height: 49px; top: 3px; right: 11px; }
        .bm-orbit-signal svg { width: 41px; height: 41px; }
        .bm-ui-title { font-size: 24px; }
        .bm-ui-today-title { font-size: clamp(24px, 2.4vw, 32px); }
        .bm-ui-fields dd { font-size: 15px; }
        .bm-story-note { width: min(88%, 390px); margin: -12px 20px 12px auto; padding: 17px 20px; }
        [data-story-kind="reflect"] .bm-story-note { margin: -8px auto 12px 16px; }
      }

      @media (prefers-reduced-motion: reduce) {
        [data-product-layer], [data-story-orbit], [data-story-note], [data-hero-phone], [data-journey-scene], [data-journey-label] {
          transform: none !important; opacity: 1 !important; animation: none !important;
        }
      }
      @media (prefers-reduced-motion: no-preference) {
        .bm-story-viewport { overflow: hidden; overflow: clip; min-height: clamp(310px, 49svh, 410px); }
        [data-story-kind="today"] .bm-story-viewport { min-height: 0; overflow: visible; }
        [data-product-motion][data-motion-active="true"] [data-product-layer] {
          transform: translate3d(var(--product-x,0px),var(--product-y,0px),0) perspective(880px) rotateX(var(--product-pitch,0deg)) rotateY(var(--product-depth,0deg)) rotateZ(var(--product-tilt,0deg)) scale(var(--product-scale,1));
          opacity: var(--product-opacity,1);
        }
        [data-product-motion][data-motion-active="true"] [data-story-orbit] {
          transform: translateY(var(--story-orbit-shift,0px)) rotate(var(--story-turn,0deg));
        }
        [data-product-motion][data-motion-active="true"] [data-story-note] {
          transform: translate3d(var(--note-x,0px),var(--note-y,0px),0);
          opacity: var(--note-opacity,1);
        }
        [data-journey-scene][data-scene-transition="true"] { animation: bm-journey-swap 550ms cubic-bezier(.2,.8,.2,1) both; }
        [data-journey-label="true"] { animation: bm-label-arrive 420ms cubic-bezier(.2,.8,.2,1) both; }
        @keyframes bm-journey-swap { from { opacity: .72; transform: translateY(17px) scale(.97); } to { opacity: 1; transform: translateY(0) scale(1); } }
        @keyframes bm-label-arrive { from { opacity: .72; transform: translateX(-10px); } to { opacity: 1; transform: translateX(0); } }
      }
      @media (min-width: 640px) and (prefers-reduced-motion: no-preference) {
        .bm-story-viewport { min-height: clamp(360px, 54svh, 480px); }
        [data-story-kind="today"] .bm-story-viewport { min-height: 0; }
      }

      
      /* A: editorial clarity, B: one immersive physical product composition. */
      .bm-landing-skin {
        --landing-nav-bg: rgba(9,9,10,.75);
        --landing-stage-light: color-mix(in srgb, var(--bm-accent) 17%,transparent);
        --landing-stage-beam: color-mix(in srgb, var(--bm-accent) 11%,transparent);
        overflow-x: clip; -webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale;
      }
      .light-mode .bm-landing-skin { --landing-nav-bg: rgba(255,252,246,.72); --landing-stage-light: color-mix(in srgb,var(--bm-accent) 22%,transparent); --landing-stage-beam: color-mix(in srgb,var(--bm-accent) 13%,transparent); }
      .bm-landing-skin nav a:hover { color: var(--bm-text); }
      .bm-hero-section { position: relative; isolation:isolate; overflow: clip; }
      .bm-hero-section::before { content:""; position:absolute; inset:0; z-index:-1; pointer-events:none;
        background: radial-gradient(ellipse at 74% 61%,var(--landing-stage-light),transparent 49%), linear-gradient(126deg,transparent 31%,var(--landing-stage-beam) 47%,transparent 58%); }
      .bm-hero-window { position:relative; min-width:0; width:100%; max-width:1220px; margin-inline:auto; padding: 36px 0 18px; overflow:visible !important; border:0 !important; border-radius:0 !important; background:transparent !important; box-shadow:none !important; backdrop-filter:none !important; }
      .bm-editorial-copy { position:relative; z-index:4; display:grid; min-width:0; gap:15px; }
      .bm-editorial-kicker { font-size:11px; letter-spacing:.13em; font-weight:700; color:var(--bm-accent-text); text-transform:uppercase; margin:0 0 4px; }
      .bm-editorial-title { color:var(--bm-text); font-weight:800; letter-spacing:-.06em; font-size:clamp(2.7rem,9vw,3.55rem); line-height:1.02; margin:0; }
      .bm-editorial-title em { display:block; color:var(--bm-accent-text); font-weight:500; font-family:Georgia,"Times New Roman",serif; font-style:italic; letter-spacing:-.06em; }
      .bm-editorial-lede { color:var(--bm-text2); margin:0 0 16px; font-size:16px; line-height:1.58; max-width:520px; }
      .bm-editorial-actions { min-width:0; align-self:end; }
      .bm-editorial-primary { transition:transform .2s,opacity .2s; }
      .bm-editorial-primary:hover { transform:translateY(-2px); opacity:.91; }
      .bm-hero-proof { margin-top:30px; position:relative; isolation:isolate; padding:0 5px; }
      .bm-proof-heading { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:6px; padding:0 5px; margin-bottom:8px; }
      .bm-proof-footer { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:4px 22px; position:relative; z-index:3; padding:12px 5px 0; }
      .bm-proof-footer figcaption { flex:1 1 240px; font-size:12px; max-width:510px; }
      .bm-proof-footer button { margin-inline:0; }
      .bm-hero-proof [data-story-kind="today"] { position:relative; display:grid; gap:0; isolation:isolate; min-width:0; overflow:visible; }
      .bm-hero-proof [data-story-kind="today"]::before { content:""; z-index:-1; position:absolute; inset:13% -2% 3%; pointer-events:none; border-radius:50%;
        background:radial-gradient(ellipse,var(--landing-stage-light),transparent 68%); }
      .bm-hero-proof [data-story-kind="today"] .bm-story-viewport { padding:8px 7px 22px; min-height:0; margin:0; overflow:visible; }
      .bm-hero-proof .bm-story-aura { display:none; }
      .bm-hero-proof .bm-decision-orbit { z-index:-1; inset:-1% -3% -15%; }
      .bm-hero-proof .bm-orbit-ring { border-color:var(--landing-stage-light); top:9%; left:-1%; width:102%; height:76%; opacity:.72; transform:rotate(-22deg); }
      .bm-hero-proof .bm-orbit-signal { top:0; right:0; width:24px; height:24px; background:transparent; box-shadow:none; border:0; opacity:.7; }
      .bm-hero-proof .bm-orbit-signal svg { width:23px; height:23px; }
      .bm-hero-proof .bm-native-device-today { transform:perspective(1500px) rotateY(-6deg) rotateX(2deg) rotateZ(-2deg); }
      .bm-hero-proof .bm-native-shell { padding:4px; border-radius:15px; background:linear-gradient(135deg,color-mix(in srgb,var(--bm-text) 22%,var(--bm-bg3)), var(--bm-bg3) 28%,color-mix(in srgb,var(--bm-bg3) 84%,var(--bm-text)) 98%); }
      .bm-hero-proof .bm-native-chrome { padding:10px 12px; border-radius:10px 10px 0 0; }
      .bm-native-workspace { display:grid; grid-template-columns:minmax(0,1fr); background:var(--bm-bg2); border-radius:0 0 10px 10px; }
      .bm-native-sidebar { display:none; }
      .bm-hero-proof .bm-native-body { border-radius:0 0 10px 10px; padding:16px 15px; }
      .bm-hero-proof .bm-ui-today-title { font-size:clamp(22px,6.5vw,32px); max-width:590px; letter-spacing:-.04em; }
      .bm-hero-proof .bm-ui-next { border-top:1px solid var(--bm-border); background:transparent; border-radius:0; padding:13px 0 0; margin-top:16px; }
      .bm-hero-proof .bm-ui-next .bm-ui-kicker { margin-bottom:5px; }
      .bm-hero-proof .bm-ui-next p:last-child { color:var(--bm-text); font-weight:600; }
      .bm-hero-proof .bm-native-laptop-base { width:104%; margin-left:-2%; height:9px; background:linear-gradient(to bottom,color-mix(in srgb,var(--bm-text) 27%,var(--bm-bg3)),var(--bm-bg3) 25%, color-mix(in srgb,var(--bm-text) 17%,var(--bm-bg3))); }
      .bm-hero-phone { min-width:0; width:min(66%,235px); justify-self:end; position:relative; z-index:2; margin-top:0; margin-right:24px; margin-bottom:18px; }
      .bm-hero-phone .bm-native-device-reflect { transform:perspective(1000px) rotateY(-5deg) rotateZ(5deg); }
      .bm-hero-phone .bm-native-shell { padding:5px; border-radius:28px; }
      .bm-hero-phone .bm-native-chrome { border-radius:22px 22px 0 0; padding:18px 10px 9px; position:relative; }
      .bm-hero-phone .bm-native-chrome::before { content:""; position:absolute; width:28%; height:4px; top:5px; left:36%; border-radius:8px; background:var(--bm-border2); }
      .bm-hero-phone .bm-native-brand { font-size:10px; }
      .bm-hero-phone .bm-native-sample { display:none; }
      .bm-hero-phone .bm-native-body { padding:14px 12px 20px; border-radius:0 0 22px 22px; }
      .bm-hero-phone .bm-ui-title { font-size:21px; }
      .bm-hero-phone .bm-ui-outcomes { gap:0; margin-top:12px; }
      .bm-hero-phone .bm-ui-outcomes > div { background:transparent; border-radius:0; border-top:1px solid var(--bm-border); padding:9px 0; font-size:12px; }
      .bm-hero-phone .bm-ui-receipt { border-top:1px solid var(--bm-border); padding-top:12px; color:var(--bm-text2); font-weight:500; }
      .bm-hero-illustration-label { font-size:10px; line-height:1.4; color:var(--bm-text2); margin:5px 0 0; }
      .bm-section-editorial { position:relative; }
      .bm-section-editorial > div:first-child { position:relative; }
      .bm-section-editorial h2 { letter-spacing:-.045em; }
      .bm-section-editorial .bm-story-figure { padding-inline:0; }
      .bm-context-sheet { border-radius:0; background:transparent; box-shadow:none; border-block:1px solid var(--bm-border); padding:22px 0; max-width:420px; }
      .bm-adapt-evidence { border-radius:0; background:transparent; padding:0 0 13px; border-bottom:1px solid var(--bm-border); }
      .bm-story-note { background:var(--bm-bg2); box-shadow:0 16px 38px -30px color-mix(in srgb,var(--bm-text) 32%,transparent); }
      .bm-scroll-indicator { position:fixed; top:0; left:0; height:2px; z-index:100; background:var(--bm-accent); transform-origin:left; pointer-events:none; }
      @media (min-width:640px) {
        .bm-hero-window { padding:55px 0 24px; }
        .bm-editorial-title { font-size:clamp(3.7rem,7vw,6.3rem); }
        .bm-editorial-copy { gap:24px; }
        .bm-hero-proof { margin-top:40px; }
        .bm-hero-proof [data-story-kind="today"] { grid-template-columns:minmax(0,1fr) minmax(180px,27%); align-items:center; gap:0; padding:15px 0 44px; }
        .bm-hero-proof [data-story-kind="today"] .bm-story-viewport { padding:12px 16px 24px 10px; }
        .bm-hero-proof .bm-native-device-today { transform:perspective(1600px) rotateY(-11deg) rotateX(3deg) rotateZ(-2.5deg); }
        .bm-hero-phone { width:min(100%,245px); margin-top:60px; margin-left:-8px; margin-right:28px; margin-bottom:-24px; justify-self:end; align-self:end; }
        .bm-hero-phone .bm-native-device-reflect { transform:perspective(1000px) rotateY(-8deg) rotateZ(6deg); }
        .bm-hero-phone .bm-native-shell { padding:6px; }
        .bm-hero-phone .bm-native-body { padding:16px 14px 22px; }
        .bm-hero-phone .bm-ui-title { font-size:23px; }
        .bm-hero-proof .bm-native-body { padding:23px 23px 28px; }
        .bm-hero-proof .bm-ui-today-title { font-size:clamp(26px,3.6vw,45px); }
        .bm-hero-proof .bm-orbit-ring { left:9%; width:86%; height:76%; }
        .bm-hero-proof .bm-orbit-signal { width:34px; height:34px; right:4%; }
        .bm-hero-proof .bm-orbit-signal svg { width:29px; height:29px; }
      }
      @media (min-width:1024px) {
        .bm-editorial-copy { grid-template-columns:minmax(0,1.53fr) minmax(0,1fr); align-items:end; column-gap:60px; row-gap:14px; }
        .bm-editorial-kicker { grid-column:1/-1; }
        .bm-editorial-actions { padding-bottom:3px; }
        .bm-editorial-title { font-size:clamp(4.5rem,6.55vw,6rem); }
        .bm-editorial-lede { font-size:18px; }
        .bm-native-workspace { grid-template-columns:152px minmax(0,1fr); }
        .bm-native-sidebar { display:block; min-width:0; color:var(--bm-text2); padding:20px 12px; font-size:12px; border-right:1px solid var(--bm-border); }
        .bm-native-sidebar p { color:var(--bm-text); font-weight:600; font-size:12px; margin:0 0 14px; padding:0 7px; }
        .bm-native-sidebar span { display:block; border-radius:6px; padding:7px 9px; margin:2px 0; }
        .bm-native-sidebar .bm-sidebar-current { color:var(--bm-text); background:var(--bm-bg3); }
        .bm-native-sidebar .bm-sidebar-current::before { content:'•'; color:var(--bm-accent-text); margin-right:7px; }
        .bm-hero-proof .bm-native-shell { padding:5px; border-radius:17px; }
        .bm-hero-proof .bm-native-body { padding:28px 33px 31px; }
        .bm-hero-proof .bm-ui-today-title { max-width:510px; }
        .bm-hero-proof .bm-native-laptop-base { height:13px; }
        .bm-hero-phone .bm-native-shell { padding:6px; border-radius:29px; }
        .bm-hero-phone .bm-native-body { padding:14px 15px 22px; }
        .bm-hero-phone { margin-right:34px; margin-top:115px; width:min(100%,245px); }
        .bm-hero-proof { margin-top:45px; }
      }
      @media(max-width:359px) {
        .bm-hero-window { padding-top:16px; }
        .bm-editorial-title { font-size:2.4rem; }
        .bm-editorial-kicker { font-size:10px; letter-spacing:.075em; white-space:nowrap; }
        .bm-editorial-copy { gap:10px; }
        .bm-editorial-lede { font-size:15px; margin-bottom:12px; }
        .bm-editorial-actions > div { flex-wrap:nowrap; column-gap:9px; }
        .bm-editorial-actions .bm-editorial-primary { font-size:13px; padding-inline:12px; gap:6px; white-space:nowrap; }
        .bm-editorial-actions > div > a:last-child { padding-inline:0; font-size:13px; white-space:nowrap; }
        .bm-hero-proof { margin-top:18px; }
        .bm-proof-heading { flex-wrap:nowrap; gap:5px; padding-inline:2px; }
        .bm-proof-heading > p, .bm-proof-heading > span { font-size:10px; white-space:nowrap; }
        .bm-hero-proof .bm-ui-today-title { font-size:22px; }
        .bm-hero-phone { width:min(71%,225px); }
      }
      @media (prefers-reduced-motion: no-preference) {
        [data-product-motion][data-motion-active="true"] [data-hero-phone] {
          transform:translateY(var(--hero-phone-y,0px)) rotate(var(--hero-phone-turn,0deg));
        }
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

export default function LandingPageClient() {
  const [demoOpen, setDemoOpen] = useState(false);
  useEffect(() => { track("landing_view"); }, []);
  const scrollIndicator = useRef<HTMLDivElement>(null);
  const navbar = useRef<HTMLElement>(null);

  // Existing scroll indicator and nav decoration are DOM-only. Avoid rerendering
  // the full landing and its ambient artwork on every scroll event.
  useEffect(() => {
    let raf = 0;
    const update = () => {
      raf = 0;
      const scrollTop = window.scrollY;
      const docHeight = document.documentElement.scrollHeight - window.innerHeight;
      const progress = docHeight > 0 ? Math.max(0, Math.min(1, scrollTop / docHeight)) : 0;
      if (scrollIndicator.current) scrollIndicator.current.style.transform = `scaleX(${progress})`;
      navbar.current?.classList.toggle("bm-nav-scrolled", scrollTop > 32);
    };
    const queue = () => { if (!raf) raf = window.requestAnimationFrame(update); };
    window.addEventListener("scroll", queue, { passive: true });
    window.addEventListener("resize", queue, { passive: true });
    queue();
    return () => {
      window.removeEventListener("scroll", queue);
      window.removeEventListener("resize", queue);
      if (raf) window.cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <div className="bm-landing-skin min-h-screen flex flex-col" style={landingShellStyle}>
      <LandingAestheticLayer />

      {/* Scroll progress bar */}
      <div
        ref={scrollIndicator}
        aria-hidden="true"
        className="bm-scroll-indicator"
        style={{ width: "100%", transform: "scaleX(0)" }}
      />

      {/* Navbar */}
      <nav
        ref={navbar}
        className="relative z-50 mx-auto flex h-16 w-full max-w-[1280px] items-center justify-between gap-3 px-4 sm:px-8 lg:h-20"
        style={{
          background: "var(--landing-nav-bg)",
          backdropFilter: "blur(20px) saturate(150%)",
          WebkitBackdropFilter: "blur(20px) saturate(150%)",
          position: "relative",
          zIndex: 50,
        }}
      >
        <div className="flex items-center gap-2">
          <BrandMark size={32} href="/" />
          <span className="font-bold text-base tracking-tight text-[var(--bm-text)]">BuildMind</span>
        </div>

        <div className="hidden md:flex items-center gap-6 text-sm text-[var(--bm-text2)]">
          <a href="#how" className="hover:text-[var(--bm-text)] transition-colors">How it works</a>
          <a href="#features" className="hover:text-[var(--bm-text)] transition-colors">Features</a>
          <a href="#break" className="hover:text-[var(--bm-text)] transition-colors">Stress-test</a>
          <a href="#pricing" className="hover:text-[var(--bm-text)] transition-colors">Pricing</a>
        </div>

        <div className="flex shrink-0 items-center gap-2 sm:gap-3">
          <Link href="/auth/login" className="inline-flex min-h-11 items-center rounded-md px-2 text-sm text-[var(--bm-text2)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 sm:px-3">Log in</Link>
          <Link href="/auth/login?tab=signup" className="inline-flex min-h-11 items-center rounded-md px-3 text-sm font-semibold text-[var(--bm-text)] hover:bg-[var(--bm-bg3)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">
            <span>Start free</span>
          </Link>
        </div>
      </nav>

      {/* An editorial value statement, followed by a coherent physical device scene. SSR-first. */}
      <section aria-labelledby="landing-hero-title" className="bm-hero-section px-5 pb-8 sm:px-8 sm:pb-14 lg:px-12">
        <div className="bm-hero-window">
          <div className="bm-editorial-copy">
            <p className="bm-editorial-kicker">Founder intelligence / daily execution</p>
            <h1 id="landing-hero-title" className="bm-editorial-title">Less noise.<em>One clear next move.</em></h1>
            <div className="bm-editorial-actions">
              <p className="bm-editorial-lede">BuildMind recommends your next task, prepares the work, and adapts to your recorded results.</p>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <Link href="/try" className="bm-editorial-primary inline-flex min-h-12 items-center justify-center gap-3 rounded-md px-5 text-center text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--bm-text)]"
                  style={{background:"var(--bm-accent)",color:"var(--bm-on-accent)"}}>
                  Try interactive demo <ArrowRight size={15} aria-hidden="true" />
                </Link>
                <Link href="/auth/login?tab=signup" onClick={() => track("landing_cta_click")} className="inline-flex min-h-11 items-center rounded-md px-1 text-center text-sm font-semibold text-[var(--bm-text)] underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">
                  Start free
                </Link>
              </div>
              <p className="mb-0 mt-3 text-xs leading-relaxed text-[var(--bm-text2)]">Try a sample without an account.</p>
            </div>
          </div>
          <LandingProductProof />
        </div>
        <p className="mx-auto mt-4 max-w-[1200px] text-center text-xs leading-relaxed text-[var(--bm-text2)]">Early access. Built by a solo founder in Ghana, with real founders shaping what comes next.</p>
      </section>

      {/* A single illustrative founder journey: context, action, reflection, adaptation. */}
      <section id="how" aria-labelledby="landing-how-title" className="bm-section-editorial relative z-[1] bg-[var(--bm-bg)] px-5 py-12 sm:px-8 sm:py-20">
        <div className="mx-auto max-w-[1080px]">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-[var(--bm-accent-text)]">How BuildMind works</p>
          <h2 id="landing-how-title" className="mb-3 text-[clamp(1.75rem,3.6vw,2.5rem)] font-semibold leading-tight tracking-tight text-[var(--bm-text)]">Turn uncertainty into the next decision.</h2>
          <p className="mb-7 max-w-2xl text-base leading-relaxed text-[var(--bm-text2)]">A goal becomes a task. What you learn changes what comes next.</p>
          <DayTimeline />
          <button type="button" onClick={() => { track("demo_play"); setDemoOpen(true); }} className="mt-4 inline-flex min-h-11 items-center gap-2 text-sm font-medium text-[var(--bm-accent-text)] underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">
            <Play size={13} aria-hidden="true" /> Watch the 30-second walkthrough
          </button>
          <p className="mt-5 max-w-3xl text-sm leading-relaxed text-[var(--bm-text2)]">Your context, your decisions. BuildMind does not watch your screen or contact people for you.</p>
        </div>
      </section>

      <WorkSection />

      {/* Useful product capabilities, grouped by founder jobs rather than a wall of badges. */}
      <section id="features" aria-labelledby="landing-features-title" className="bm-section-editorial relative z-[1] bg-[var(--bm-bg)] px-5 py-12 sm:px-8 sm:py-20">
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
      <section id="break" aria-labelledby="landing-break-title" className="bm-section-editorial relative z-[1] bg-[var(--bm-bg)] px-5 py-12 sm:px-8 sm:py-20">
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
      <section aria-labelledby="landing-final-title" className="bm-section-editorial relative z-[1] bg-[var(--bm-bg)] px-5 py-12 sm:px-8 sm:py-20">
        <div className="mx-auto max-w-[760px] text-center">
          <h2 id="landing-final-title" className="font-display italic text-[clamp(2rem,4vw,3rem)] font-bold leading-[1.1] tracking-tight text-[var(--bm-text)]">Make the next decision count.</h2>
          <p className="mx-auto mb-6 mt-4 max-w-xl text-[15px] leading-relaxed text-[var(--bm-text2)]">Explore an example first, then bring your own startup when you are ready.</p>
          <div className="flex flex-wrap justify-center gap-3">
            <Link href="/try" className="inline-flex min-h-12 items-center justify-center gap-2 rounded-md px-5 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" style={{background:"var(--bm-accent)",color:"var(--bm-on-accent)"}}>Try interactive demo <ArrowRight size={15} aria-hidden="true" /></Link>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="relative z-[1] bg-[var(--bm-bg)] px-5 py-10 text-center text-sm text-[var(--bm-text2)] sm:px-8 sm:py-12">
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
