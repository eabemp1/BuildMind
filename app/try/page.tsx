"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, Copy, Download, RotateCcw, Check, PencilLine, LockKeyhole } from "lucide-react";
import { BrandMark } from "@/components/layout/logo";
import { Button } from "@/components/ui/button";
import { SAMPLE_STAGES, STAGE_SAMPLES, type SampleStage } from "@/lib/preview/stageSample";
import { trackActionPreviewStep } from "@/lib/funnel/source";
import { AUDIENCE_LIMIT, GOAL_LIMIT, EXAMPLE_AUDIENCE, KIT, customerKit, limitField } from "@/lib/preview/customerKit";
import styles from "./kit.module.css";

const PRIVATE = "ph-no-capture ph-mask ph-ignore-input rr-block rr-mask";
const SIGNUP = "/auth/login?tab=signup";

export default function TryPage() {
  const [stage, setStage] = useState<SampleStage>("Idea");
  const [audience, setAudience] = useState("");
  const [goal, setGoal] = useState("");
  const [drafts, setDrafts] = useState<Partial<Record<SampleStage, { text: string; template: string }>>>({});
  const [undo, setUndo] = useState<{ text: string; template: string } | null>(null);
  const [copyStatus, setCopyStatus] = useState("");
  const revision = useRef(0);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const viewed = useRef(false);
  const copied = useRef(false);
  const signupClicked = useRef(false);
  const payload = STAGE_SAMPLES[stage];
  const kit = KIT[stage];
  const template = customerKit(stage, audience, goal);
  const edit = drafts[stage];
  const draft = edit?.text ?? template;
  const changed = edit && edit.template !== template;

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
      selectDraft("Couldn’t copy automatically.");
    }
  };

  function selectDraft(reason: string) {
    textarea.current?.focus();
    textarea.current?.select();
    setCopyStatus(reason + " Copy the selected text manually.");
  }

  function download() {
    resetCopy();
    let url: string | undefined;
    try {
      url = URL.createObjectURL(new Blob([draft], { type: "text/plain;charset=utf-8" }));
      const link = document.createElement("a");
      link.download = "buildmind-" + stage.toLowerCase() + ".txt";
      link.href = url;
      link.click();
      setCopyStatus("Text file requested.");
    } catch {
      selectDraft("Download unavailable.");
    } finally {
      if (url) {
        const href = url;
        window.setTimeout(() => URL.revokeObjectURL(href), 1000);
      }
    }
  }

  function changeContext(which: "audience" | "goal", value: string) {
    resetCopy();
    if (which === "audience") setAudience(limitField(value, AUDIENCE_LIMIT));
    else setGoal(limitField(value, GOAL_LIMIT));
  }

  function restore() {
    resetCopy();
    setDrafts(prev => ({ ...prev, [stage]: undo ?? undefined }));
    setUndo(edit ?? null);
    textarea.current?.focus();
  }

  return (
    <div className={styles.page}>
      <header className={styles.bar}>
        <div><BrandMark size={26} href="/" /><Link href="/">BuildMind</Link></div>
        <Link href={SIGNUP} onClick={signup}>Create account <ArrowRight size={15} aria-hidden /></Link>
      </header>
      <main className={styles.main}>
        <p className={styles.eyebrow}>Free sample · No account needed</p>
        <h1>First customer toolkit</h1>
        <p className={styles.intro}>Pick a stage and edit a sample. This is a template, not an AI-generated recommendation.</p>

        <fieldset className={styles.stages}>
          <legend className="sr-only">Your startup stage</legend>
          {SAMPLE_STAGES.map(s => (
            <button key={s} type="button" aria-pressed={stage === s} aria-controls="kit-output"
              onClick={() => {
                if (s === stage) return;
                resetCopy();
                setUndo(null);
                setStage(s);
              }}>
              {stage === s && <Check size={15} aria-hidden />}{s}
            </button>
          ))}
        </fieldset>

        <div className={styles.workspace}>
          <section aria-labelledby="sample-action" className={styles.context}>
            <h2 id="sample-action">{payload.action}</h2>
            <p className={styles.reason}>{payload.why}</p>
            <div className={PRIVATE + " " + styles.inputs}>
              <label htmlFor="kit-audience">Audience <span>Optional</span></label>
              <input id="kit-audience" type="text" className={PRIVATE} autoComplete="off" spellCheck={false}
                placeholder={EXAMPLE_AUDIENCE} maxLength={AUDIENCE_LIMIT} value={audience}
                aria-describedby="kit-privacy" onChange={e => changeContext("audience", e.target.value)} />
              <label htmlFor="kit-goal">Learning goal <span>Optional</span></label>
              <input id="kit-goal" type="text" className={PRIVATE} autoComplete="off" spellCheck={false}
                placeholder="What do you want to learn?" maxLength={GOAL_LIMIT} value={goal}
                aria-describedby="kit-privacy" onChange={e => changeContext("goal", e.target.value)} />
              <p id="kit-privacy"><LockKeyhole aria-hidden size={14} />Your text stays on this page. Copy or download it before leaving.</p>
            </div>
          </section>

          <section id="kit-output" className={styles.output} aria-labelledby="draft-label">
            <div className={styles.title}>
              <label id="draft-label" htmlFor="sample-draft" aria-live="polite">{kit.title}</label>
              <PencilLine size={18} aria-hidden />
            </div>
            <div className={styles.actions}>
              <Button type="button" onClick={copy} disabled={!draft.trim()}>
                <Copy size={16} aria-hidden /> Copy draft
              </Button>
              <Button type="button" variant="secondary" onClick={download} disabled={!draft.trim()}>
                <Download size={16} aria-hidden /> Save .txt
              </Button>
              {(edit || undo) && <button type="button" onClick={restore}><RotateCcw size={14} aria-hidden />
                {undo ? "Undo reset" : changed ? "Use updated draft" : "Reset draft"}
              </button>}
            </div>
            <p role="status" className={styles.status}>{copyStatus}</p>
            <p id="draft-help" aria-live="polite">{changed ? "Your edits are protected. Use the updated draft to apply the new details." :
              edit ? "Your edits stay with this stage until you leave." :
              stage === "Launch" ? "Edit the invitation and add your product link before sending." :
              stage === "Revenue" ? "Replace the brackets with your offer before the conversation." :
              "Edit any part of this draft before you use it."}</p>
            <div className={PRIVATE}>
              <textarea key={stage} ref={textarea} id="sample-draft" aria-describedby="draft-help" rows={11} value={draft}
                autoComplete="off" spellCheck={false} className={PRIVATE}
                onChange={e => {
                  const text = e.target.value;
                  resetCopy();
                  setUndo(null);
                  setDrafts(prev => ({ ...prev, [stage]: text === template ? undefined : { text, template: edit?.template ?? template } }));
                }} />
            </div>
          </section>
          <div className={styles.evidence}>
            <p className={styles.mobileReason}>{payload.why}</p>
            <h3>What to record afterwards</h3>
            <p>{payload.evidence}</p>
            <details key={stage}><summary>Original example · {payload.draftLabel}</summary><p>{payload.draft}</p></details>
          </div>
        </div>

        <section className={styles.signup} aria-labelledby="personalized">
          <div>
            <h2 id="personalized">Ready for your own next action?</h2>
            <p>Create a free account for project recommendations and check-ins. No card required.</p>
          </div>
          <Link href={SIGNUP} onClick={signup}>Start free <ArrowRight size={16} aria-hidden /></Link>
        </section>
        <Link href="/break" className={styles.more}>Or try the startup stress-test</Link>
      </main>
    </div>
  );
}
