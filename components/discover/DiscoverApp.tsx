"use client";
import { useState } from "react";
import Link from "next/link";
import { EvidenceCardView } from "./EvidenceCardView";
import { EXAMPLES } from "@/lib/discovery/examples";
import type { Claim, MarketRoute } from "@/lib/discovery/types";

type Path = "idea" | "problem";
type Research = { claims: Claim[]; sourcesRead: number; partial: boolean; note: string | null };
const field = { width: "100%", boxSizing: "border-box", padding: "10px 12px", fontSize: 16, borderRadius: 8, border: "1px solid var(--bm-border)", background: "var(--bm-bg)", color: "var(--bm-text)" } as const;
const btn = { padding: "10px 14px", fontSize: 14, fontWeight: 600, borderRadius: 8, border: "1px solid var(--bm-border)", background: "var(--bm-bg3)", color: "var(--bm-text)", cursor: "pointer", minHeight: 44 } as const;

async function post<T>(url: string, body: unknown): Promise<{ status: number; body: T & { ok?: boolean; error?: string } }> {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}

export default function DiscoverApp() {
  const [path, setPath] = useState<Path | null>(null);
  const [form, setForm] = useState({ idea: "", buyer: "", geography: "", workflow: "" });
  const [id, setId] = useState<string | undefined>();
  const [routes, setRoutes] = useState<MarketRoute[]>([]);
  const [research, setResearch] = useState<Record<string, Research>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [signalled, setSignalled] = useState<Record<string, boolean>>({});
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function explore(edits?: { routeId: string; key: "geography" | "buyer"; value: string }[]) {
    setBusy(true); setMsg(null);
    const r = await post<{ id: string; routes: MarketRoute[] }>("/api/discovery/explore", { id, ...form, edits });
    setBusy(false);
    if (!r.body.ok) return setMsg(r.body.error ?? "Could not save. Try again.");
    setId(r.body.id); setRoutes(r.body.routes);
  }
  async function runResearch(routeId: string) {
    if (!id) return;
    setBusy(true); setMsg(null);
    const r = await post<{ result: Research }>("/api/discovery/research", { explorationId: id, routeId });
    setBusy(false);
    if (r.status === 503 || r.status === 404) return setMsg("Live research is not switched on here. The examples below show what a finished card looks like.");
    if (!r.body.ok) return setMsg(r.body.error ?? "Research did not finish. Try again.");
    setResearch((s) => ({ ...s, [routeId]: r.body.result }));
    if (r.body.result.note) setMsg(r.body.result.note);
  }
  async function signal(key: string) {
    const r = await post<{ alreadyCounted: boolean }>("/api/discovery/signal", { questionKey: key });
    if (r.body.ok) setSignalled((s) => ({ ...s, [key]: true }));
  }
  async function decide(decision: "hold" | "dismissed") {
    if (!id) return;
    const r = await post<object>("/api/discovery/decide", { explorationId: id, decision });
    setMsg(r.body.ok ? (decision === "hold" ? "Held. Nothing was added to Today." : "Dismissed. Nothing was added to Today.") : r.body.error ?? "Could not save. Try again.");
  }

  return (
    <main style={{ maxWidth: 720, margin: "0 auto", padding: "24px 16px 64px", color: "var(--bm-text)" }}>
      <h1 style={{ fontSize: 24, margin: 0 }}>Find a problem worth checking</h1>
      <p style={{ fontSize: 14, lineHeight: 1.6, color: "var(--bm-text2)" }}>This is exploring, not a project. Nothing here creates a company, a project or a Today task unless you approve it.</p>

      {!path && (
        <div style={{ display: "grid", gap: 10, marginTop: 16 }}>
          <button style={btn} onClick={() => setPath("idea")}>I have an idea</button>
          <button style={btn} onClick={() => setPath("problem")}>Help me find a problem</button>
        </div>
      )}

      {path && (
        <form style={{ display: "grid", gap: 10, marginTop: 16 }} onSubmit={(e) => { e.preventDefault(); void explore(); }}>
          {path === "idea" && (<label style={{ fontSize: 14 }}>Your idea in a sentence<textarea style={{ ...field, minHeight: 70 }} value={form.idea} onChange={set("idea")} maxLength={400} /></label>)}
          <label style={{ fontSize: 14 }}>{path === "idea" ? "Who is it for? (optional)" : "Which people or businesses do you want to understand?"}<input style={field} value={form.buyer} onChange={set("buyer")} maxLength={400} /></label>
          <label style={{ fontSize: 14 }}>Where are those buyers? (optional, a city, country or "overseas")<input style={field} value={form.geography} onChange={set("geography")} maxLength={400} /></label>
          <label style={{ fontSize: 14 }}>What do they do that you want to improve? (optional)<input style={field} value={form.workflow} onChange={set("workflow")} maxLength={400} /></label>
          <p style={{ margin: 0, fontSize: 12, color: "var(--bm-text3)" }}>We use only what you type. We do not use your location, IP address or time zone.</p>
          <div style={{ display: "flex", gap: 10 }}><button type="submit" style={btn} disabled={busy}>{busy ? "Working…" : "Find evidence"}</button><button type="button" style={btn} onClick={() => { setPath(null); setRoutes([]); setId(undefined); }}>Back</button></div>
        </form>
      )}

      {msg && <p role="status" style={{ marginTop: 12, fontSize: 14, color: "var(--bm-text2)" }}>{msg}</p>}

      {routes.map((r) => (
        <section key={r.id} style={{ marginTop: 24 }}>
          <h2 style={{ fontSize: 17, margin: "0 0 4px" }}>{r.label}</h2>
          <p style={{ fontSize: 13, color: "var(--bm-text3)", margin: "0 0 8px" }}>Local and international evidence are kept apart. What we assumed (edit anything that is wrong):</p>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, lineHeight: 1.6 }}>{r.assumptions.map((a) => <li key={a.key}>{a.key}: {a.value} ({a.source === "founder" ? "you set this" : "inferred from your text"})</li>)}</ul>
          {r.question ? (
            <QuestionForm text={r.question.text} k={r.question.key} onAnswer={(v) => explore([{ routeId: r.id, key: r.question!.key, value: v }])} signalled={Boolean(signalled[`${r.question.key}:${r.id}`])} onSignal={() => signal(`${r.question!.key}:${r.id}`.toLowerCase().replace(/[^a-z0-9:_-]/g, "-").slice(0, 80))} />
          ) : (
            <div style={{ marginTop: 12 }}>
              {!research[r.id] && <button style={btn} onClick={() => runResearch(r.id)} disabled={busy}>{busy ? "Searching…" : "Search for evidence"}</button>}
              {research[r.id] && (
                <EvidenceCardView title={r.segment || r.label} route={r} claims={research[r.id].claims} mixedMarkets={routes.length > 1}
                  actions={<div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}><button style={btn} onClick={() => decide("hold")}>Hold for now</button><button style={btn} onClick={() => decide("dismissed")}>Dismiss</button></div>} />
              )}
            </div>
          )}
        </section>
      ))}

      <h2 style={{ fontSize: 18, margin: "40px 0 4px" }}>Two worked examples</h2>
      <p style={{ fontSize: 13, color: "var(--bm-text3)", margin: "0 0 12px" }}>These show what a finished card looks like. They are not live findings and do not show demand.</p>
      <div style={{ display: "grid", gap: 16 }}>
        {EXAMPLES.map((ex) => <EvidenceCardView key={ex.id} title={ex.title} label={ex.label} route={ex.route} claims={ex.claims} caveats={[...ex.caveats, `Source wording checked on ${ex.checkedOn}.`]} />)}
      </div>
      <p style={{ marginTop: 24, fontSize: 13 }}><Link href="/today" style={{ color: "var(--bm-accent)" }}>Back to Today</Link></p>
    </main>
  );
}

function QuestionForm({ text, k, onAnswer, signalled, onSignal }: { text: string; k: string; onAnswer: (v: string) => void; signalled: boolean; onSignal: () => void }) {
  const [v, setV] = useState("");
  return (
    <div style={{ marginTop: 12, padding: 12, borderRadius: 8, background: "var(--bm-bg3)" }}>
      <p style={{ margin: 0, fontSize: 14 }}>{text}</p>
      <input aria-label={k} style={{ ...field, marginTop: 8 }} value={v} onChange={(e) => setV(e.target.value)} maxLength={200} />
      <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
        <button style={btn} disabled={!v.trim()} onClick={() => onAnswer(v.trim())}>Use this answer</button>
        <button style={btn} disabled={signalled} onClick={onSignal}>{signalled ? "Counted, thanks" : "I'd use an answer to this"}</button>
      </div>
      <p style={{ margin: "6px 0 0", fontSize: 12, color: "var(--bm-text3)" }}>The second button only counts that you'd find an answer useful. It does not start research or show that anyone will pay.</p>
    </div>
  );
}
