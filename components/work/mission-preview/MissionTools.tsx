"use client";
import React from "react";
import { GROUP_LABEL, GROUP_ORDER, SPEC_BY_ID, searchCatalog, type CatalogEntry, type WorkGroup } from "@/lib/work/registry";
import { previewTools } from "./model";

const goals: Record<WorkGroup, { title: string; needs: string; check: string; done: string }> = {
  reach: { title: "Find customers", needs: "An audience and an allowed contact channel", check: "Confirm the source and permission. Track replies separately.", done: "A relevant contact or draft reviewed" },
  validate: { title: "Test demand or pricing", needs: "One assumption and a target customer", check: "Keep actual responses separate from predictions.", done: "A specific test ready to run" },
  publish: { title: "Launch or grow", needs: "The offer and verified product details", check: "Check every product claim, price and policy.", done: "A draft or review ready for sign-off" },
  raise: { title: "Apply for funding", needs: "Eligibility criteria and dated traction records", check: "Link each figure to its source before submitting.", done: "A supported pitch or application for review" },
  build: { title: "Plan the next sprint", needs: "A project goal and real constraints", check: "Compare milestones with actual work and feedback.", done: "A reviewed plan or gap assessment" },
};

function capability(entry: CatalogEntry,pilot=false) {
  const goal = goals[entry.group];
  const spec = entry.source === "spec" ? SPEC_BY_ID[entry.id] : undefined;
  const example = previewTools.some(id => entry.id === id);
  return {
    ...entry, example,
    needs: entry.source === "tool" ? "A redacted screenshot" :
      spec?.fields.filter(f => !f.optional).map(f => f.label).join(", ") || goal.needs,
    output: entry.blurb, evidence: goal.check, completion: spec?.you || goal.done,
    permission: example ? (pilot?"First-customer test mission uses owned saved sources · $0 · approve exact scope":"Fictional project data only · $0 · approve scope before preview") :
      "Manual only · no mission access or budget. Check limits in the tool.",
  };
}

export default function MissionTools({ entries, onFind, pilot=false }: { entries: CatalogEntry[]; onFind: (entry: CatalogEntry) => void; pilot?:boolean }) {
  const [search, setSearch] = React.useState("");
  const matches = searchCatalog(entries, search);
  return <details className="wk-list">
    <summary>Explore all {entries.length} tools</summary>
    <div className="mi-body">
      <input type="search" placeholder="Search tools" aria-label="Search mission tools" value={search} onChange={e => setSearch(e.target.value)} />
      <p role="status">{matches.length} tools · {pilot?"Only the first-customer test mission is available. Other tools remain manual.":"Only the first-customer preview is available. All other missions are unavailable."}</p>
      <div className="mi-categories">
      {GROUP_ORDER.map(group => {
        const list = matches.filter(entry => entry.group === group);
        if (!list.length) return null;
        return <details className="mi-group" key={group + (search.trim() ? "-search" : "")} open={!!search.trim()}>
          <summary>{goals[group].title} · {list.length}</summary>
          <p>{GROUP_LABEL[group].label}</p>
          {list.map(entry=>capability(entry,pilot)).map(tool => <details key={tool.id} data-mission-tool={tool.id}>
            <summary>{tool.label} {tool.example && <small> · {pilot?"Test mission":"Preview"}</small>}</summary>
            <div className="mi-body">
              <strong>{tool.output}</strong>
              <p>Needs {tool.needs}</p>
              <p>{tool.evidence}</p>
              <p>Finish by checking this — {tool.completion}</p>
              <small>{tool.permission}</small>
              <button type="button" onClick={() => onFind(tool)}>Find in New</button>
            </div>
          </details>)}
        </details>;
      })}
      </div>
    </div>
  </details>;
}
