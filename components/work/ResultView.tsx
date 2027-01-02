"use client";
import React from "react";
import { useDraftWrites } from "./useDraftWrites";
import type { WorkSpec } from "@/lib/work/registry";
import type { WorkResult } from "@/lib/work/shape";
import { REFINE_PRESETS } from "@/lib/work/shape";
import { api, btn, input, muted } from "./ui";
import PublishPage from "@/components/today/PublishPage";
import { useActiveProjectId } from "@/lib/queries";
import { surveyGuide } from "@/lib/work/surveyWorkspace";
import SurveyWorkspace from "./SurveyWorkspace";
import OutreachSessionWorksheet from "./OutreachSessionWorksheet";
import PricingConversationWorksheet from "./PricingConversationWorksheet";

export interface WorkItem {
  id: string | null; kind: string; title: string; inputs: Record<string, string>;
  project_id?: string | null; updated_at?: string;
  payload: WorkResult; edits: Record<string, string>; status: "draft" | "used" | "sent"; note: string | null;
}

function slug(s: string) { return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "work"; }

type ResultProps = {
  item: WorkItem; spec: WorkSpec; regenerating: boolean; surveyEvidenceEnabled?: boolean;
  onRegenerate: () => void; onEditBrief: () => void; onBack: () => void; onDeleted: () => void;
};

export default function ResultView(props: ResultProps) {
  const { item } = props;
  return <DraftEditor key={JSON.stringify([item.project_id, item.id, item.updated_at])} {...props} />;
}

function DraftEditor({ item, spec, regenerating, onRegenerate, onEditBrief, onBack, onDeleted, surveyEvidenceEnabled = false }: ResultProps) {
  const { payload } = item;
  const projectId = useActiveProjectId();
  const [active, setActive] = React.useState(payload.variants[0]?.id ?? "");
  const [texts, setTexts] = React.useState<Record<string, string>>(() => {
    const t: Record<string, string> = {};
    for (const v of payload.variants) t[v.id] = item.edits?.[v.id] ?? v.text;
    return t;
  });
  const [undo, setUndo] = React.useState<Record<string, string>>({});
  const scopedSavedDraft = Boolean(item.id && projectId && item.project_id === projectId);
  const outreachScope = spec.group === "reach" && scopedSavedDraft;
  const pricingScope = item.kind === "pricing_page" && scopedSavedDraft;
  const [outreachNotes, setOutreachNotes] = React.useState(false);
  const [surveyNotes, setSurveyNotes] = React.useState(false);
  const [pricingNotes, setPricingNotes] = React.useState(false);
  React.useEffect(() => { if (!outreachScope) setOutreachNotes(false); }, [outreachScope]);
  React.useEffect(() => { if (!pricingScope) setPricingNotes(false); }, [pricingScope]);
  const hasSessionNotes = surveyNotes || (outreachScope && outreachNotes) || (pricingScope && pricingNotes);
  const { phase, operation, problem, queue, flush, run } = useDraftWrites(item.id, hasSessionNotes);
  const busy = regenerating || !!operation;
  const [status, setStatus] = React.useState(item.status);
  const [note, setNote] = React.useState(item.note ?? "");
  const [copied, setCopied] = React.useState("");
  const [instruction, setInstruction] = React.useState("");
  const [refining, setRefining] = React.useState(false);
  const [msg, setMsg] = React.useState("");
  const [revisionTouched, setRevisionTouched] = React.useState(false);
  const mustReopen = Boolean(item.id && (revisionTouched || !item.updated_at));
  const savedLabel = !item.id ? "Local draft" : phase === "idle" ? "Saved" : phase === "failed" ? "Not saved" : phase === "waiting" ? "Unsaved changes" : "Saving…";

  // A regenerated item brings new text.
  React.useEffect(() => {
    const t: Record<string, string> = {};
    for (const v of payload.variants) t[v.id] = item.edits?.[v.id] ?? v.text;
    setTexts(t); setActive(payload.variants[0]?.id ?? ""); setStatus(item.status); setNote(item.note ?? ""); setUndo({}); setMsg(""); setRevisionTouched(false);
  }, [item.id, payload, item.updated_at]); // eslint-disable-line react-hooks/exhaustive-deps

  function edit(id: string, text: string) {
    const next = { ...texts, [id]: text };
    setTexts(next);
    if (item.id) {
      setRevisionTouched(true);
      queue({ edits: next });
    }
  }

  async function copy(key: string, text: string) {
    try { await navigator.clipboard.writeText(text); setCopied(key); setTimeout(() => setCopied(""), 1600); } catch { setMsg("Could not copy. Select the text and copy it by hand."); }
  }
  function download(text: string, backup = false) {
    let url: string | undefined;
    try {
      url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = (slug(payload.title) || "work") + (backup ? "-backup.txt" : ".txt");
      a.click();
    } catch {
      setMsg("Download unavailable. Select and copy your changes before leaving.");
    } finally {
      const href = url;
      if (href) window.setTimeout(() => URL.revokeObjectURL(href), 1000);
    }
  }
  const wholeDoc = [payload.title, "", ...payload.sections.flatMap((s) => [s.heading, s.body ?? "", ...(s.bullets ?? []).map((b) => `- ${b}`), ""])].join("\n").trim();

  function backup() {
    // Keep private inputs, identifiers and the AI brief out of the file.
    const variants = payload.variants.map(v => [v.label, texts[v.id] ?? v.text].join("\n"));
    const result = note.trim() ? ["What happened?\n" + note] : [];
    download([wholeDoc, ...variants, ...result].join("\n\n"), true);
  }

  async function refine(how: string) {
    const text = texts[active];
    if (!text || refining || busy) return;
    setRefining(true); setMsg("");
    const r = await api<{ text: string }>("/api/work/refine", { method: "POST", body: JSON.stringify({ text, instruction: how }) });
    setRefining(false);
    if (!r.ok || typeof r.data?.text !== "string" || !r.data.text.trim() || r.data.text.length > 8000) { setMsg(r.error ?? "Could not rewrite this. Your draft is unchanged."); return; }
    setUndo({ ...undo, [active]: text });
    edit(active, r.data.text); setInstruction("");
  }
  function confirmSessionLoss() {
    return !hasSessionNotes || window.confirm("Leave these session-only notes? Copy them before leaving or replacing this draft.");
  }
  function replaceLocal(action: () => void) {
    if (hasSessionNotes) { if (confirmSessionLoss()) action(); }
    else if (item.id || window.confirm("Replace this local draft? Download a backup first to keep your work.")) action();
  }
  function leave() {
    if (hasSessionNotes ? confirmSessionLoss() : item.id || window.confirm("Leave this local draft? Copy or download it first to keep it.")) void run("leave", onBack);
  }

  function mark(next: WorkItem["status"]) {
    if (!item.id) return;
    setRevisionTouched(true);
    void run("mark", () => setStatus(next), next);
  }

  function remove() {
    if (!window.confirm((item.id ? "Delete this from your library?" : "Discard this local draft?") + (hasSessionNotes ? " Session-only notes will also be lost." : ""))) return;
    if (!item.id) return onDeleted();
    void run("remove", onDeleted);
  }

  const current = payload.variants.find((v) => v.id === active);
  const guide = item.kind === "survey" ? surveyGuide(payload.sections) : null;
  const canSend = spec.group === "reach" || spec.group === "raise";
  const small = (on = false): React.CSSProperties => ({ ...btn(false, on), minHeight: 32, padding: "0 12px", fontSize: 12.5 });

  return (
    <div className="wk-fade" style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr)", gap: 18, maxWidth: 720, minWidth: 0, overflowWrap: "anywhere" }}>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", justifyContent: "space-between" }}>
        <button type="button" className="wk-btn" disabled={busy || refining} onClick={leave} style={small()}>Back</button>
        <div style={{ display: "flex", gap: 6 }}>
          <button type="button" className="wk-btn" onClick={() => replaceLocal(onEditBrief)} disabled={busy || mustReopen || refining} style={small()}>Edit brief</button>
          <button type="button" className="wk-btn" onClick={() => replaceLocal(onRegenerate)} disabled={busy || mustReopen || refining} style={{ ...small(), opacity: regenerating || mustReopen || refining ? 0.55 : 1 }}>{regenerating ? "Preparing…" : "Redo"}</button>
        </div>
      </div>
      {phase === "failed" && <div className="wk-card" role="alert" tabIndex={-1} id="work-save-failed">
        <strong>Changes haven’t been saved</strong>
        <p style={{ ...muted, margin: "6px 0 12px" }}>Your edits are still here. Retry, or keep a text file with all versions and your note.</p>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button className="wk-btn" type="button" disabled={busy} style={btn(true)} onClick={() => void flush()}>Retry save</button>
          <button className="wk-btn" type="button" style={btn()} onClick={backup}>Download backup</button>
          <button className="wk-btn" type="button" disabled={busy || refining} style={btn()} onClick={() => {
            if (window.confirm("Leave and lose your unsaved changes?" + (hasSessionNotes ? " Session-only notes will also be lost." : ""))) onBack();
          }}>Discard changes</button>
        </div>
      </div>}
      {mustReopen && <p role="status" style={muted}>Reopen this draft from your Library after saving to edit the brief or regenerate.</p>}
      <div>
        <h2 style={{ fontFamily: "'Syne', sans-serif", fontSize: 22, fontWeight: 700, color: "var(--bm-text)", margin: "0 0 4px" }}>{payload.title}</h2>
        {payload.summary && <p style={{ ...muted, fontSize: 14 }}>{payload.summary}</p>}
      </div>

      {payload.needs.length > 0 && (
        <div role="note" style={{ border: "1px solid var(--bm-border2)", background: "var(--bm-bg2)", borderRadius: 12, padding: "10px 14px", display: "grid", gap: 4 }}>
          <p style={{ ...muted, fontWeight: 700, color: "var(--bm-text)" }}>Fill in before you use it</p>
          {payload.needs.map((n) => (<p key={n.label} style={{ ...muted, color: "var(--bm-text2)" }}><strong>{n.label}:</strong> {n.why}</p>))}
        </div>
      )}

      {payload.variants.length > 0 && (
        <div style={{ display: "grid", gap: 10 }}>
          {payload.variants.length > 1 && (
            <div role="tablist" className="wk-tabs" style={{ width: "fit-content", maxWidth: "100%", flexWrap: "wrap" }}>
              {payload.variants.map((v) => (<button key={v.id} role="tab" aria-selected={active === v.id} type="button" className="wk-tab" onClick={() => setActive(v.id)}>{v.label}</button>))}
            </div>
          )}
          {current?.why && <p style={muted}>{current.why}</p>}
          <textarea aria-label="Draft" maxLength={8000} disabled={busy || refining} value={texts[active] ?? ""} onChange={(e) => edit(active, e.target.value)} rows={Math.min(18, Math.max(6, (texts[active] ?? "").split("\n").length + 2))} style={{ ...input, resize: "vertical", fontSize: 15, lineHeight: 1.65, padding: "14px 16px", borderRadius: 12 }} />
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <button type="button" className="wk-btn" onClick={() => void copy("v", texts[active] ?? "")} style={{ ...btn(true), minHeight: 40, padding: "0 20px" }}>{copied === "v" ? "Copied" : "Copy"}</button>
            <button type="button" className="wk-btn" onClick={() => download(texts[active] ?? "")} style={small()}>Download</button>
            {undo[active] && <button type="button" className="wk-btn" disabled={busy || refining} onClick={() => { edit(active, undo[active]); setUndo({ ...undo, [active]: "" }); }} style={small()}>Undo</button>}
            <span role="status" style={{ ...muted, marginLeft: "auto" }}>{savedLabel}</span>
          </div>
          <details style={{ borderTop: "1px solid var(--bm-border2)", paddingTop: 10 }}>
            <summary style={{ ...muted, fontWeight: 600, color: "var(--bm-text2)", cursor: "pointer" }}>Change the wording</summary>
            <div style={{ display: "grid", gap: 8, marginTop: 10 }}>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {REFINE_PRESETS.map((p) => (<button key={p} type="button" className="wk-btn" disabled={busy || refining} onClick={() => void refine(p)} style={{ ...small(), opacity: refining ? 0.55 : 1 }}>{p}</button>))}
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <input value={instruction} maxLength={200} onChange={(e) => setInstruction(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && instruction.trim()) void refine(instruction); }} placeholder="Or say it: mention the free trial" aria-label="Your instruction" style={{ ...input, minWidth: 0 }} />
                <button type="button" className="wk-btn" disabled={busy || refining || !instruction.trim()} onClick={() => void refine(instruction)} style={{ ...small(), opacity: refining || !instruction.trim() ? 0.55 : 1 }}>{refining ? "Working…" : "Apply"}</button>
              </div>
            </div>
          </details>
        </div>
      )}

      {payload.sections.length > 0 && (
        <div style={{ display: "grid", gap: 14 }}>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="wk-btn" onClick={() => void copy("all", wholeDoc)} style={{ ...btn(true), minHeight: 40, padding: "0 20px" }}>{copied === "all" ? "Copied" : "Copy all"}</button>
            <button type="button" className="wk-btn" onClick={() => download(wholeDoc)} style={small()}>Download</button>
          </div>
          <div style={{ display: "grid", gap: 10 }}>
            {payload.sections.map((s, i) => (
              <section key={`${s.heading}-${i}`} className="wk-card">
                <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "baseline" }}>
                  <h3 style={{ fontFamily: "'Syne', sans-serif", fontSize: 14.5, fontWeight: 700, color: "var(--bm-text)", margin: 0 }}>{s.heading}</h3>
                  <button type="button" className="wk-btn" onClick={() => void copy(`s${i}`, [s.heading, s.body ?? "", ...(s.bullets ?? []).map((b) => `- ${b}`)].filter(Boolean).join("\n"))} style={{ ...small(), border: 0, minHeight: 28, color: "var(--bm-text3)", flexShrink: 0 }}>{copied === `s${i}` ? "Copied" : "Copy"}</button>
                </div>
                {s.body && <p style={{ margin: 0, fontSize: 14, lineHeight: 1.65, color: "var(--bm-text2)", whiteSpace: "pre-wrap" }}>{s.body}</p>}
                {s.bullets && <ul style={{ fontSize: 14, lineHeight: 1.65, color: "var(--bm-text2)" }}>{s.bullets.map((b, j) => <li key={j}>{b}</li>)}</ul>}
              </section>
            ))}
          </div>
        </div>
      )}

      {guide && <SurveyWorkspace key={JSON.stringify([item.id, item.project_id, payload.title, guide])} title={payload.title} guide={guide} workId={item.id} projectId={item.project_id ?? null} payload={payload} evidenceEnabled={surveyEvidenceEnabled} onHasNotesChange={setSurveyNotes} />}
      {outreachScope && <OutreachSessionWorksheet key={JSON.stringify([item.id, item.project_id, item.updated_at])} title={payload.title} onHasNotesChange={setOutreachNotes} />}

      {pricingScope && <PricingConversationWorksheet key={JSON.stringify([item.id, item.project_id, item.updated_at])} title={payload.title} onHasNotesChange={setPricingNotes} />}

      {/* The same designed-page editor Today uses: choose the look, preview on phone and desktop, then publish. */}
      {item.kind === "landing" && wholeDoc.trim() && <PublishPage draft={wholeDoc} task={payload.title} projectId={item.project_id ?? projectId} draftKey={item.id ? `work:${item.id}` : undefined} />}

      {msg && <p role="alert" style={{ ...muted, color: "var(--bm-red)" }}>{msg}</p>}

      <div style={{ borderTop: "1px solid var(--bm-border2)", paddingTop: 14, display: "grid", gap: 10 }}>
        <p style={{ ...muted, color: "var(--bm-text2)" }}>You: {spec.you}</p>
        {problem && <p role="alert" style={{ ...muted, color: "var(--bm-text)" }}>{problem}</p>}
        {operation && <span role="status" style={muted}>{operation === "remove" ? "Deleting…" : operation === "mark" ? "Updating status…" : "Finishing save…"}</span>}
        {!item.id && <div>
          <p style={muted}>This local draft is outside Library. Keep a copy of every version before leaving.</p>
          <button className="wk-btn" type="button" style={btn()} onClick={backup}>Download backup</button>
        </div>}
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <button type="button" className="wk-btn" disabled={!item.id || busy || refining} onClick={() => mark(status === "used" ? "draft" : "used")} style={small(status === "used")}>{status === "used" ? "Used" : "Mark used"}</button>
          {canSend && <button type="button" className="wk-btn" disabled={!item.id || busy || refining} onClick={() => mark(status === "sent" ? "draft" : "sent")} style={small(status === "sent")}>{status === "sent" ? "Sent" : "Mark sent"}</button>}
          <button type="button" className="wk-btn" disabled={busy || refining} onClick={remove} style={{ ...small(), marginLeft: "auto" }}>{item.id ? "Delete" : "Discard"}</button>
        </div>
        {status !== "draft" && (
          <div>
            <label htmlFor="work-note" style={{ ...muted, fontWeight: 600, display: "block", marginBottom: 4 }}>What happened?</label>
            <input id="work-note" disabled={busy || !item.id} value={note} maxLength={500} onChange={(e) => { setNote(e.target.value); setRevisionTouched(true); queue({ note: e.target.value }, false); }} onBlur={() => { if (phase === "waiting") void flush(); }} placeholder="e.g. 2 of 5 replied" style={{ ...input, fontSize: 16 }} />
            <span role="status" style={muted}>{savedLabel}</span>
            {phase === "failed" && <button className="wk-btn" type="button" style={{ ...btn(), marginLeft: 8 }}
              onClick={() => document.getElementById("work-save-failed")?.focus()}>Review save options</button>}
          </div>
        )}
      </div>
    </div>
  );
}
