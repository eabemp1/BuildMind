"use client";
import React from "react";
import { OUTCOME_LABEL, WORK_OUTCOMES, WorkOutcomeReceipt, type WorkOutcome } from "@/lib/work/outcomeContract";
import { btn, input, muted } from "./ui";

type Edit = "record" | "correct" | "withdraw";
const endpoint = "/api/work/outcome";
const tap = { ...btn(), minHeight: 44, width: "fit-content", maxWidth: "100%", whiteSpace: "normal" as const };
const field = { ...input, minHeight: 44, width: "100%", boxSizing: "border-box" as const };

export default function EvidenceOutcomeForm({ projectId, workId }: { projectId: string; workId: string }) {
  const storageKey = `bm:work-result:v1:${projectId}:${workId}`;
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [receipt, setReceipt] = React.useState<WorkOutcomeReceipt | null>(null);
  const [editing, setEditing] = React.useState<Edit | null>(null);
  const [kind, setKind] = React.useState<WorkOutcome | "">("");
  const [subject, setSubject] = React.useState("");
  const [approved, setApproved] = React.useState(false);
  const [message, setMessage] = React.useState("");
  const running = React.useRef(false);
  const hasDefinitiveConflict = React.useRef(false);
  const alive = React.useRef(true);
  const title = React.useId();
  const first = React.useRef<HTMLSelectElement>(null);

  React.useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  React.useEffect(() => { if (editing !== null && !busy) first.current?.focus(); }, [editing, busy]);

  function edit(next: Edit | null) {
    setEditing(next);
    setKind("");
    setSubject("");
    setApproved(false);
  }

  async function readSaved() {
    const operationId = sessionStorage.getItem(storageKey);
    const query = new URLSearchParams({ projectId, workId, ...(operationId ? { operationId } : {}) });
    const response = await fetch(endpoint + "?" + query, { cache: "no-store" });
    if (response.status === 403) {
      if (alive.current) {
        setReceipt(null);
        edit(null);
        setMessage("Result recording is available only for confirmed live projects.");
      }
      return;
    }
    const raw = await response.json();
    const value = WorkOutcomeReceipt.safeParse(raw);
    if (!response.ok || raw?.ok !== true || raw.projectId !== projectId || raw.workId !== workId ||
      raw.operationId !== operationId || !value.success || (operationId ? value.data.operationState === "none" : value.data.operationState !== "none"))
      throw new Error("Could not verify receipt");
    if (!alive.current) return;
    if (operationId && sessionStorage.getItem(storageKey) === operationId &&
      (value.data.operationState !== "missing" || hasDefinitiveConflict.current)) sessionStorage.removeItem(storageKey);
    setReceipt(value.data);
    edit(!value.data.current && !value.data.hasHistory ? "record" : null);
    if (hasDefinitiveConflict.current && value.data.operationState === "missing" && !value.data.hasHistory)
      setMessage("That operation could not be used. Review and confirm again to record a new result.");
    else if (operationId && value.data.operationState === "missing")
      setMessage("Previous save not confirmed. Nothing was retried automatically.");
    else setMessage("");
    hasDefinitiveConflict.current = false;
  }

  async function inspect() {
    if (running.current) return;
    running.current = true;
    setOpen(true); setBusy(true); setMessage("");
    try {
      await readSaved();
    } catch {
      if (alive.current) { setReceipt(null); edit(null); setMessage("Couldn’t check what was saved. Check again before saving."); }
    } finally {
      running.current = false;
      if (alive.current) setBusy(false);
    }
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (running.current || editing === null || !receipt || !approved || (editing !== "record" && !receipt.current) ||
      (editing !== "withdraw" && (!kind || !subject.trim()))) return;
    running.current = true;
    setBusy(true); setMessage("");
    try {
      const operationId = sessionStorage.getItem(storageKey) ?? crypto.randomUUID();
      sessionStorage.setItem(storageKey, operationId);
      const result = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workId, projectId, operationId, kind: editing === "withdraw" ? "retracted" : kind,
          subject: editing === "withdraw" ? "" : subject.trim(), confirmed: true,
          correctsId: editing === "record" ? null : receipt.current?.id,
        }),
      });
      const raw = await result.json().catch(() => null);
      if (!alive.current) return;
      if (result.status === 409 && raw?.code === "conflict") hasDefinitiveConflict.current = true;
      await readSaved();
    } catch {
      if (alive.current) {
        setReceipt(null);
        edit(null);
        setMessage("The result wasn’t confirmed. Check the saved receipt before trying again.");
      }
    } finally {
      running.current = false;
      if (alive.current) setBusy(false);
    }
  }

  return (
    <section aria-labelledby={title} style={{ display: "grid", gap: 10, borderTop: "1px solid var(--bm-border2)", paddingTop: 12 }}>
      <h3 id={title} style={{ margin: 0 }}>Test result</h3>
      {!open && <button className="wk-btn" type="button" style={tap} onClick={() => void inspect()}>Record what happened</button>}
      {open && !receipt && <button className="wk-btn" type="button" style={tap} disabled={busy} onClick={() => void inspect()}>{busy ? "Checking…" : "Check saved result"}</button>}
      {receipt?.current && <p style={{ margin: 0 }}>Saved result: {OUTCOME_LABEL[receipt.current.kind]}</p>}
      {receipt?.hasHistory && !receipt.current && <p style={muted}>The previous result is no longer active.</p>}
      {receipt?.current && !editing && <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button className="wk-btn" type="button" style={tap} disabled={busy} onClick={() => edit("correct")}>Correct result</button>
        <button className="wk-btn" type="button" style={tap} disabled={busy} onClick={() => edit("withdraw")}>Withdraw result</button>
      </div>}
      {editing && <form onSubmit={save} style={{ display: "grid", gap: 8 }}>
        {editing !== "withdraw" && <>
          <label style={{ display: "grid", gap: 4 }}>What happened?
            <select ref={first} value={kind} style={field} disabled={busy} onChange={e => { setKind(e.target.value as WorkOutcome); setApproved(false); }}>
              <option value="">Choose a result</option>
              {WORK_OUTCOMES.map(k => <option key={k} value={k}>{OUTCOME_LABEL[k]}</option>)}
            </select>
          </label>
          <label style={{ display: "grid", gap: 4 }}>Who was it with? Use a short label, such as Shop A.
            <input type="text" value={subject} style={field} maxLength={80} disabled={busy} onChange={e => { setSubject(e.target.value); setApproved(false); }} />
          </label>
        </>}
        <label style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 44 }}>
          <input type="checkbox" checked={approved} disabled={busy} onChange={e => setApproved(e.target.checked)} />
          {editing === "withdraw" ? "I confirm this result should no longer count." : "I ran this test and confirm this is what happened."}
        </label>
        <p style={muted}>This won’t send anything or mark a task complete.</p>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button className="wk-btn" type="submit" style={{ ...tap, ...btn(true), minHeight: 44 }} disabled={
            busy || !approved || (editing !== "withdraw" && (!kind || !subject.trim()))
          }>{busy ? "Checking save…" : editing === "withdraw" ? "Confirm withdrawal" : "Save confirmed result"}</button>
          {editing !== "record" && <button className="wk-btn" type="button" disabled={busy} style={tap} onClick={() => edit(null)}>Cancel</button>}
        </div>
      </form>}
      <p role="status" style={muted}>{message}</p>
    </section>
  );
}
