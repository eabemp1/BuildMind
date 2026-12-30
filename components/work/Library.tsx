"use client";
import { OUTCOME } from "@/lib/prep/context";
import React from "react";
import { SPEC_BY_ID, EXISTING } from "@/lib/work/registry";
import { muted } from "./ui";

export interface LibraryRow { id: string; kind: string; title: string; status: string; updated_at: string; source?: "prep"; task?: string; project?: string | null; project_id?: string | null; outcome?: string | null }

const when = (iso: string) => { const d = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000); return !Number.isFinite(d) ? "date unavailable" : d <= 0 ? "today" : d === 1 ? "yesterday" : `${d} days ago`; };
const STATUS: Record<string, string> = { draft: "Draft", used: "Used", sent: "Sent" };

export default function Library({ rows, setup, state = "ready", onRetry, onOpen }: { rows: LibraryRow[]; setup: boolean; state?: "loading" | "ready" | "error"; onRetry?: () => void; onOpen: (id: string, row?: LibraryRow) => void }) {
  const [all, setAll] = React.useState(false);
  const notice = state === "loading" ? (rows.length ? "Refreshing your library. Showing the last loaded items." : "Loading your saved work…")
    : state === "error" ? (rows.length ? "Could not refresh. Showing the last loaded items." : "Could not load your saved work.")
    : setup ? "Some saved work may be unavailable. Try again later." : null;
  if (!rows.length && !notice) return <p role="status" style={muted}>Nothing saved yet. Prepare something and it appears here.</p>;
  const shown = all ? rows : rows.slice(0, 30);
  return (
    <div className="wk-list">
      <div style={{ padding: "12px 16px" }}>
        {notice && <p role="status" style={muted}>{notice}</p>}
        {state === "error" && onRetry && <button type="button" onClick={onRetry} className="wk-btn bm-readable-control" style={{ ...muted, marginTop: 8, border: "1px solid var(--bm-border2)", borderRadius: 8, padding: "8px 14px", background: "transparent", cursor: "pointer" }}>Retry library</button>}
        {rows.length > 0 && <p style={{ ...muted, marginTop: notice ? 8 : 0 }}>Saved work, newest first. Older prepared plans may prepare again when opened.</p>}
      </div>
      {shown.map((r) => (
        <button key={r.id} type="button" className="wk-row" onClick={() => onOpen(r.id, r)}>
          <span style={{ minWidth: 0 }}>
            <span style={{ display: "block", fontSize: "var(--text-md)", fontWeight: 600, color: "var(--bm-text)", overflowWrap: "anywhere" }}>{r.title}</span>
            <span style={{ display: "block", fontSize: "var(--text-sm)", color: "var(--bm-text3)", marginTop: 4, overflowWrap: "anywhere" }}>{SPEC_BY_ID[r.kind]?.label ?? EXISTING.find((e) => e.kind === r.kind)?.label ?? (r.kind === "evidence_test" ? "Evidence test" : r.kind)}, {when(r.updated_at)}{r.project ? ` · ${r.project}` : r.project_id ? " · Project name unavailable" : " · No linked project"}</span>
            {r.source === "prep" && r.task && <span style={{ display: "block", fontSize: "var(--text-sm)", color: "var(--bm-text3)", marginTop: 2, overflowWrap: "anywhere" }}>For: {r.task.length > 110 ? `${r.task.slice(0, 107)}...` : r.task}</span>}
            {r.outcome && <span style={{ display: "block", fontSize: "var(--text-sm)", color: "var(--bm-text2, var(--bm-text3))", marginTop: 2 }}>Result you recorded: {OUTCOME[r.outcome] ?? r.outcome.replace(/_/g, " ")}</span>}
          </span>
          <span style={{ fontSize: "var(--text-xs)", fontWeight: 600, color: r.status === "draft" ? "var(--bm-text3)" : "var(--bm-green)", overflowWrap: "anywhere", flexShrink: 0, minWidth: "3em", maxWidth: "30%", textAlign: "right" }}>{STATUS[r.status] ?? r.status}</span>
        </button>
      ))}
      {!all && rows.length > 30 && (
        <button type="button" className="wk-row" onClick={() => setAll(true)} style={{ justifyContent: "center", minHeight: 44 }}>Show {rows.length - 30} older</button>
      )}
    </div>
  );
}
