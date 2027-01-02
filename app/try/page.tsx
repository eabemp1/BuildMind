"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, Copy, Download, RotateCcw, Check, PencilLine, LockKeyhole, ArrowLeft } from "lucide-react";
import { BrandMark } from "@/components/layout/logo";
import { Button } from "@/components/ui/button";
import { SAMPLE_STAGES, STAGE_SAMPLES, type SampleStage } from "@/lib/preview/stageSample";
import { trackActionPreviewStep } from "@/lib/funnel/source";
import { AUDIENCE_LIMIT, GOAL_LIMIT, DESCRIPTION_LIMIT, EXAMPLE, KIT, NOTE_LIMIT, adapt, briefFor, customerKit, limitField, outcomes, recommendation, type Outcome } from "@/lib/preview/customerKit";
import WorksheetReading from "./WorksheetReading";
import { interpret, type Fields } from "@/lib/preview/worksheetReading";
import styles from "./kit.module.css";

const PRIVATE = "ph-no-capture ph-mask ph-ignore-input rr-block rr-mask";
const SIGNUP = "/auth/login?tab=signup";

export default function TryPage() {
  const [step, setStep] = useState(0);
  const [taskOverride, setTaskOverride] = useState("");
  const [description, setDescription] = useState("");
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [values, setValues] = useState<Fields>({});
  const [checking, setChecking] = useState(false);
  const details = checking ? values : null;
  const [notes, setNotes] = useState<Partial<Record<SampleStage, { context: string; text: string }>>>({});
  const [confirm, setConfirm] = useState<"draft" | "all" | null>(null);
  const [invalid, setInvalid] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const focusAfterMove = useRef(false);
  const [stage, setStage] = useState<SampleStage>("Idea");
  const [audience, setAudience] = useState("");
  const [goal, setGoal] = useState("");
  const [drafts, setDrafts] = useState<Partial<Record<SampleStage, { text: string; template: string }>>>({});
  const [undo, setUndo] = useState<{ text: string; template: string } | null>(null);
  const [copyStatus, setCopyStatus] = useState("");
  const [manual, setManual] = useState(false);
  const manualText = useRef<HTMLTextAreaElement>(null);
  const revision = useRef(0);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const viewed = useRef(false);
  const copied = useRef(false);
  const signupClicked = useRef(false);
  const payload = STAGE_SAMPLES[stage];
  const kit = KIT[stage];
  const brief = briefFor(stage, audience, goal, description, taskOverride);
  const plan = recommendation(brief);
  const reading = details && interpret(stage, details);
  const result = reading && typeof reading !== "string" ? { ...reading, goal: brief.focus } : outcome ? adapt(brief, outcome) : null;
  const resultLabel = reading && typeof reading !== "string" ? reading.summary : outcome ? outcomes[outcome] : "";
  const template = customerKit(stage, audience, goal, description, taskOverride);
  const contextKey = JSON.stringify([stage, brief.startup, brief.group, brief.focus, brief.task]);
  const entry = notes[stage];
  const note = entry?.context === contextKey ? entry.text : "";
  const edit = drafts[stage];
  const draft = edit?.text ?? template;
  const changed = edit && edit.template !== template;
  // One source for copy, manual selection and the downloaded file. Never
  // turn a free-text observation or a partial reading into a selected result.
  const reflection = step === 2 && (result || note.trim()) ? [
    draft, "", "Reflexion demo · Illustrative only", plan.action,
    ...(result ? ["Selected result · " + resultLabel] : ["No result selected"]),
    ...(result && details && stage === "Growth"
      ? ["Reached / started / finished · " + [details.reached, details.started, details.finished].join(" / ")] : []),
    ...(result && details && stage === "Revenue"
      ? ["Cost per use × monthly uses · " + details.cost + " × " + details.frequency] : []),
    ...(note.trim() ? ["Observation · " + note.trim()] : []),
    ...(result ? ["Next action · " + result.next, "Why · " + result.reason] : []),
  ].join("\n") : "";
  useEffect(() => {
    if (!manual) return;
    manualText.current?.focus();
    manualText.current?.select();
  }, [manual]);
  const progress = ["Your context", "Today’s action", "Reflect and adapt"];
  const safe = { className: PRIVATE, autoComplete: "off", spellCheck: false };

  function move(next: number) {
    resetCopy();
    setConfirm(null);
    setInvalid(false);
    focusAfterMove.current = next !== step;
    if (next === step) heading.current?.focus();
    setStep(next);
  }

  // Focus only when the next screen mounts. A delayed animation frame can
  // steal a selection from someone who has already started editing.
  useEffect(() => {
    if (!focusAfterMove.current) return;
    focusAfterMove.current = false;
    heading.current?.focus({ preventScroll: true });
    if (document.scrollingElement) document.scrollingElement.scrollTop = 0;
  }, [step]);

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
    setManual(false);
  };

  const copy = async () => {
    setManual(false);
    const attempt = ++revision.current;
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(step === 2 ? reflection : draft);
      if (attempt !== revision.current) return;
      setCopyStatus("Copied. Paste it wherever you work.");
      if (step === 1 && !copied.current) {
        copied.current = true;
        trackActionPreviewStep("action_preview_copy");
      }
    } catch {
      if (attempt !== revision.current) return;
      selectDraft("Couldn’t copy automatically.");
    }
  };

  function selectDraft(reason: string) {
    if (step === 2) setManual(true);
    else {
      textarea.current?.focus();
      textarea.current?.select();
    }
    setCopyStatus(reason + " Copy the selected text manually.");
  }

  function download() {
    resetCopy();
    let url: string | undefined;
    try {
      const content = step === 2 ? reflection : draft;
      url = URL.createObjectURL(new Blob([content], { type: "text/plain;charset=utf-8" }));
      const link = document.createElement("a");
      link.download = "buildmind-" + stage.toLowerCase() + (step === 2 ? "-reflection.txt" : ".txt");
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

  function clearResult() {
    resetCopy();
    setConfirm(null);
    setChecking(false);
    setValues({});
    setOutcome(null);
    setInvalid(false);
  }

  function clearAll() {
    setDescription("");
    setTaskOverride("");
    setAudience("");
    setGoal("");
    setNotes({});
    setChecking(false);
    setValues({});
    setOutcome(null);
    setStage("Idea");
    setDrafts({});
    setUndo(null);
    move(0);
  }

  function restore() {
    clearResult();
    setDrafts(prev => ({ ...prev, [stage]: undo ?? undefined }));
    setUndo(edit ?? null);
    textarea.current?.focus();
  }

  const reset = <button type="button" className={styles.link} onClick={() => setConfirm("all")}>
    <RotateCcw aria-hidden size={14} /> Start over
  </button>;

  return (
    <div className={styles.page}>
      <header className={styles.bar}>
        <div><BrandMark size={26} href="/" /><Link href="/">BuildMind</Link></div>
        <Link href={SIGNUP} prefetch={false} onClick={signup}>Create account <ArrowRight size={15} aria-hidden /></Link>
      </header>
      <main className={styles.main + " " + PRIVATE}>
        <noscript>
          <style>{".try-interactive{display:none!important}"}</style>
          <h1>Try a problem interview</h1>
          <p>Illustrative sample · No signup. Enable JavaScript to edit or change stage.</p>
          <p>{plan.action} {plan.why}</p>
          <pre className={styles.plain}>{template}</pre>
          <p>If nobody answers, ask for a warm introduction. If someone agrees, book an interview. An invitation is still an open question.</p>
        </noscript>
        <div className="try-interactive" data-step={step}>
          <div className={styles.rail}>
            <ol aria-label="Demo progress">
              {progress.map((label, i) => <li key={label} aria-current={step === i ? "step" : undefined}>
                <span>{i < step ? <Check size={15} aria-hidden /> : i + 1}</span>{label}
              </li>)}
            </ol>
            {(step !== 0 || description || goal || audience || taskOverride || Object.keys(drafts).length > 0) && reset}
          </div>
          {confirm === "all" && <div className={styles.alert} role="group" aria-label="Confirm reset">
            <strong>Clear all local inputs, edits and notes?</strong>
            <button type="button" autoFocus onClick={() => setConfirm(null)}>Keep working</button>
            <button type="button" onClick={clearAll}>Clear everything</button>
          </div>}
          <div className={styles.top}>
            <p className={styles.kicker}>Reflexion demo · No signup</p>
            <h1 ref={heading} tabIndex={-1}>{["What should you do next?", "Your next move", "What happened?"][step]}</h1>
            <p>Fixed rules, no live AI. Your inputs stay here until you leave or reset.</p>
          </div>

          {step === 0 && <div className={styles.grid}>
            <section className={styles.panel} aria-label="Startup context">
              {brief.sample && <button type="button" className={styles.sample} onClick={() => move(1)}>Use sample startup <ArrowRight size={15} aria-hidden /></button>}
              <label htmlFor="kit-description">Describe your startup in one sentence</label>
              <textarea {...safe} id="kit-description" rows={3} maxLength={DESCRIPTION_LIMIT} value={description}
                placeholder="We help shop owners to check inventory before they reorder."
                aria-invalid={invalid} aria-describedby="input-hint"
                onChange={e => { clearResult(); setDescription(limitField(e.target.value, DESCRIPTION_LIMIT)); }} />
              <small id="input-hint">{invalid ? "Enter a short description or use the sample startup." : "Include who you help and what they need to do. Omit private details."}</small>
              <fieldset className={styles.stages}>
                <legend>Stage</legend>
                {SAMPLE_STAGES.map(s => <button key={s} type="button" aria-pressed={stage === s}
                  onClick={() => { if (s !== stage) { clearResult(); setUndo(null); setStage(s); } }}>{s}</button>)}
              </fieldset>
              <label htmlFor="kit-goal">Current goal <small>Optional</small></label>
              <input {...safe} type="text" id="kit-goal" maxLength={GOAL_LIMIT} value={goal} placeholder={kit.fallback}
                onChange={e => { clearResult(); setGoal(limitField(e.target.value, GOAL_LIMIT)); }} />
              <details open={!!(audience || taskOverride) || undefined}>
                <summary>Refine the audience or task</summary>
                <label htmlFor="kit-audience">Audience</label>
                <input {...safe} type="text" id="kit-audience" maxLength={AUDIENCE_LIMIT} value={audience} placeholder={brief.sample ? "e.g. independent shop owners" : brief.group}
                  onChange={e => { clearResult(); setAudience(limitField(e.target.value, AUDIENCE_LIMIT)); }} />
                <label htmlFor="kit-task">What should someone be able to do?</label>
                <input {...safe} type="text" id="kit-task" maxLength={120} value={taskOverride} placeholder={brief.sample ? "e.g. check inventory" : brief.task}
                  onChange={e => { clearResult(); setTaskOverride(limitField(e.target.value, 120)); }} />
              </details>
              <div className={styles.actions}>
                <Button type="button" onClick={() => {
                  if (!description.trim()) { setInvalid(true); document.getElementById("kit-description")?.focus(); return; }
                  move(1);
                }}>Show my action <ArrowRight size={16} aria-hidden /></Button>
              </div>
              {!brief.sample && <small>Start over to switch to the sample startup.</small>}
            </section>
            <aside className={styles.summary}>
              <p className={styles.kicker}>{stage} · {kit.time}</p>
              <h2>{brief.sample ? "Try LessonLoop" : "Your first action"}</h2>
              <p>{brief.sample ? EXAMPLE : brief.startup}</p>
              <div className={styles.callout}>
                <strong>{plan.action}</strong>
                <p>{plan.why}</p>
              </div>
              <p>Edit the <strong>{kit.title.toLowerCase()}</strong>, then see how your result changes the next step.</p>
            </aside>
          </div>}

          {step > 0 && <div className={step === 2 ? styles.review : styles.actionGrid}>
            <section className={styles.summary} aria-label="Your brief">
              <div className={styles.row}>
                <span className={styles.kicker}>{brief.sample ? "Sample" : "Your brief"} · {stage}</span>
                <button type="button" className={styles.link} onClick={() => move(0)}><PencilLine size={15} aria-hidden /> Edit context</button>
              </div>
              <p>{brief.startup}</p>
              <h2 id="sample-action">{plan.action}</h2>
              <div className={styles.callout}><strong>Why this action</strong><p>{plan.why}</p></div>
              {!brief.sample && brief.task === "complete the main task" && <p>To make this more specific, choose Edit context and add the task under “Refine the audience or task”.</p>}
              {step === 1 ? <details><summary>What to record</summary><p>{payload.evidence}</p></details> :
                <button type="button" className={styles.link} onClick={() => move(1)}><ArrowLeft size={16} aria-hidden /> Back to worksheet</button>}
            </section>
            {step === 1 ? <section className={styles.panel} aria-labelledby="draft-label">
              <div className={styles.row}>
                <label id="draft-label" htmlFor="sample-draft">{kit.title}</label>
                <span className={styles.kicker}>Editable</span>
              </div>
              {changed && <p role="alert">Your edits belong to an earlier brief. Keep them or update the worksheet before reflecting.</p>}
              <div className={styles.actions + " " + styles.export}>
                <button type="button" onClick={copy} disabled={!draft.trim()}><Copy size={16} aria-hidden /> Copy draft</button>
                <button type="button" onClick={download} disabled={!draft.trim()}><Download size={16} aria-hidden /> Save .txt</button>
                {(edit || undo) && <button type="button" onClick={() => undo ? restore() : setConfirm("draft")}>
                  {undo ? "Undo reset" : changed ? "Use updated draft" : "Reset draft"}
                </button>}
              </div>
              {confirm === "draft" && <div className={styles.alert} role="group" aria-label="Confirm replacement">
                <p>Replace your edits with the current template?</p>
                <button type="button" autoFocus onClick={() => setConfirm(null)}>Keep edits</button>
                <button type="button" onClick={restore}>Replace edits</button>
              </div>}
              <p role="status" className={styles.status}>{copyStatus}</p>
              <textarea {...safe} ref={textarea} id="sample-draft" rows={12} value={draft}
                onChange={e => {
                  const text = e.target.value;
                  clearResult();
                  setUndo(null);
                  setDrafts(prev => ({ ...prev, [stage]: text === template ? undefined : { text, template: edit?.template ?? template } }));
                }} />
              {changed && <button type="button" className={styles.link} onClick={() => setDrafts(prev => ({ ...prev, [stage]: { text: draft, template } }))}>Keep edits for this brief</button>}
              <Button type="button" disabled={!!changed} onClick={() => move(2)}>Reflect and adapt <ArrowRight size={16} aria-hidden /></Button>
              <small>Use an actual observation or explore a hypothetical result.</small>
            </section> : <section className={styles.panel} aria-label="Reflection">
              <fieldset className={styles.outcomes}>
                <legend>Choose a result to explore</legend>
                {Object.entries(outcomes).map(([key, label]) => <button key={key} type="button" aria-pressed={outcome === key}
                  onClick={() => { resetCopy(); setChecking(false); setOutcome(key as Outcome); }}>{label}</button>)}
              </fieldset>
              <small>Or use the worksheet to narrow down your next step.</small>
              <button className={styles.measure} type="button" aria-expanded={!!details} aria-controls="worksheet-check"
                onClick={() => { resetCopy(); setOutcome(null); setChecking(!checking); }}>
                <span aria-hidden="true">{details ? "−" : "+"}</span>
                {({ Idea: "Check interview evidence", Validation: "Check the trial result", Launch: "Locate the first obstacle", Growth: "Calculate conversion", Revenue: "Compare costs" })[stage]}
              </button>
              <div id="worksheet-check" hidden={!details}>
                {details && <WorksheetReading stage={stage} fields={details} update={values => {resetCopy(); setValues(values);}} />}
              </div>
              <div aria-live="polite">
                {typeof reading === "string" && <p id="reading-feedback">{reading}</p>}
                {result && <div className={styles.next}>
                  <p className={styles.kicker}>{resultLabel} · Suggested next action</p>
                  <h2 id="adapted-action">{result.next}</h2>
                  <strong>Why it changed</strong>
                  <p>{result.reason}</p>
                  <p><strong>Goal</strong> · {result.goal}</p>
                </div>}
              </div>
              <label htmlFor="observation">One observation <small>Optional</small></label>
              <textarea {...safe} id="observation" maxLength={NOTE_LIMIT} rows={2} value={note}
                placeholder="What did you notice?" onChange={e => {
                  resetCopy();
                  const text = limitField(e.target.value, NOTE_LIMIT);
                  setNotes(prev => ({ ...prev, [stage]: { context: contextKey, text } }));
                }} />
              <small>The result or worksheet check guides the suggestion. Your note is for you alone.</small>
              {reflection && <>
                {!result && <small>Your export includes the worksheet and note only. Choose a result when you’re ready for a next step.</small>}
                <div className={styles.actions + " " + styles.export}>
                  <button type="button" onClick={copy}><Copy size={16} aria-hidden /> Copy reflection</button>
                  <button type="button" onClick={download}><Download size={16} aria-hidden />
                    {result ? "Save worksheet, note and next step" : "Save worksheet and note"}</button>
                </div>
                {manual && <textarea {...safe} readOnly ref={manualText} aria-label="Reflection to copy" rows={6} value={reflection} />}
              </>}
              <p role="status" className={styles.status}>{copyStatus}</p>
            </section>}
          </div>}
          <footer className={styles.footer}>
            <small><LockKeyhole size={14} aria-hidden /> Copy or save your work before leaving.</small>
            <Link prefetch={false} href={SIGNUP} onClick={signup}>Start free <ArrowRight size={15} aria-hidden /></Link>
            <Link prefetch={false} href="/break">Startup stress-test</Link>
          </footer>
        </div>
      </main>
    </div>
  );
}
