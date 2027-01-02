"use client";
import React from "react";
import { GROUP_LABEL, GROUP_ORDER, type CatalogEntry, type WorkGroup } from "@/lib/work/registry";
import { firstWin, searchByGoal } from "./searchByGoal";
import type { LucideIcon } from "lucide-react";
import { MessageSquare, SearchCheck, Globe, Landmark, Hammer, Search } from "lucide-react";
import type { LibraryRow } from "./Library";
import { btn, input, muted } from "./ui";

const icons: Record<WorkGroup, LucideIcon> = { reach: MessageSquare, validate: SearchCheck, publish: Globe, raise: Landmark, build: Hammer };

export default function Catalog({ entries, recommended, projectName, recent, onPick, onOpenItem, interview, extras, loading, unavailable, onRetry }: {
  entries: CatalogEntry[];
  recommended: Array<{ entry: CatalogEntry; reason: string }>;
  projectName?: string;
  recent: LibraryRow[];
  onPick: (e: CatalogEntry) => void;
  onOpenItem: (row: LibraryRow) => void;
  interview: React.ReactNode;
  extras: React.ReactNode;
  loading: boolean;
  unavailable: boolean;
  onRetry: () => void;
}) {
  const [q, setQ] = React.useState("");
  const search = React.useRef<HTMLInputElement>(null);
  function choose(entry: CatalogEntry) {
    if (entry.source === "existing" &&
      !window.confirm(`Open ${entry.label}? BuildMind may start preparing work immediately and use your AI allowance.`)) return;
    onPick(entry);
  }
  const matches = searchByGoal(entries, q);
  const browsing = !q.trim();
  const win = !browsing && matches.length === 1 ? firstWin[matches[0].id] : undefined;
  const first = recommended[0];
  const leadWithInterview = !first || first.entry.id === "existing:validation_kit";
  return (
    <div className="wd-home">
      <div className="wd-layout">
        <div className="wd-search">
          <Search aria-hidden size={18} />
          <input ref={search} type="search" className="wk-search" value={q} onChange={e => setQ(e.target.value)}
            placeholder="What do you need to get done?" maxLength={120} autoComplete="off" spellCheck={false} aria-label="Search work" />
        </div>

        {browsing && <section aria-label="Recommended for you">
          {loading ? <p role="status" style={muted}>Checking your project…</p> :
            unavailable ? <div role="status"><p>Could not load your project or saved work.</p>
              <button className="wk-btn" style={btn()} onClick={onRetry}>Retry</button></div> :
            leadWithInterview ? interview :
            <button className="wk-hero wd-lead" type="button" onClick={() => choose(first.entry)}>
              <span className="wd-eyebrow">Suggested for {projectName}</span>
              <strong>{first.entry.label} <span aria-hidden>→</span></strong>
              <span>{first.reason}</span>
              {first.entry.source === "existing" && <small>Opening this tool may use your AI allowance.</small>}
            </button>}
        </section>}

        <section aria-label="Find a tool">
          {browsing ? <h2>All tools <span>{entries.length}</span></h2> : <div className="wd-count">
            <span role="status">{matches.length ? matches.length + (matches.length === 1 ? " tool" : " tools") : "No matching tools"}</span>
            <button type="button" className="wk-btn" style={btn()} onClick={() => { setQ(""); search.current?.focus(); }}>Show all tools</button>
          </div>}
          <div className="wd-groups">
            {GROUP_ORDER.map(g => {
              const list = matches.filter(e => e.group === g);
              if (!list.length) return null;
              const Icon = icons[g];
              return <section key={g} aria-label={GROUP_LABEL[g].label}>
                <details key={browsing ? "collapsed" : q} open={!browsing}>
                  <summary>
                    <i><Icon size={17} aria-hidden /></i>
                    <div>{GROUP_LABEL[g].label}<small>{GROUP_LABEL[g].blurb}</small></div>
                    <span>{list.length}</span>
                  </summary>
                  {list.map(e => (
                    <button key={e.id} data-work-tool={e.id} type="button" className="wk-row" onClick={() => choose(e)}>
                      <span><strong>{e.label}</strong><small>{e.blurb}</small>
                        {e.source === "existing" && <small>May use AI allowance on open</small>}</span>
                      <span className="wk-go" aria-hidden>›</span>
                    </button>
                  ))}
                </details>
              </section>;
            })}
          </div>
        </section>

        {win && <section className="wk-card wd-win" aria-label="First win">
          <h2>A first win</h2>
          <p>{win[0]}</p>
          <strong>What to record</strong>
          <p>{win[1]}</p>
        </section>}
        {browsing && recent.length > 0 && <section aria-label="Recent">
          <h2>Recent work</h2>
          {(loading || unavailable) && <p style={muted}>Showing the last loaded items.</p>}
          <div className="wd-surface">{recent.map(row => (
            <button key={row.id} type="button" className="wk-row" onClick={() => onOpenItem(row)}>
              <span><strong>{row.title}</strong>
                <small>{row.project || (row.project_id ? "Project name unavailable" : "No linked project")}
                  {row.source === "prep" && " · May regenerate"}</small>
              </span>
              <span aria-hidden>›</span>
            </button>
          ))}</div>
        </section>}
        <details className="wd-more" hidden={!browsing}>
          <summary>More ways to work</summary>
          {(!leadWithInterview || unavailable) && interview}
          {extras}
        </details>
      </div>
    </div>
  );
}
