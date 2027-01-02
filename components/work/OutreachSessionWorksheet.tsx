"use client";

import React from "react";
import { EMPTY_OUTREACH_SESSION, MAX_OUTREACH_OBSERVATION, outreachSessionReport, summarizeOutreachSession } from "@/lib/work/outreachSession";
import { btn, input, muted } from "./ui";

const fields = [
  { key: "contacted", label: "People contacted", hint: "Actual unique people, not drafts or planned sends." },
  { key: "replied", label: "People who replied", hint: "Include negative replies; count each person once." },
  { key: "agreed", label: "People who agreed to a next step", hint: "An explicit yes to a call, trial or other next step, not a payment." },
] as const;

export default function OutreachSessionWorksheet({ title, onHasNotesChange }: { title: string; onHasNotesChange: (value: boolean) => void }) {
  const id = React.useId();
  const [open, setOpen] = React.useState(false);
  const [form, setForm] = React.useState(EMPTY_OUTREACH_SESSION);
  const [review, setReview] = React.useState(false);
  const [message, setMessage] = React.useState("");
  const copyVersion = React.useRef(0);
  const reportRef = React.useRef<HTMLTextAreaElement>(null);
  const summary = summarizeOutreachSession(form);
  const report = outreachSessionReport(title, form);
  React.useEffect(() => { onHasNotesChange(summary.hasNotes); }, [summary.hasNotes, onHasNotesChange]);

  function update(key: keyof typeof form, value: string) {
    copyVersion.current++;
    setForm(previous => ({ ...previous, [key]: value }));
    setReview(false);
    setMessage("");
  }
  function clear() {
    if (summary.hasNotes && !window.confirm("Clear this outreach batch? Copy any observations you want to keep first.")) return;
    copyVersion.current++;
    setForm(EMPTY_OUTREACH_SESSION);
    setReview(false);
    setMessage("");
  }
  async function copy() {
    if (report === null) return;
    const version = ++copyVersion.current;
    setMessage("");
    try {
      await navigator.clipboard.writeText(report);
      if (version === copyVersion.current) setMessage("Copied. Review the observations before using them in Reflect.");
    } catch {
      if (version !== copyVersion.current) return;
      reportRef.current?.focus();
      reportRef.current?.select();
      setMessage("Automatic copy failed. You can select and copy the report manually.");
    }
  }
  const field = { ...input, minWidth: 0, minHeight: 44, fontSize: 16 };
  return (
    <section className="wk-card" aria-labelledby={id} style={{ minWidth: 0, gap: 12 }}>
      <div>
        <h3 id={id} style={{ margin: "0 0 4px", fontSize: 16 }}>Track an outreach batch</h3>
        <p style={muted}>Learn which messages lead to replies and real next steps, instead of counting drafts as progress.</p>
      </div>
      <button type="button" className="wk-btn" style={{ ...btn(true), width: "fit-content" }} aria-expanded={open} aria-controls={id + "-fields"} onClick={() => setOpen(v => !v)}>{open ? "Hide outreach log" : "Open outreach log"}</button>
      {open && <div id={id + "-fields"} style={{ display: "grid", gap: 12, minWidth: 0 }}>
        <p style={muted}>Private session only. No external sends, saved results or payment claims. Keep counts for the same batch, leave unknowns blank, and copy your notes before leaving, refreshing or switching projects. Do not record names or contact details.</p>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,180px),1fr))", gap: 10 }}>
          {fields.map(f => <div key={f.key} style={{ display: "grid", gap: 5 }}>
            <label htmlFor={id + "-" + f.key}>{f.label}</label>
            <input id={id + "-" + f.key} value={form[f.key]} inputMode="numeric" maxLength={7} placeholder="Not recorded" style={field} aria-describedby={id + "-" + f.key + "-hint"} aria-invalid={!!summary.error} onChange={e => update(f.key, e.target.value)} />
            <p id={id + "-" + f.key + "-hint"} style={muted}>{f.hint}</p>
          </div>)}
        </div>
        {summary.error && <p role="alert" style={{ ...muted, color: "var(--bm-text)" }}>{summary.error}</p>}
        {summary.replyRate !== null && <p role="status" style={{ margin: 0, color: "var(--bm-text)" }}><strong>{summary.replyRate}%</strong> founder-reported reply rate</p>}
        <label style={{ display: "grid", gap: 6 }}>What did you observe?
          <textarea aria-label="What did you observe?" style={{ ...field, resize: "vertical" }} rows={4} value={form.observation} maxLength={MAX_OUTREACH_OBSERVATION} placeholder="Channel, version tested, response window, what people said, or what limited the test." onChange={e => update("observation", e.target.value)} />
        </label>
        {summary.hasNotes && summary.nextStep && <div style={{ borderTop: "1px solid var(--bm-border2)", paddingTop: 10 }}><strong>Suggested next step</strong><p style={muted}>{summary.nextStep}</p></div>}
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          <button type="button" className="wk-btn" style={btn(true)} disabled={report === null} onClick={() => { setReview(true); setMessage(""); }}>Review outreach notes</button>
          <button type="button" className="wk-btn" style={btn()} disabled={!summary.hasNotes} onClick={clear}>Clear outreach log</button>
        </div>
        {review && report !== null && <div style={{ display: "grid", gap: 8 }}>
          <label style={{ display: "grid", gap: 4 }}>Outreach notes for reflection
            <textarea ref={reportRef} aria-label="Outreach notes for reflection" readOnly value={report} rows={8} style={{ ...field, resize: "vertical" }} />
          </label>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <button type="button" className="wk-btn" style={btn(true)} onClick={() => void copy()}>Copy outreach notes</button>
            <button type="button" className="wk-btn" style={btn()} onClick={() => { reportRef.current?.focus(); reportRef.current?.select(); }}>Select outreach notes</button>
          </div>
          {message && <p role="status" style={muted}>{message}</p>}
        </div>}
      </div>}
    </section>
  );
}
