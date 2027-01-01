"use client";
import { OUTCOME } from "@/lib/prep/context";
import React from "react";
import { SPEC_BY_ID, EXISTING } from "@/lib/work/registry";
import { btn, input, muted } from "./ui";

export interface LibraryRow { id: string; kind: string; title: string; status: string; updated_at: string; source?: "prep"; task?: string; project?: string | null; project_id?: string | null; outcome?: string | null }

const when = (iso: string) => { const d = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000); return !Number.isFinite(d) ? "date unavailable" : d <= 0 ? "today" : d === 1 ? "yesterday" : `${d} days ago`; };
const STATUS: Record<string, string> = { draft: "Draft", used: "Used", sent: "Sent" };

function toolLabel(row: LibraryRow) {
  return SPEC_BY_ID[row.kind]?.label ?? EXISTING.find(e => e.kind === row.kind)?.label ?? (row.kind === "evidence_test" ? "Evidence test" : row.kind);
}

const filterStyle = { ...input, fontSize: 16, flex: "1 1 145px", minWidth: 0, minHeight: 44 };

export default function Library({ rows, setup, state = "ready", onRetry, onOpen }: { rows: LibraryRow[]; setup: boolean; state?: "loading" | "ready" | "error"; onRetry?: () => void; onOpen: (id: string, row: LibraryRow, origin: HTMLButtonElement) => void }) {
  const [filters, setFilters] = React.useState(false);
  const [all, setAll] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [project, setProject] = React.useState("");
  const [status, setStatus] = React.useState("");
  const [result, setResult] = React.useState("");
  const projects = new Map<string, string>();
  for (const row of rows) {
    if (row.project_id) projects.set(row.project_id, row.project || "Unnamed project");
  }
  const notice = state === "loading" ? (rows.length ? "Refreshing your library. Showing the last loaded items." : "Loading your saved work…")
    : state === "error" ? (rows.length ? "Could not refresh. Showing the last loaded items." : "Could not load your saved work.")
    : setup ? "Some saved work may be unavailable. Try again later." : null;
  if (!rows.length && !notice) return <p role="status" style={muted}>Nothing saved yet. Prepare something and it appears here.</p>;
  const terms = query.trim().toLowerCase().split(/\s+/);
  const matches = rows.filter(r => {
    if (project && (r.project_id || "none") !== project) return false;
    if (status && r.status !== status) return false;
    if (result && (r.outcome || "none") !== result) return false;
    const index = [r.title, r.task, r.project, toolLabel(r), r.outcome && OUTCOME[r.outcome]].join(" ").toLowerCase();
    return terms.every(t => index.includes(t));
  });
  const shown = all ? matches : matches.slice(0, 30);
  return (
    <div className="wd-library">
      <div className="wd-filters">
        {notice && <p role="status" style={muted}>{notice}</p>}
        {state === "error" && onRetry && <button type="button" onClick={onRetry} className="wk-btn bm-readable-control" style={{ ...muted, marginTop: 8, border: "1px solid var(--bm-border2)", borderRadius: 8, padding: "8px 14px", background: "transparent", cursor: "pointer" }}>Retry library</button>}
        {rows.length > 0 && <p style={{ ...muted, marginTop: notice ? 8 : 0 }}>Newest first · Results are self-reported.</p>}
        {!!rows.length && <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 10 }} onChange={() => setAll(false)}>
          <input className="wk-search" type="search" aria-label="Search saved work" placeholder="Search saved work" value={query} onChange={e => setQuery(e.target.value)} style={{ ...input, fontSize: 16, minWidth: 0 }} />
          <button type="button" style={btn()} className="wk-btn" aria-expanded={filters} aria-controls="saved-filters" onClick={() => setFilters(!filters)}>Filters{(project || status || result) && " · " + [project,status,result].filter(Boolean).length}</button>
          <div id="saved-filters" hidden={!filters} className="wd-choices">
          <select className="wk-search" aria-label="Saved project" style={filterStyle} value={project} onChange={e => setProject(e.target.value)}>
            <option value="">All projects</option>
            {Array.from(projects, ([id, name]) => <option key={id} value={id}>{name}{Array.from(projects.values()).filter(n => n === name).length > 1 ? " · " + id.slice(-6) : ""}</option>)}
            <option value="none">No linked project</option>
          </select>
          <select className="wk-search" aria-label="Saved status" style={filterStyle} value={status} onChange={e => setStatus(e.target.value)}>
            <option value="">All statuses</option>
            {Array.from(new Set(rows.map(r => r.status)), s => <option key={s} value={s}>{STATUS[s] ?? s}</option>)}
          </select>
          <select className="wk-search" aria-label="Recorded result" style={filterStyle} value={result} onChange={e => setResult(e.target.value)}>
            <option value="">All results</option>
            {Array.from(new Set(rows.map(r => r.outcome || "none")), s => <option key={s} value={s}>{s === "none" ? "No result" : OUTCOME[s] ?? s.replace(/_/g, " ")}</option>)}
          </select>
          </div>
          <div style={{ width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
            <span role="status" style={muted}>{matches.length ? matches.length + " of " + rows.length + " loaded" : "No matching saved work"}</span>
            {(query || project || status || result) && <button type="button" className="wk-btn" style={btn()} onClick={() => { setAll(false); setQuery(""); setProject(""); setStatus(""); setResult(""); }}>Clear filters</button>}
          </div>
        </div>}
      </div>
      <div className="wd-items">
      {shown.map((r) => (
        <button key={r.id} type="button" className="wk-row" onClick={event => onOpen(r.id, r, event.currentTarget)}>
          <span style={{ minWidth: 0 }}>
            <span style={{ display: "block", fontSize: "var(--text-md)", fontWeight: 600, color: "var(--bm-text)", overflowWrap: "anywhere" }}>{r.title}</span>
            {r.source === "prep" && <span style={muted}>Prepared plan · May regenerate</span>}
            <span style={{ display: "block", fontSize: "var(--text-sm)", color: "var(--bm-text3)", marginTop: 4, overflowWrap: "anywhere" }}>{toolLabel(r)}, {when(r.updated_at)}{r.project ? ` · ${r.project}` : r.project_id ? " · Project name unavailable" : " · No linked project"}</span>
            {r.source === "prep" && r.task && <span style={{ display: "block", fontSize: "var(--text-sm)", color: "var(--bm-text3)", marginTop: 2, overflowWrap: "anywhere" }}>For: {r.task.length > 110 ? `${r.task.slice(0, 107)}...` : r.task}</span>}
            {r.outcome && <span style={{ display: "block", fontSize: "var(--text-sm)", color: "var(--bm-text2, var(--bm-text3))", marginTop: 2 }}>Result you recorded: {OUTCOME[r.outcome] ?? r.outcome.replace(/_/g, " ")}</span>}
          </span>
          <span style={{ fontSize: 13, fontWeight: 600, color: "var(--bm-text2)", overflowWrap: "anywhere", flexShrink: 0, minWidth: "3em", maxWidth: "30%", textAlign: "right" }}>{STATUS[r.status] ?? r.status}</span>
        </button>
      ))}
      {!all && matches.length > 30 && (
        <button type="button" className="wk-row" onClick={() => setAll(true)} style={{ justifyContent: "center", minHeight: 44 }}>Show {matches.length - 30} older</button>
      )}
      </div>
    </div>
  );
}
