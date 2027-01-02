"use client";
import React from "react";
import type { WorkSpec } from "@/lib/work/registry";
import { btn, input, label, muted } from "./ui";

type Project = { name: string; targetUsers: string; problem: string; description: string } | null;

const KEY = (id: string) => `bm_work_last_${id}`;

function initial(spec: WorkSpec, project: Project, given?: Record<string, string>): Record<string, string> {
  if (given && Object.keys(given).length) return given;
  const v: Record<string, string> = {};
  for (const f of spec.fields) {
    v[f.key] = ((f.key === "audience" || f.key === "user") && project?.targetUsers ? project.targetUsers : "");
  }
  return v;
}

export default function BriefForm({ spec, project, given, busy, error, onSubmit, onBack }: {
  spec: WorkSpec; project: Project; given?: Record<string, string>; busy: boolean; error: string;
  onSubmit: (values: Record<string, string>) => void; onBack: () => void;
}) {
  const [values, setValues] = React.useState<Record<string, string>>(() => initial(spec, project, given));
  const touched = React.useRef(new Map<string, string>());
  const [showBackup, setShowBackup] = React.useState(false);
  const [copyStatus, setCopyStatus] = React.useState("");
  const backupRef = React.useRef<HTMLTextAreaElement>(null);
  const copyVersion = React.useRef(0);
  function change(key: string, value: string) {
    if (!touched.current.has(key)) touched.current.set(key, values[key] ?? "");
    copyVersion.current++;
    setCopyStatus("");
    setValues(v => ({ ...v, [key]: value }));
  }
  React.useEffect(() => {
    if (given || !project?.targetUsers) return;
    setValues(v => {
      const next = { ...v };
      for (const f of spec.fields) if ((f.key === "audience" || f.key === "user") && !touched.current.has(f.key) && !v[f.key]) next[f.key] = project.targetUsers;
      return next;
    });
  }, [project?.targetUsers, spec.fields, given]);

  React.useEffect(() => { try { localStorage.removeItem(KEY(spec.id)); } catch { /* legacy cache never read */ } }, [spec.id]);
  const ready = spec.fields.every((f) => f.optional || (values[f.key] ?? "").trim().length > 0);

  const dirty = Array.from(touched.current).some(([key, original]) => (values[key] ?? "") !== original);
  const hasContent = spec.fields.some(f => (values[f.key] ?? "").trim());
  const backup = [spec.label + " — unsaved brief", ...spec.fields.map(f => `${f.label}\n${values[f.key] ?? ""}`)].join("\n\n");

  function back() {
    if (dirty && !window.confirm("Leave this brief? Unsaved answers will be lost. You can keep a copy before leaving.")) return;
    onBack();
  }

  async function copyBackup() {
    const version = ++copyVersion.current;
    try {
      await navigator.clipboard.writeText(backup);
      if (version !== copyVersion.current) return;
      setCopyStatus("Copied the brief. Keep it somewhere you trust.");
    } catch {
      if (version !== copyVersion.current) return;
      backupRef.current?.focus();
      backupRef.current?.select();
      setCopyStatus("Could not copy automatically. Select and copy the brief manually.");
    }
  }

  function submit() {
    if (!ready || busy) return;
    onSubmit(values);
  }

  return (
    <div className="wk-fade" style={{ display: "grid", gap: 18, maxWidth: 640 }}>
      <button type="button" className="wk-btn" onClick={back} style={{ ...btn(), width: "fit-content" }}>Back</button>
      <div>
        <h2 style={{ fontFamily: "'Syne', sans-serif", fontSize: 22, fontWeight: 700, color: "var(--bm-text)", margin: "0 0 4px" }}>{spec.label}</h2>
        <p style={{ ...muted, fontSize: 14 }}>{spec.blurb}</p>
      </div>
      <div style={{ display: "grid", gap: 16 }} onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && (e.target as HTMLElement).id.startsWith("f-")) { e.preventDefault(); submit(); } }}>
        {spec.fields.map((f) => (
          <div key={f.key}>
            <label htmlFor={`f-${f.key}`} style={label}>{f.label}{f.optional ? " (optional)" : ""}</label>
            {f.type === "long" ? (
              <textarea id={`f-${f.key}`} rows={3} maxLength={f.max} value={values[f.key] ?? ""} placeholder={f.placeholder} onChange={(e) => change(f.key, e.target.value)} style={{ ...input, fontSize: 16, resize: "vertical" }} />
            ) : f.type === "choice" ? (
              <select id={`f-${f.key}`} value={values[f.key] ?? ""} onChange={(e) => change(f.key, e.target.value)} style={{ ...input, fontSize: 16, minHeight: 44 }}>
                <option value="">Choose</option>
                {(f.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            ) : (
              <input id={`f-${f.key}`} maxLength={f.max} value={values[f.key] ?? ""} placeholder={f.placeholder} onChange={(e) => change(f.key, e.target.value)} style={{ ...input, fontSize: 16, minHeight: 44 }} />
            )}
            {f.type !== "choice" && f.max && (values[f.key]?.length ?? 0) >= f.max * 0.7 && (
              <p aria-live="polite" style={{ ...muted, marginTop: 4, color: (values[f.key]?.length ?? 0) >= f.max ? "var(--bm-red)" : undefined }}>
                {values[f.key]?.length}/{f.max}{(values[f.key]?.length ?? 0) >= f.max ? " Limit reached. Anything longer is cut off, so shorten this or move detail into a longer box." : ""}
              </p>
            )}
          </div>
        ))}
        {error && <p role="alert" style={{ ...muted, color: "var(--bm-red)" }}>{error}</p>}
        <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
          <button type="button" className="wk-btn" disabled={!ready || busy} onClick={submit} style={{ ...btn(true), minHeight: 44, padding: "0 22px", opacity: !ready || busy ? 0.55 : 1 }}>{busy ? "Preparing…" : "Prepare"}</button>
          <span style={muted}>{busy ? "About 15 seconds." : "Unknowns are marked [add: ...]."}</span>
        </div>
        {hasContent && (dirty || error) && (
          <div style={{ display: "grid", gap: 8 }}>
            <button type="button" className="wk-btn" style={{ ...btn(showBackup), width: "fit-content" }} aria-expanded={showBackup} aria-controls="work-brief-backup" onClick={() => { copyVersion.current++; setShowBackup(v => !v); setCopyStatus(""); }}>
              {showBackup ? "Hide brief backup" : "Keep a copy of this brief"}
            </button>
            <div id="work-brief-backup" hidden={!showBackup}>
              <p style={muted}>This is a local, unsaved copy of your current answers. Nothing is stored or sent by this backup.</p>
              <textarea ref={backupRef} aria-label="Unsaved brief backup" readOnly rows={6} value={backup} style={{ ...input, fontSize: 16, marginTop: 8, resize: "vertical" }} />
              <button type="button" className="wk-btn" style={{ ...btn(), marginTop: 8 }} onClick={() => void copyBackup()}>Copy brief</button>
              {copyStatus && <p role="status" style={muted}>{copyStatus}</p>}
            </div>
          </div>
        )}

      </div>
    </div>
  );
}
