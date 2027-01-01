"use client";
import React from "react";
import type { CatalogEntry } from "@/lib/work/registry";
import { channels, samples, scope, snapshot, type Channel, type MissionView, type Sample } from "./model";
import { Review, Reviewed, type Decision, type EvidenceStage } from "./Review";
import MissionTools from "./MissionTools";
import "./preview.css";

type Props = { entries: CatalogEntry[]; onFind: (entry: CatalogEntry) => void };
type HistoryRow = { view: MissionView; activity: string[]; choice?: Decision; evidence?: EvidenceStage };
const labels = {
  queued: "Queued", running: "Preparing", needs_input: "Waiting for a source",
  ready_for_review: "Ready for review", canceled: "Canceled", reviewed: "Reviewed", expired: "Expired"
};
const scenarios = { normal: "Saved sources", missing: "Missing sources", error: "Read failed", offline: "Offline", expired: "Expired test" };

function Session({ sample, entries, onFind }: Props & { sample: Sample }) {
  const [audience, setAudience] = React.useState<string>(sample.audience);
  const [channel, setChannel] = React.useState<Channel>("email");
  const [consent, setConsent] = React.useState(false);
  const [scenario, setScenario] = React.useState<keyof typeof scenarios>("normal");
  const [current, setCurrent] = React.useState<HistoryRow>();
  const [history, setHistory] = React.useState<HistoryRow[]>([]);
  const [paused, setPaused] = React.useState(false);
  const [confirm, setConfirm] = React.useState(false);
  const [online, setOnline] = React.useState(true);
  const title = React.useRef<HTMLHeadingElement>(null);
  const settings = React.useRef<HTMLDetailsElement>(null);
  React.useEffect(() => {
    const sync = () => setOnline(navigator.onLine);
    sync();
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => { window.removeEventListener("online", sync); window.removeEventListener("offline", sync); };
  }, []);

  const view = current?.view;
  const state = view?.state;
  const terminal = state === "reviewed" || state === "canceled" || state === "expired";
  const offline = !online || scenario === "offline";
  const blocked = offline || scenario === "error";
  const packet = view?.artifact;
  const progress = state === "reviewed" ? 3 : state === "ready_for_review" ? 2 : state === "running" || state === "needs_input" ? 1 : 0;
  const status = blocked ? offline ? "Offline" : "Read unavailable" : paused ? "Paused" : state ? labels[state] : "Recommended";
  const focus = () => requestAnimationFrame(() => title.current?.focus());
  function start() {
    if (view || blocked || !consent || !audience.trim()) return;
    const first = snapshot(sample, scope(audience, channel), history.length, "queued");
    setCurrent({ view: first, activity: ["Scope approved for sample preparation."] });
    setConsent(false);
    if (settings.current) settings.current.open = false;
    focus();
  }
  function show(next: MissionView["state"], event: string, choice?: Decision) {
    if (!current || !view || terminal || blocked || (paused && next !== "canceled")) return;
    const example = snapshot(sample, view.request, history.length, next);
    setCurrent({ view: { ...example, revision: view.revision + 1 }, activity: [...current.activity, event], choice });
    setPaused(false);
    setConfirm(false);
    focus();
  }
  function togglePause() {
    if (!current || blocked || terminal) return;
    setCurrent({ ...current, activity: [...current.activity, paused ? "Preview resumed." : "Preview paused."] });
    setPaused(!paused);
  }
  function recordExample(next: EvidenceStage) {
    setCurrent(previous => {
      if (!previous?.choice || previous.view.state !== "reviewed" || blocked) return previous;
      if (next === "report" ? previous.evidence !== undefined : previous.evidence !== "report") return previous;
      const event = next === "report" ? "Example founder report of a manual send." : "Sample reply receipt R-01. No sale confirmed.";
      return { ...previous, evidence: next, activity: [...previous.activity, event] };
    });
  }
  function restart() {
    if (!current || !terminal || blocked) return;
    setHistory([current, ...history]);
    setCurrent(undefined);
    setScenario("normal");
    setConsent(false);
    focus();
  }

  return <div className="mi">
    <section className="mi-hero mi-stack" aria-labelledby="mi-title">
      <div className="mi-row mi-ends">
        <span className="mi-tag" role="status">{status}</span>
        <small>{sample.project} · Sample project</small>
      </div>
      <h2 tabIndex={-1} id="mi-title" ref={title}>Start a first-customer conversation</h2>
      {view && <p>{view.request.audience} · {channels[view.request.channel]} · $0 cap · 24 hours</p>}
      {blocked && <div className="mi-stack mi-callout" role="alert">
        <strong>{offline ? "Offline. The preview is on hold." : "Couldn’t read mission status."}</strong>
        <p>Progress is unknown. Check again before taking another action.</p>
        <button type="button" disabled={!online} onClick={() => { setScenario("normal"); focus(); }}>Retry preview</button>
      </div>}
      <div hidden={blocked}>
        {!view ? <div className="mi-stack">
          <p>Choose a prospect, edit a message and leave with four interview questions. You decide who to contact.</p>
          <div className="mi-fields">
            <label>Target audience
              <input maxLength={160} value={audience} onChange={e => { setAudience(e.target.value); setConsent(false); }} />
            </label>
            <label>Draft channel
              <select aria-label="Draft channel" value={channel} onChange={e => { setChannel(e.target.value as Channel); setConsent(false); }}>
                {Object.entries(channels).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
              </select>
            </label>
          </div>
          <div className="mi-callout mi-stack">
            <strong>Prepare only · $0 cap · 24 hours</strong>
            <p>Use fictional tracker entries and saved leads. No live research, messages or spending.</p>
          </div>
          <label className="mi-check"><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} />
            I approve this scope for {sample.project} in the preview.</label>
          <button className="mi-main" type="button" disabled={!audience.trim() || !consent} onClick={start}>Start mission preview</button>
        </div> : <div className="mi-stack">
          {state !== "canceled" && state !== "expired" && <div>
            <div className="mi-row mi-ends"><strong>{["Scope approved", "Check saved sources", "Review the packet", "Packet reviewed"][progress]}</strong>
              <small>{progress} of 3 steps</small></div>
            <progress aria-label="Mission progress" value={progress} max={3} />
          </div>}
          {!terminal && <div className="mi-row">
            {state === "queued" && <button className="mi-main" type="button" disabled={paused || confirm} onClick={() => show("running", "Checking sample tracker and saved leads.")}>Preview preparation</button>}
            {state === "running" && <button className="mi-main" type="button" disabled={paused || confirm} onClick={() =>
              scenario === "missing" ? show("needs_input", "No suitable sourced records.") :
              scenario === "expired" ? show("expired", "The sample time limit elapsed.") :
              show("ready_for_review", "Two sample prospects, message drafts and an interview kit prepared.")}>Show sample result</button>}
            <button type="button" disabled={confirm} onClick={togglePause}>{paused ? "Resume" : "Pause"}</button>
            <button type="button" disabled={confirm} onClick={() => setConfirm(true)}>Cancel mission</button>
          </div>}
          {confirm && <div className="mi-callout mi-stack">
            <strong>Stop this preview and discard unapproved edits?</strong>
            <div className="mi-row">
              <button type="button" onClick={() => setConfirm(false)}>Keep mission</button>
              <button type="button" onClick={() => show("canceled", "Canceled by founder.")}>Confirm cancel</button>
            </div>
          </div>}
          {paused && <p>Resume when you’re ready. Your edits are still here.</p>}
          <details className="mi-line">
            <summary>Activity · {current?.activity.length} events</summary>
            <ol>{current?.activity.map((event, i) => <li key={i}>{event}</li>)}</ol>
          </details>
          <div hidden={paused || confirm}>
            {state === "ready_for_review" && packet?.candidates.length && packet.state === state ?
              <Review packet={packet} onReview={choice => show("reviewed", "Example approved for manual use.", choice)} /> : null}
            {state === "needs_input" && <p>{packet?.steps[0]}</p>}
            {current?.choice && <Reviewed choice={current.choice} stage={current.evidence} onEvidence={recordExample} />}
            {(state === "expired" || state === "canceled") && <p>Preparation stopped. No outreach or spend occurred.</p>}
          </div>
          {terminal && <button type="button" onClick={restart}>Plan another mission</button>}
        </div>}
      </div>
    </section>
    <MissionTools entries={entries} onFind={onFind} />
    <details className="wk-list">
      <summary>Mission history · {history.length + (terminal ? 1 : 0)}</summary>
      <div className="mi-body">
        {!history.length && !terminal && <p>No finished examples in this session.</p>}
        {(terminal && current ? [current, ...history] : history).map(({ view: item, choice, activity }) =>
          <details key={item.id}>
            <summary>{labels[item.state]} · {item.request.audience} · {channels[item.request.channel]}</summary>
            <p>{sample.project} · Sample start {item.created_at.slice(0, 16).replace("T"," ")} UTC</p>
            <ol>{activity.map((event, i) => <li key={i}>{event}</li>)}</ol>
            {choice && <div style={{ whiteSpace: "pre-wrap" }}><strong>{choice.name}</strong><p>{choice.draft}</p><p>{choice.questions}</p></div>}
          </details>)}
      </div>
    </details>
    <details className="wk-list" ref={settings}>
      <summary>Sample conditions</summary>
      <div className="mi-body">
        <label>Example source state
          <select aria-label="Example source state" disabled={!!view} value={scenario} onChange={e => { setScenario(e.target.value as keyof typeof scenarios); setConsent(false); }}>
            {Object.entries(scenarios).map(([key, value]) => <option value={key} key={key}>{value}</option>)}
          </select>
        </label>
        <small>Choose before starting. Each step advances manually.</small>
      </div>
    </details>
  </div>;
}

export default function MissionPreview(props: Props) {
  const [index, setIndex] = React.useState(0);
  return <div className="mi">
    <Session key={index} {...props} sample={samples[index]} />
    <label>Sample founder
      <select aria-label="Sample founder" value={index} onChange={e => {
        if (window.confirm("Switch examples? This clears all local edits and mission history.")) setIndex(Number(e.target.value));
      }}>
        {samples.map((s,i) => <option key={s.project} value={i}>{s.founder} · {s.project}</option>)}
      </select>
    </label>
  </div>;
}
