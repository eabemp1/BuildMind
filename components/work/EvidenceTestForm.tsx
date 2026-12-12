"use client";
import React from "react";
import type { Evidence } from "@/lib/experimentLoop";
import { evidenceRevision } from "@/lib/work/evidenceRevision";
import { btn, input, muted } from "./ui";

type Attempt = { workId: string; projectId: string; experimentId: string; evidenceId: string; evidenceRevision: string; approved: true; action: string; measure: string };
type Props = { projectId: string; experimentId: string; evidence: Evidence };

export default function EvidenceTestForm({ projectId, experimentId, evidence }: Props) {
  const [reviewed, setReviewed] = React.useState<Evidence | null>(null);
  const [action, setAction] = React.useState("");
  const [measure, setMeasure] = React.useState("");
  const [approved, setApproved] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [recoveryBlocked, setRecoveryBlocked] = React.useState(false);
  const [uncertain, setUncertain] = React.useState(false);
  const [saved, setSaved] = React.useState("");
  const [message, setMessage] = React.useState("");
  const trigger = React.useRef<HTMLButtonElement>(null);
  const firstField = React.useRef<HTMLTextAreaElement>(null);
  const result = React.useRef<HTMLAnchorElement>(null);
  const inFlight = React.useRef(false);
  const attempt = React.useRef<Attempt | null>(null);
  const conflict = React.useRef<string | null>(null);
  const alive = React.useRef(true);
  const title = React.useId();

  React.useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  React.useEffect(() => { if (reviewed) firstField.current?.focus(); }, [reviewed]);
  React.useEffect(() => { if (saved) result.current?.focus(); }, [saved]);

  if (!evidence.id || evidence.synthetic || evidence.kind === "assumption" || !["observed", "founder_report"].includes(evidence.status)) return null;

  const scope = { projectId, experimentId, evidenceId: evidence.id };
  const pendingKey = `bm:evidence-work:v1:${projectId}:${experimentId}:${evidence.id}`;

  async function readReceipt(pending: string) {
    const query = new URLSearchParams({ ...scope, workId: pending });
    const response = await fetch(`/api/work/from-evidence?${query}`, { cache: "no-store" });
    const reply = await response.json().catch(() => null);
    if (!alive.current) return;
    const exact = `/work?item=${pending}`;
    if (response.ok && reply?.ok && reply.workHref === exact) {
      conflict.current = null;
      setSaved(exact);
      setRecoveryBlocked(false);
    } else if (response.status === 404 && reply?.code === "receipt_not_found") {
      // A read miss alone is not enough to rotate an ID: the original save might still be committing.
      if (conflict.current === pending) {
        // A definitive collision occupied this ID, but it is not a draft in our current scope.
        if (sessionStorage.getItem(pendingKey) === pending) sessionStorage.removeItem(pendingKey);
        conflict.current = null;
        setMessage("That save ID belongs to a different draft. Review and approve again to start a new one.");
      }
      setRecoveryBlocked(false);
    } else throw new Error("Receipt not confirmed");
  }

  async function openReview() {
    if (inFlight.current) return;
    setReviewed({ ...evidence });
    setMessage("");
    inFlight.current = true;
    setBusy(true);
    try {
      const pending = sessionStorage.getItem(pendingKey);
      if (pending) await readReceipt(pending);
      else setRecoveryBlocked(false);
    } catch {
      if (alive.current) {
        setRecoveryBlocked(true);
        setMessage("Couldn’t check the previous save. Check again before creating a draft.");
      }
    } finally {
      inFlight.current = false;
      if (alive.current) setBusy(false);
    }
  }

  function close() {
    if (inFlight.current || uncertain) return;
    if (saved) {
      try { sessionStorage.removeItem(pendingKey); } catch { /* A retained pointer can be recovered again. */ }
    }
    attempt.current = null;
    conflict.current = null;
    setRecoveryBlocked(false);
    setReviewed(null); setApproved(false); setAction(""); setMeasure(""); setSaved(""); setMessage("");
    trigger.current?.focus();
  }

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (inFlight.current || recoveryBlocked || !reviewed?.id || !approved || action.trim().length < 8 || measure.trim().length < 5) return;
    inFlight.current = true;
    setBusy(true); setMessage("");
    try {
      if (!attempt.current) {
        const workId = sessionStorage.getItem(pendingKey) ?? crypto.randomUUID();
        const revision = await evidenceRevision(reviewed);
        if (!alive.current) return;
        sessionStorage.setItem(pendingKey, workId);
        attempt.current = { workId, projectId, experimentId, evidenceId: reviewed.id,
          evidenceRevision: revision, approved: true, action: action.trim(), measure: measure.trim() };
      }
      const request = attempt.current;
      const response = await fetch("/api/work/from-evidence", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request) });
      const reply = await response.json().catch(() => null);
      if (!alive.current) return;
      const exact = `/work?item=${request.workId}`;
      if (response.ok && reply?.ok && reply.workHref === exact) {
        setUncertain(false); setSaved(exact);
      } else if (response.status === 409 && reply?.ok === false) {
        setUncertain(false); setApproved(false); attempt.current = null;
        conflict.current = request.workId;
        try {
          await readReceipt(request.workId);
        } catch {
          if (alive.current) {
            setRecoveryBlocked(true);
            setMessage("Couldn’t check the previous save. Check again before creating a draft.");
          }
        }
      } else if ([400, 401, 404, 412, 422].includes(response.status) && reply?.ok === false) {
        setUncertain(false); setApproved(false); attempt.current = null;
        setMessage(typeof reply.error === "string" ? reply.error : "The draft was not saved.");
      } else {
        setUncertain(true); setMessage("The save wasn’t confirmed. Retry this same draft to check it without creating another.");
      }
    } catch {
      if (!alive.current) return;
      if (attempt.current) { setUncertain(true); setMessage("The save wasn’t confirmed. Retry this same draft to check it without creating another."); }
      else setMessage("This browser couldn’t prepare the private review. No save was attempted.");
    } finally {
      inFlight.current = false;
      if (alive.current) setBusy(false);
    }
  }

  const buttonStyle: React.CSSProperties = { ...btn(), minHeight: 44, maxWidth: "100%", whiteSpace: "normal" };
  const field: React.CSSProperties = { ...input, boxSizing: "border-box", width: "100%", minWidth: 0, resize: "vertical" };
  return (
    <div style={{ display: "grid", gap: 8, minWidth: 0, marginTop: 6 }}>
      <button type="button" ref={trigger} style={{ ...buttonStyle, width: "fit-content" }} aria-expanded={Boolean(reviewed)} aria-controls={title + "-form"} onClick={() => {
        if (reviewed) close();
        else void openReview();
      }}>Prepare a test in Work</button>
      {reviewed && <section id={title + "-form"} aria-labelledby={title} style={{ display: "grid", gap: 8, minWidth: 0, padding: 12, border: "1px solid var(--bm-border2)", borderRadius: 8 }}>
        <h4 id={title} style={{ margin: 0 }}>Review and approve one test</h4>
        <p style={{ ...muted, overflowWrap: "anywhere" }}>{reviewed.status === "observed" ? "Founder-recorded observation" : "Founder report, not verified verbatim"}: {reviewed.note}</p>
        <p style={{ ...muted, overflowWrap: "anywhere" }}>Source: {reviewed.source || "not entered"} · {reviewed.source_date || "Date unknown"}. The original note stays in Experiments.</p>
        {recoveryBlocked ? <button type="button" disabled={busy} style={buttonStyle} onClick={() => void openReview()}>Check previous save</button> : saved ? <a ref={result} href={saved} style={{ ...buttonStyle, display: "inline-flex", alignItems: "center", width: "fit-content" }}>Open saved Work draft</a> :
          <form aria-labelledby={title} onSubmit={save} onKeyDown={(e) => { if (e.key === "Escape") close(); }} style={{ display: "grid", gap: 8, minWidth: 0 }}>
            <label>What will you try?<textarea ref={firstField} style={field} rows={2} value={action} maxLength={300} disabled={busy || uncertain} onChange={(e) => { setApproved(false); setAction(e.target.value); }} /></label>
            <label>What result will you record?<textarea style={field} rows={2} value={measure} maxLength={300} disabled={busy || uncertain} onChange={(e) => { setApproved(false); setMeasure(e.target.value); }} /></label>
            <label style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 44 }}><input type="checkbox" checked={approved} disabled={busy || uncertain} onChange={(e) => setApproved(e.target.checked)} />I approve this test as a private draft.</label>
            <p style={muted}>Nothing is sent, scheduled, or marked complete.</p>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              <button type="submit" className="wk-btn" disabled={busy || !approved || action.trim().length < 8 || measure.trim().length < 5} style={buttonStyle}>{busy ? "Saving…" : uncertain ? "Retry this save" : "Save private Work draft"}</button>
              <button type="button" className="wk-btn" disabled={busy || uncertain} style={buttonStyle} onClick={close}>Cancel</button>
            </div>
          </form>}
        {message && <p role="alert" style={muted}>{message}</p>}
      </section>}
    </div>
  );
}
