"use client";
import React from "react";
import { channels, type Packet } from "./model";

export type Decision = { name: string; draft: string; questions: string };

function Copy({ value, label }: { value: string; label: string }) {
  const [result, setResult] = React.useState<{ text: string; ok: boolean }>();
  return <div className="mi-row">
    <button type="button" disabled={!value.trim()} onClick={async () => {
      try { await navigator.clipboard.writeText(value); setResult({ text: value, ok: true }); }
      catch { setResult({ text: value, ok: false }); }
    }}>Copy {label}</button>
    <small role="status">{result?.text === value && (result.ok ? "Copied" : "Select the text and copy it manually.")}</small>
  </div>;
}

export function Review({ packet, onReview }: { packet: Packet; onReview: (choice: Decision) => void }) {
  const [index, setIndex] = React.useState(0);
  const person = packet.candidates[index];
  const [messages, setMessages] = React.useState(() => packet.candidates.map(p => [
    p.draft, "Hi " + p.name + " team. " + packet.questions[0] + " A short reply would help."
  ]));
  const [version, setVersion] = React.useState(0);
  const [questions, setQuestions] = React.useState(packet.questions.join("\n"));
  const [checked, setChecked] = React.useState(false);
  const draft = messages[index][version];
  return <div className="mi-stack">
    <h3>1. Check a prospect</h3>
    <label>Sample prospects
      <select aria-label="Sample prospects" value={index} onChange={e => { setIndex(Number(e.target.value)); setChecked(false); }}>
        {packet.candidates.map((p, i) => <option key={p.id} value={i}>{p.name}</option>)}
      </select>
    </label>
    <div className="mi-callout">
      <strong>{person.source === "tracker" ? "Tracker" : "Saved lead"} · {person.name}</strong>
      <p>{person.evidence} No verified contact or reply.</p>
      <small>{person.sourceUrl}</small>
    </div>
    <div className="mi-row mi-ends mi-line">
      <h3>2. Edit your {channels[packet.channel]} draft</h3>
      <button type="button" onClick={() => { setVersion(1 - version); setChecked(false); }}>{version ? "Use original" : "Try shorter version"}</button>
    </div>
    <label>{version ? "Short message" : "Original message"}
      <textarea aria-label={version ? "Short message" : "Original message"} rows={5} maxLength={600} value={draft} onChange={e => {
        const value = e.target.value;
        setMessages(all => all.map((pair, i) => i === index ? pair.map((v, j) => j === version ? value : v) : pair));
        setChecked(false);
      }} />
    </label>
    <Copy label="message" value={draft} />
    <h3 className="mi-line">3. Review the interview kit</h3>
    <label>Questions for the conversation
      <textarea aria-label="Questions for the conversation" rows={7} maxLength={1200} value={questions} onChange={e => { setQuestions(e.target.value); setChecked(false); }} />
    </label>
    <Copy label="questions" value={questions} />
    <label className="mi-check">
      <input type="checkbox" checked={checked} onChange={e => setChecked(e.target.checked)} />
      I reviewed the source, selected draft and questions for this example.
    </label>
    <button type="button" className="mi-main" disabled={!checked || !draft.trim() || !questions.trim()}
      onClick={() => onReview({ name: person.name, draft, questions })}>Approve example for manual use</button>
    <small>Approval marks this sample reviewed. Nothing is sent, published or saved.</small>
  </div>;
}

export type EvidenceStage = "report" | "receipt";
export function Reviewed({ choice, stage, onEvidence }: {
  choice: Decision; stage?: EvidenceStage; onEvidence: (next: EvidenceStage) => void;
}) {
  const reported = !!stage;
  const receipt = stage === "receipt";
  return <div className="mi-stack">
    <h3>Approved draft · {choice.name}</h3>
    <p style={{ whiteSpace: "pre-wrap" }}>{choice.draft}</p>
    <Copy value={choice.draft} label="approved draft" />
    <details>
      <summary>Interview kit</summary>
      <p style={{ whiteSpace: "pre-wrap" }}>{choice.questions}</p>
      <Copy value={choice.questions} label="kit" />
    </details>
    <div className="mi-callout mi-stack">
      <strong>Evidence · simulation only</strong>
      <p>Prepared · Draft and questions reviewed. Nothing sent by BuildMind.</p>
      <p>Founder report · {reported ? "Message sent manually (example)." : "No action reported."}</p>
      <p>Independent evidence · {receipt ? "Sample receipt R-01 confirms a reply only." : "No receipt."}</p>
      <p>Business outcome · No customer or revenue confirmed.</p>
      {!reported ? <button type="button" onClick={() => onEvidence("report")}>Simulate a manual send report</button> :
        !receipt && <button type="button" onClick={() => onEvidence("receipt")}>Show a sample verified reply</button>}
      <strong role="status">{receipt ? "Next · Ask when the problem last happened." :
        reported ? "Next · Wait for a reply before following up." : "Next · Check permission before contacting anyone."}</strong>
    </div>
  </div>;
}
