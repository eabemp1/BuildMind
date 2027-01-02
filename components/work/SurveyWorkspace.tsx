"use client";
import React from "react";
import { MAX_SURVEY_ANSWER, surveySessionReport, type SurveyGuide } from "@/lib/work/surveyWorkspace";
import { btn, input, muted } from "./ui";
import SurveyEvidenceLink from "./SurveyEvidenceLink";
import { SurveyScope, canonicalSurveyPayload } from "@/lib/work/surveyEvidence";

export default function SurveyWorkspace({ title, guide, workId, projectId, payload, evidenceEnabled = false, initialOpen = false, onHasNotesChange }: { title: string; guide: SurveyGuide; workId?: string|null; projectId?: string|null; payload?: unknown; evidenceEnabled?: boolean; initialOpen?: boolean; onHasNotesChange?: (hasNotes: boolean) => void }) {
  const [open, setOpen] = React.useState(initialOpen);
  const [answers, setAnswers] = React.useState<Record<string, string>>({});
  const [message, setMessage] = React.useState("");
  const [manualCopy, setManualCopy] = React.useState(false);
  // Ignore a late clipboard result after the founder has changed or cleared the notes.
  const exportAttempt = React.useRef(0);
  const manualText = React.useRef<HTMLTextAreaElement>(null);
  function resetExport() {
    exportAttempt.current++;
    setMessage("");
    setManualCopy(false);
  }
  const [sessionRevision,setSessionRevision]=React.useState(0);
  const report = surveySessionReport(title, guide, answers);
  const scope=SurveyScope.safeParse({workId,projectId});
  const hasNotes = report.answered > 0;
  React.useEffect(() => { onHasNotesChange?.(hasNotes); }, [hasNotes, onHasNotesChange]);
  async function copyNotes() {
    const attempt = ++exportAttempt.current;
    setManualCopy(false);
    setMessage("");
    try {
      await navigator.clipboard.writeText(report.text);
      if (attempt !== exportAttempt.current) return;
      setMessage("Copied. Review the notes, then paste the relevant observations into Reflect for this survey's project.");
    } catch {
      if (attempt !== exportAttempt.current) return;
      setManualCopy(true);
      setMessage("Could not copy automatically. Select and copy the notes below, or download them.");
    }
  }
  function downloadNotes() {
    resetExport();
    let url: string | undefined;
    try {
      url = URL.createObjectURL(new Blob([report.text], { type: "text/plain;charset=utf-8" }));
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "survey-session-notes.txt";
      anchor.click();
      setMessage("Download requested. Review and upload the text log in Reflect for this survey's project.");
    } catch {
      setManualCopy(true);
      setMessage("Could not start a download. Select and copy the notes below.");
    } finally {
      if (url) URL.revokeObjectURL(url);
    }
  }
  return (
    <section className="wk-card" style={{ display: "grid", gap: 12 }}>
      <div>
        <h3 style={{ margin: "0 0 4px", color: "var(--bm-text)", fontSize: 16 }}>Survey workspace</h3>
        <p style={{ ...muted, margin: 0 }}>Use these questions in a real conversation, then bring the responses back to your reflection.</p>
      </div>
      <button type="button" aria-expanded={open} className="wk-btn" onClick={() => setOpen(!open)} style={{ ...btn(true), minHeight: 40, width: "fit-content" }}>
        {open ? "Hide workspace" : "Open survey workspace"}
      </button>
      {open && <>
        <p style={{ ...muted, margin: 0 }}><strong>Session only.</strong> Raw answers stay on this screen only. Leaving, refreshing or changing the questions clears them. Copy or download before leaving. No survey is published or sent. Avoid recording names or contact details.</p>
        {guide.instructions && <p style={{ ...muted, whiteSpace: "pre-wrap" }}>{guide.instructions}</p>}
        <p role="status" style={{ ...muted, margin: 0 }}>{report.answered} of {guide.prompts.length} prompts answered</p>
        {guide.prompts.map(({ id, text }, index) => (
          <label key={id} style={{ display: "grid", gap: 6, color: "var(--bm-text2)", fontSize: 14, overflowWrap: "anywhere" }}>
            <span style={{ whiteSpace: "pre-wrap" }}><strong>{index + 1}.</strong> {text}</span>
            <textarea aria-label={`Response to prompt ${index + 1}`} value={answers[id] ?? ""} onChange={(event) => { setAnswers({ ...answers, [id]: event.target.value.slice(0, MAX_SURVEY_ANSWER) }); setSessionRevision(v=>v+1); resetExport(); }}
              placeholder="What the person actually said or did…" rows={3} maxLength={MAX_SURVEY_ANSWER} style={{ ...input, padding: 10, resize: "vertical", lineHeight: 1.5 }} />
          </label>
        ))}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" className="wk-btn" disabled={!report.answered} onClick={() => void copyNotes()} style={{ ...btn(true), minHeight: 40, opacity: report.answered ? 1 : 0.5 }}>Copy notes for reflection</button>
          <button type="button" className="wk-btn" disabled={!report.answered} onClick={downloadNotes} style={{ ...btn(), minHeight: 40, opacity: report.answered ? 1 : 0.5 }}>Download notes</button>
          <button type="button" className="wk-btn" disabled={!report.answered} onClick={() => {
            if (window.confirm("Clear these answers? Copy or download them first if you want to keep them.")) {
              setAnswers({}); setSessionRevision(v=>v+1); resetExport();
            }
          }} style={{ ...btn(), minHeight: 40, opacity: report.answered ? 1 : 0.5 }}>Start another conversation</button>
        </div>
        {evidenceEnabled && scope.success && <SurveyEvidenceLink key={canonicalSurveyPayload([scope.data,payload])} {...scope.data} payload={payload} answered={report.answered} sessionRevision={sessionRevision} />}
        {message && <p role="status" style={{ ...muted, margin: 0 }}>{message}</p>}
        {manualCopy && report.answered > 0 && <div style={{ display: "grid", gap: 8 }}>
          <label style={{ display: "grid", gap: 6, color: "var(--bm-text2)" }}>
            Reviewable notes for manual copy
            <textarea ref={manualText} readOnly value={report.text} rows={5} style={{ ...input, resize: "vertical", lineHeight: 1.5 }} />
          </label>
          <button type="button" className="wk-btn" onClick={() => { manualText.current?.focus(); manualText.current?.select(); }} style={{ ...btn(), width: "fit-content", minHeight: 40 }}>Select notes</button>
        </div>}
      </>}
    </section>
  );
}
