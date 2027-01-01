"use client";
import React from "react";
import { GROUP_LABEL, GROUP_ORDER, searchCatalog, type CatalogEntry, type WorkGroup } from "@/lib/work/registry";
import type { LucideIcon } from "lucide-react";
import { MessageSquare, SearchCheck, Globe, Landmark, Hammer, FileText } from "lucide-react";
import { input, muted } from "./ui";

const GROUP_ICON: Record<WorkGroup, LucideIcon> = { reach: MessageSquare, validate: SearchCheck, publish: Globe, raise: Landmark, build: Hammer };
const Tile = ({ Icon }: { Icon: LucideIcon }) => (
  <span aria-hidden className="wk-tile"><Icon size={16} /></span>
);

export default function Catalog({ entries, recommended = [], recent, onPick, onOpenItem }: {
  entries: CatalogEntry[];
  recommended?: Array<{ entry: CatalogEntry; reason: string }>;
  recent: Array<{ id: string; title: string; kind: string }>;
  onPick: (e: CatalogEntry) => void;
  onOpenItem: (id: string) => void;
}) {
  const [q, setQ] = React.useState("");
  const [group, setGroup] = React.useState("");
  const shown = searchCatalog(entries, q).filter(entry => !group || entry.group === group);
  const browsing = !q.trim() && !group;
  return (
    <div style={{ display: "grid", gap: 22 }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        <input type="search" className="wk-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search: email, pricing, pitch" aria-label="Search work" style={{ ...input, flex: "2 1 210px", minWidth: 0, fontSize: 16 }} />
        <select className="wk-search" aria-label="Tool group" style={{ ...input, flex: "1 1 172px", minWidth: 0, minHeight: 44 }} value={group} onChange={e => setGroup(e.target.value)}>
          <option value="">All tools ({entries.length})</option>
          {GROUP_ORDER.filter(g => entries.some(e => e.group === g)).map(g =>
            <option key={g} value={g}>{GROUP_LABEL[g].label} ({entries.filter(e => e.group === g).length})</option>)}
        </select>
      </div>
      {recommended.length > 0 && browsing && (
        <section aria-label="Recommended for you">
          <h2 style={heading}>Recommended for where you are</h2>
          <div className="wk-list">
            {recommended.map(({ entry, reason }) => (
              <button key={entry.id} type="button" className="wk-row" onClick={() => onPick(entry)}>
                <Tile Icon={GROUP_ICON[entry.group]} />
                <span style={{ minWidth: 0, flex: 1 }}>
                  <span style={{ display: "block", fontSize: 14, fontWeight: 600, color: "var(--bm-text)" }}>{entry.label}</span>
                  <span style={{ display: "block", ...muted, marginTop: 2 }}>{reason}</span>
                </span>
                <span className="wk-go" aria-hidden>›</span>
              </button>
            ))}
          </div>
        </section>
      )}
      {recent.length > 0 && browsing && (
        <section aria-label="Recent">
          <h2 style={heading}>Recent</h2>
          <div className="wk-list">
            {recent.slice(0, 3).map((r) => (
              <button key={r.id} type="button" className="wk-row" onClick={() => onOpenItem(r.id)}>
                <Tile Icon={FileText} />
                <span style={{ flex: 1, fontSize: 14, fontWeight: 600, color: "var(--bm-text)", overflowWrap: "anywhere" }}>{r.title}</span>
                <span className="wk-go" aria-hidden>›</span>
              </button>
            ))}
          </div>
        </section>
      )}
      {shown.length === 0 && <p style={muted}>No matching tools. <button className="wk-btn" type="button" style={{ ...input, marginTop: 8 }} onClick={() => { setGroup(""); setQ(""); }}>Show all tools</button></p>}
      {GROUP_ORDER.map((g: WorkGroup) => {
        const list = shown.filter((e) => e.group === g);
        if (!list.length) return null;
        return (
          <section key={g} aria-label={GROUP_LABEL[g].label}>
            <h2 style={heading}>{GROUP_LABEL[g].label} <span style={{ ...muted, display: "inline", fontFamily: "inherit", fontWeight: 400 }}>{GROUP_LABEL[g].blurb}</span></h2>
            <div className="wk-list">
              {list.map((e) => (
                <button key={e.id} type="button" className="wk-row" onClick={() => onPick(e)}>
                  <Tile Icon={GROUP_ICON[g]} />
                  <span style={{ minWidth: 0, flex: 1 }}>
                    <span style={{ display: "block", fontSize: 14.5, fontWeight: 600, color: "var(--bm-text)" }}>{e.label}</span>
                    <span style={{ display: "block", fontSize: 12.5, color: "var(--bm-text3)", marginTop: 2 }}>{e.blurb}</span>
                  </span>
                  <span className="wk-go" aria-hidden>›</span>
                </button>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

const heading: React.CSSProperties = { fontFamily: "'Syne', sans-serif", fontSize: 15, fontWeight: 700, color: "var(--bm-text)", margin: "0 0 8px 2px" };
