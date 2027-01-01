import { ArrowDownRight, Clock, Target } from "lucide-react";

// Read-only, illustrative rendering of the existing Today workflow. The task
// and reason originated in a signed, synthetic /today fixture. This native
// panel deliberately has no imitation buttons, live metrics or network calls.
export default function LandingProductProof() {
  return (
    <figure
      className="m-0 min-w-0 overflow-hidden rounded-2xl border border-[var(--bm-border2)]"
      aria-labelledby="landing-proof-title"
      style={{
        background: "color-mix(in srgb, var(--bm-bg2) 88%, var(--bm-bg3))",
        boxShadow: "0 12px 36px rgba(0,0,0,.12)",
      }}
    >
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-[var(--bm-border)] px-3 py-3 sm:px-5">
        <div className="flex min-w-0 items-center gap-2">
          <Target size={16} aria-hidden="true" className="shrink-0 text-[var(--bm-accent-text)]" />
          <p id="landing-proof-title" className="m-0 text-sm font-semibold text-[var(--bm-text)]">Today</p>
          <span aria-hidden="true" className="h-1 w-1 shrink-0 rounded-full bg-[var(--bm-border2)]" />
          <span className="text-xs text-[var(--bm-text2)]">Validation</span>
        </div>
        <span className="text-[11px] font-medium tracking-wide text-[var(--bm-text2)]">Illustrative sample</span>
      </div>

      <div className="p-3 sm:p-5">
        <div
          className="rounded-xl border border-[var(--bm-accent-bd)] p-3 sm:p-5"
          style={{ background: "var(--bm-accent-dim)" }}
        >
          <div className="mb-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--bm-accent-text)]">Your next action</span>
            <span className="inline-flex items-center gap-1 text-xs text-[var(--bm-text2)]"><Clock size={12} aria-hidden="true" /> 15 min focus</span>
          </div>
          <h2 className="m-0 text-lg font-semibold leading-[1.3] tracking-tight text-[var(--bm-text)] sm:text-[26px]">
            Interview three independent café owners.
          </h2>
          <div className="mt-3 border-t border-[var(--bm-accent-bd)] pt-3">
            <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--bm-accent-text)]">Why this</p>
            <p className="m-0 text-sm leading-relaxed text-[var(--bm-text)]">Confirm real behavior, not just interest.</p>
          </div>
        </div>

        <div className="mt-4 grid min-w-0 gap-3 sm:grid-cols-2 sm:gap-5">
          <div className="min-w-0">
            <p className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-[var(--bm-text)]">
              <ArrowDownRight size={14} aria-hidden="true" className="shrink-0 text-[var(--bm-accent-text)]" /> First move
            </p>
            <p className="m-0 text-sm leading-relaxed text-[var(--bm-text2)]">Ask one owner how their last booking was handled.</p>
          </div>
          <div className="min-w-0 border-t border-[var(--bm-border)] pt-3 sm:border-l sm:border-t-0 sm:pl-5 sm:pt-0">
            <p className="mb-1 text-xs font-semibold text-[var(--bm-text)]">Evidence to record</p>
            <p className="m-0 text-sm leading-relaxed text-[var(--bm-text2)]">What the owners actually did and said.</p>
          </div>
        </div>
      </div>
      <figcaption className="border-t border-[var(--bm-border)] px-3 py-2.5 text-xs leading-relaxed text-[var(--bm-text2)] sm:px-5">
        Sample project, not a live workspace. Your recommendation changes with your own context.
      </figcaption>
    </figure>
  );
}
