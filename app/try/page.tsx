"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, Copy } from "lucide-react";
import { BrandMark } from "@/components/layout/logo";
import { Button } from "@/components/ui/button";
import { SAMPLE_STAGES, STAGE_SAMPLES, type SampleStage } from "@/lib/preview/stageSample";
import { trackActionPreviewStep } from "@/lib/funnel/source";

const SIGNUP = "/auth/login?tab=signup";

export default function TryPage() {
  const [stage, setStage] = useState<SampleStage>("Idea");
  const [drafts, setDrafts] = useState<Partial<Record<SampleStage, string>>>({});
  const [copyStatus, setCopyStatus] = useState("");
  const revision = useRef(0);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const viewed = useRef(false);
  const copied = useRef(false);
  const signupClicked = useRef(false);
  const payload = STAGE_SAMPLES[stage];
  const draft = drafts[stage] ?? payload.draft;

  useEffect(() => {
    if (!viewed.current) {
      viewed.current = true;
      trackActionPreviewStep("action_preview_view");
    }
  }, []);

  const signup = () => {
    if (!signupClicked.current) {
      signupClicked.current = true;
      trackActionPreviewStep("action_preview_signup_click");
    }
  };

  const resetCopy = () => {
    revision.current++;
    setCopyStatus("");
  };

  const copy = async () => {
    const attempt = ++revision.current;
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(draft);
      if (attempt !== revision.current) return;
      setCopyStatus("Copied. Paste it wherever you work.");
      if (!copied.current) {
        copied.current = true;
        trackActionPreviewStep("action_preview_copy");
      }
    } catch {
      if (attempt !== revision.current) return;
      textarea.current?.focus();
      textarea.current?.select();
      setCopyStatus("Couldn’t copy automatically. Select and copy the draft manually.");
    }
  };

  return (
    <div className="min-h-screen bm-bg bm-text">
      <header className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-4 sm:px-6 sm:py-5">
        <div className="flex items-center gap-2">
          <BrandMark size={24} href="/" />
          <Link href="/" className="text-sm font-semibold">BuildMind</Link>
        </div>
        <Link href={SIGNUP} onClick={signup} className="rounded-md border border-[var(--bm-border2)] px-3 py-2.5 text-sm font-medium bm-text hover:bg-[var(--bm-bg3)]">
          Create account
        </Link>
      </header>

      <main className="mx-auto max-w-3xl px-4 pb-12 pt-4 sm:px-6 sm:pt-8">
        <p className="text-xs font-medium uppercase tracking-wider text-[var(--bm-accent)]">Free example · no signup</p>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">Try one action for your startup.</h1>
        <p className="mt-2 text-sm leading-relaxed bm-text2">Pick your stage, adapt a ready-to-use draft, and see what to record after you act. This is a fixed example, not an AI-generated recommendation.</p>

        <fieldset className="mt-5">
          <legend className="mb-2 text-sm font-medium bm-text">Your startup stage</legend>
          <div className="flex flex-wrap gap-2">
            {SAMPLE_STAGES.map(s => (
              <button key={s} type="button" aria-pressed={stage === s}
                onClick={() => { if (s !== stage) { resetCopy(); setStage(s); } }}
                className={`min-h-10 rounded-md border px-3 text-sm font-medium transition-colors ${stage === s
                  ? "border-[var(--bm-accent)] bg-[var(--bm-accent-dim)] bm-text"
                  : "border-[var(--bm-border2)] bm-text2 hover:bg-[var(--bm-bg3)]"}`}>
                {s}
              </button>
            ))}
          </div>
        </fieldset>

        <section className="mt-4 rounded-[var(--r-xl)] border border-[var(--bm-border2)] bm-bg2 p-4 sm:p-6" aria-labelledby="sample-action">
          <p className="text-xs font-medium uppercase tracking-wider text-[var(--bm-accent)]">Today's sample action</p>
          <h2 id="sample-action" className="mt-2 text-xl font-semibold leading-snug sm:text-2xl">{payload.action}</h2>
          <p className="mt-2 text-sm leading-relaxed bm-text2">{payload.why}</p>

          <div className="ph-no-capture mt-5 border-t border-[var(--bm-border2)] pt-4">
            <label htmlFor="sample-draft" className="text-sm font-semibold bm-text">{payload.draftLabel}</label>
            <p id="draft-help" className="mb-2 mt-1 text-xs leading-relaxed bm-text2">Replace the brackets with your own details. Edits are local to this page. BuildMind does not submit the draft or save it to an account.</p>
            <textarea ref={textarea} id="sample-draft" aria-describedby="draft-help" rows={5} value={draft}
              onChange={e => { resetCopy(); setDrafts(prev => ({ ...prev, [stage]: e.target.value })); }}
              className="ph-no-capture ph-mask ph-ignore-input rr-block rr-mask block w-full resize-y rounded-md border border-[var(--bm-border2)] bm-bg px-3 py-3 text-sm leading-relaxed bm-text focus:outline-none focus:ring-2 focus:ring-[var(--bm-accent)]" />
            <div className="mt-2 flex flex-wrap items-center gap-3">
              <Button type="button" variant="secondary" onClick={copy} disabled={!draft.trim()}>
                <Copy size={15} aria-hidden="true" /> Copy draft
              </Button>
              <span role="status" className="text-xs leading-relaxed bm-text2">{copyStatus}</span>
            </div>
          </div>

          <div className="mt-4 rounded-md border border-[var(--bm-border2)] bg-[var(--bm-bg3)] px-3 py-3">
            <p className="text-sm font-semibold bm-text">What to record afterwards</p>
            <p className="mt-1 text-sm leading-relaxed bm-text2">{payload.evidence}</p>
          </div>
        </section>

        <section className="mt-4 flex flex-col gap-3 rounded-[var(--r-xl)] border border-[var(--bm-border2)] bm-bg2 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5" aria-labelledby="personalized">
          <div className="min-w-0">
            <h2 id="personalized" className="text-base font-semibold">Ready for your own next action?</h2>
            <p className="mt-1 max-w-md text-sm leading-relaxed bm-text2">Create a free account to set up your project, get recommendations and check in on what actually happened. No card required.</p>
          </div>
          <Link href={SIGNUP} onClick={signup}
            className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-md bg-[var(--bm-accent)] px-4 text-sm font-semibold text-[var(--bm-on-accent)] hover:bg-[var(--bm-accent2)]">
            Start free <ArrowRight size={16} aria-hidden="true" />
          </Link>
        </section>
        <Link href="/break" className="mt-4 inline-block text-sm bm-text2 underline underline-offset-4">Or try the startup stress-test</Link>
      </main>
    </div>
  );
}
