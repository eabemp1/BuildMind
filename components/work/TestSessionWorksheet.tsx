"use client";

import React from "react";
import { EMPTY_TEST_SESSION, MAX_TEST_OBSERVATION, summarizeTestSession, testSessionReport } from "@/lib/work/testSession";
import { btn, input, muted } from "./ui";

export default function TestSessionWorksheet({ title, draft, project, onHasNotesChange }: {
  title: string;
  draft: string;
  project?: string | null;
  onHasNotesChange: (hasNotes: boolean) => void;
}) {
  const [open, setOpen] = React.useState(false);
  const [session, setSession] = React.useState(EMPTY_TEST_SESSION);
  const [review, setReview] = React.useState(false);
  const [message, setMessage] = React.useState("");
  const attempt = React.useRef(0);
  const reportField = React.useRef<HTMLTextAreaElement>(null);
  const id = React.useId();
  const summary = summarizeTestSession(session);
  const report = testSessionReport(title, draft, project, session);
  React.useEffect(() => { onHasNotesChange(summary.hasNotes); }, [summary.hasNotes, onHasNotesChange]);

  function update(key: keyof typeof session, value: string) {
    attempt.current++;
    setSession(previous => ({ ...previous, [key]: value }));
    setMessage("");
    setReview(false);
  }
  function reset() {
    if (summary.hasNotes && !window.confirm("Clear these private test notes? Copy any notes you want to keep first.")) return;
    attempt.current++;
    setSession(EMPTY_TEST_SESSION);
    setMessage("");
    setReview(false);
  }
  async function copy() {
    if (report === null) return;
    const token = ++attempt.current;
    setMessage("");
    try {
      await navigator.clipboard.writeText(report);
      if (token === attempt.current) setMessage("Copied. Review and paste the relevant observations into Reflect for this project.");
    } catch {
      if (token === attempt.current) setMessage("Automatic copy failed. Select and copy the report below.");
    }
  }
  function download() {
    if (report === null) return;
    attempt.current++;
    let url: string | undefined;
    try {
      url = URL.createObjectURL(new Blob([report], { type: "text/plain;charset=utf-8" }));
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "work-test-notes.txt";
      anchor.click();
      setMessage("Download requested. Review the notes before using them in Reflect.");
    } catch {
      setMessage("Download could not start. Select and copy the report below.");
    } finally {
      if (url) URL.revokeObjectURL(url);
    }
  }
  const field = { ...input, minHeight: 44, minWidth: 0 };
  return (
    <section className="wk-card" aria-labelledby={id} style={{ minWidth: 0, gap: 12 }}>
      <div>
        <h3 id={id} style={{ margin: "0 0 4px", fontSize: 16 }}>Run the test</h3>
        <p style={muted}>Record what actually happens, then compare it with your original measurement.</p>
      </div>
      <button type="button" className="wk-btn" aria-expanded={open} aria-controls={id + "-fields"}
        style={{ ...btn(true), width: "fit-content", maxWidth: "100%" }} onClick={() => setOpen(v => !v)}>
        {open ? "Hide worksheet" : "Open test worksheet"}
      </button>
      {open && <div id={id + "-fields"} style={{ display: "grid", gap: 12, minWidth: 0 }}>
        <p style={muted}>Private session only. No saved result or task completion. Copy your notes before leaving or refreshing. Avoid names and contact details.</p>
        <div style={{ display: "grid", gap: 8 }}>
          <p style={{ ...muted, fontWeight: 600 }}>Optional counts (if testing repeated attempts)</p>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%, 180px),1fr))", gap: 8 }}>
            <label style={{ display: "grid", gap: 4 }}>Attempts made
              <input inputMode="numeric" maxLength={7} value={session.attempts} onChange={e => update("attempts", e.target.value)} style={field} placeholder="Not recorded" aria-invalid={!!summary.error} />
            </label>
            <label style={{ display: "grid", gap: 4 }}>Attempts with desired result
              <input inputMode="numeric" maxLength={7} value={session.outcomes} onChange={e => update("outcomes", e.target.value)} style={field} placeholder="Not recorded" aria-invalid={!!summary.error} />
            </label>
          </div>
          <p style={muted}>Use the same unit for both counts. Leave unknown counts blank; enter 0 only for a measured zero.</p>
          {summary.error ? <p role="alert" style={{ ...muted, color: "var(--bm-text)" }}>{summary.error}</p>
            : summary.rate !== null && <p role="status" style={{ margin: 0 }}><strong>{summary.rate}%</strong> of reported attempts had the desired result.</p>}
        </div>
        <label style={{ display: "grid", gap: 6 }}>What did you actually observe?
          <textarea aria-label="What did you actually observe?" style={{ ...field, resize: "vertical" }} rows={3} value={session.observation} maxLength={MAX_TEST_OBSERVATION}
            onChange={e => update("observation", e.target.value)} placeholder="What happened, what was unexpected, or what limited the test?" />
        </label>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          <button type="button" className="wk-btn" style={btn(true)} disabled={report === null} onClick={() => { setReview(true); setMessage(""); }}>Review notes</button>
          <button type="button" className="wk-btn" style={btn()} disabled={!summary.hasNotes} onClick={reset}>Clear worksheet</button>
        </div>
        {review && report !== null && <div style={{ display: "grid", gap: 8 }}>
          <label style={{ display: "grid", gap: 4 }}>Notes for reflection
            <textarea aria-label="Notes for reflection" ref={reportField} readOnly rows={7} value={report} style={{ ...field, resize: "vertical" }} />
          </label>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="wk-btn" style={btn(true)} onClick={() => void copy()}>Copy notes</button>
            <button type="button" className="wk-btn" style={btn()} onClick={download}>Download notes</button>
            <button type="button" className="wk-btn" style={btn()} onClick={() => { reportField.current?.focus(); reportField.current?.select(); }}>Select notes</button>
          </div>
          {message && <p role="status" style={muted}>{message}</p>}
        </div>}
      </div>}
    </section>
  );
}
