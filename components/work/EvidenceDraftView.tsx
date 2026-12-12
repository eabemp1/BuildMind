"use client";
import React from "react";
import EvidenceOutcomeForm from "./EvidenceOutcomeForm";
import { btn, muted } from "./ui";

export default function EvidenceDraftView({ title, text, evidence, projectName, projectLinked, outcomeScope, onBack }: {
  title: string; text: string; projectName?: string | null; projectLinked?: boolean; evidence?: { status: string; sourceDate: string | null }; outcomeScope?: { workId: string; projectId: string }; onBack: () => void;
}) {
  const [message, setMessage] = React.useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setMessage("Copied.");
    } catch {
      setMessage("Could not copy. Select the draft and copy it by hand.");
    }
  }
  return (
    <section className="wk-fade" style={{ display: "grid", gap: 14 }}>
      <button type="button" className="wk-btn" style={{ ...btn(), width: "fit-content" }} onClick={onBack}>Back to Work</button>
      <h2 style={{ margin: 0 }}>{title}</h2>
      {projectLinked !== undefined && (
        <p style={{ ...muted, overflowWrap: "anywhere" }}>{projectLinked ? <>Project: <strong>{projectName || "Name unavailable"}</strong></> : "Not linked to a project"}</p>
      )}
      <p style={muted}>{outcomeScope ? "Private draft. BuildMind hasn’t sent anything." : "Private draft. Nothing was sent, and no result has been recorded."}</p>
      {evidence && <p style={muted}>{evidence.status === "observed" ? "Founder-recorded observation" : "Founder report"} · {evidence.sourceDate ?? "Source date unknown"}</p>}
      <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", margin: 0, font: "inherit" }}>{text}</pre>
      <button type="button" className="wk-btn" style={{ ...btn(true), width: "fit-content" }} onClick={() => void copy()}>Copy draft</button>
      {outcomeScope && <EvidenceOutcomeForm key={outcomeScope.projectId + ":" + outcomeScope.workId} {...outcomeScope} />}
      {message && <p role="status" style={muted}>{message}</p>}
    </section>
  );
}
