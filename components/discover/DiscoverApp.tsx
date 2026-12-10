"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { EvidenceCardView } from "./EvidenceCardView";
import { SourcesNote, SourceSummary } from "./LeadsList";
import { RESEARCH_RULES, type Hypothesis, type Lead } from "@/lib/discovery/research";
import { EXAMPLES } from "@/lib/discovery/examples";
import { routeFingerprint } from "@/lib/discovery/edits";
import { localDayKey } from "@/lib/actionId";
import { useProjectsQuery } from "@/lib/queries";
import type { Assumption, Claim, MarketRoute } from "@/lib/discovery/types";

const ASSUMPTION_LABELS: Record<Assumption["key"], string> = {
  buyer: "Buyer", user: "User", payer: "Payer", geography: "Location", businessType: "Business type", workflow: "Workflow",
};

type Path = "idea" | "problem";
type Research = { claims: Claim[]; sourcesRead: number; partial: boolean; note: string | null; leads?: Lead[]; hypotheses?: Hypothesis[]; rules?: number };
type Held = Research & { fingerprint: string };
const field = { width: "100%", boxSizing: "border-box", padding: "10px 12px", fontSize: 16, borderRadius: 8, border: "1px solid var(--bm-border2)", background: "var(--bm-bg)", color: "var(--bm-text)" } as const;
const btn = { padding: "10px 14px", fontSize: 14, fontWeight: 600, borderRadius: 8, border: "1px solid var(--bm-border2)", background: "var(--bm-bg3)", color: "var(--bm-text)", cursor: "pointer", minHeight: 44 } as const;

type Reply<T> = { status: number; body: T & { ok?: boolean; error?: string; code?: string; needsConfirm?: boolean; existing?: unknown; alreadyApplied?: boolean; existingTask?: string; existingProjectName?: string | null; targetProjectName?: string | null; pinned?: boolean; replacedTask?: string | null } };
/** A network failure is a result (status 0), never a thrown error that leaves the page stuck on "Working…". */
async function post<T>(url: string, body: unknown): Promise<Reply<T>> {
  try {
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  } catch {
    return { status: 0, body: { ok: false, error: "Could not reach the server. Check your connection and try again." } as Reply<T>["body"] };
  }
}

/** The open exploration lives in the address (?e=), so a refresh reopens it. */
function setAddress(id?: string) {
  try { const u = new URL(window.location.href); if (id) u.searchParams.set("e", id); else u.searchParams.delete("e"); window.history.replaceState(null, "", u); } catch { /* the address is a convenience */ }
}

export default function DiscoverApp() {
  const [path, setPath] = useState<Path | null>(null);
  const [form, setForm] = useState({ idea: "", buyer: "", geography: "", workflow: "" });
  const [id, setId] = useState<string | undefined>();
  const [routes, setRoutesState] = useState<MarketRoute[]>([]);
  const [research, setResearch] = useState<Record<string, Held>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const [signalled, setSignalled] = useState<Record<string, boolean>>({});
  // What is on screen NOW, so a slow reply can tell whether it still belongs to it.
  const routesRef = useRef<MarketRoute[]>([]);
  const epoch = useRef(0);
  const exploreSeq = useRef(0);
  const researchSeq = useRef<Record<string, number>>({});
  const setRoutes = (r: MarketRoute[]) => { routesRef.current = r; setRoutesState(r); };
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => { touch(); setForm((f) => ({ ...f, [k]: e.target.value })); };
  const [retry, setRetry] = useState<Record<string, boolean>>({});
  const note = (routeId: string, text: string | null) => setNotes((n) => { const next = { ...n }; if (text) next[routeId] = text; else delete next[routeId]; return next; });
  // Reopen a saved exploration after a refresh: read-only, so it never searches and never takes a search slot.
  // Newer work always wins: once the founder types, picks a path, searches or goes Back, a late (or retried) restore is dropped.
  const touched = useRef(false);
  const restoreSeq = useRef(0);
  const [restore, setRestore] = useState<"loading" | "failed" | "gone" | null>(null);
  const touch = () => { touched.current = true; restoreSeq.current++; setRestore(null); };
  async function restoreSaved() {
    const saved = new URLSearchParams(window.location.search).get("e");
    if (!saved || touched.current) return;
    const mine = ++restoreSeq.current;
    setRestore("loading");
    const current = () => restoreSeq.current === mine && !touched.current;
    let res: Response, b: { ok?: boolean; id?: string; input?: Partial<typeof form>; routes?: MarketRoute[]; research?: Record<string, Research> };
    try { res = await fetch(`/api/discovery/explore?id=${encodeURIComponent(saved)}`); b = await res.json().catch(() => ({})); } catch { if (current()) setRestore("failed"); return; }
    if (!current()) return;
    if (res.status === 404 || res.status === 400) { setAddress(); return setRestore("gone"); }
    if (!b.ok || !b.id || !b.routes) return setRestore("failed");
    setRestore(null);
    setId(b.id); setPath("idea"); setForm((f) => ({ ...f, ...b.input }));
    setRoutes(b.routes);
    const held: Record<string, Held> = {};
    for (const r of b.routes) { const x = b.research?.[r.id]; if (x && x.rules === RESEARCH_RULES) held[r.id] = { ...x, fingerprint: routeFingerprint(r) }; }
    setResearch(held);
  }
  useEffect(() => { void restoreSaved(); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  function restart() { touch(); setAddress(); epoch.current++; setPath(null); setRoutes([]); setId(undefined); setResearch({}); setNotes({}); setRetry({}); setPending({}); setMsg(null); setBusy(false); }

  async function explore(edits?: { routeId: string; key: "geography" | "buyer"; value: string }[]) {
    touch();
    const mine = ++exploreSeq.current, myEpoch = epoch.current;
    setBusy(true); setMsg(null);
    const r = await post<{ id: string; routes: MarketRoute[] }>("/api/discovery/explore", { id, ...form, edits });
    if (mine !== exploreSeq.current || myEpoch !== epoch.current) return; // a newer request, or Back, replaced this one
    setBusy(false);
    if (!r.body.ok) return setMsg(r.body.error ?? "Could not save. Try again.");
    setId(r.body.id); setRoutes(r.body.routes); setAddress(r.body.id);
  }
  async function runResearch(routeId: string) {
    const route = routesRef.current.find((x) => x.id === routeId);
    if (!id || !route) return;
    const myEpoch = epoch.current, mySeq = (researchSeq.current[routeId] = (researchSeq.current[routeId] ?? 0) + 1), fp = routeFingerprint(route);
    // The reply may be used only if nothing replaced the request and the route still has the assumptions it was searched under.
    const stillMine = () => {
      const now = routesRef.current.find((x) => x.id === routeId);
      return epoch.current === myEpoch && researchSeq.current[routeId] === mySeq && Boolean(now) && routeFingerprint(now!) === fp;
    };
    setPending((p) => ({ ...p, [routeId]: true })); note(routeId, null);
    const r = await post<{ result: Research | null; failure?: "limit" | "unavailable"; note?: string }>("/api/discovery/research", { explorationId: id, routeId });
    if (researchSeq.current[routeId] === mySeq && epoch.current === myEpoch) setPending((p) => ({ ...p, [routeId]: false }));
    if (!stillMine()) return;
    // Only the real "switched off" answers say so. Any other refusal (the allowance tracker being down, a used-up allowance) says what it is,
    // and leaves whatever evidence is on screen with a manual retry.
    if (r.status === 404 || r.body.code === "live_research_off" || (r.status === 503 && r.body.error === "Not available.")) return note(routeId, "Live research is not switched on here. The examples below show what a finished card looks like.");
    if (!r.body.ok) { setRetry((m) => ({ ...m, [routeId]: true })); return note(routeId, r.body.error ?? "Research did not finish. Try again."); }
    // No new search ran (daily cap reached, or the search failed): whatever evidence is already on screen stays, and the reason is said.
    if (r.body.failure) {
      setRetry((m) => ({ ...m, [routeId]: true })); // the card on screen may be an older one: a manual retry stays, for when search recovers
      const saved: Research | null = r.body.result;
      if (saved && saved.rules === RESEARCH_RULES) { const keep: Research = saved; setResearch((s) => (s[routeId] ? s : { ...s, [routeId]: { ...keep, fingerprint: fp } })); }
      return note(routeId, r.body.note ?? (r.body.failure === "limit" ? "Daily search limit reached" : "Search unavailable"));
    }
    const fresh = r.body.result;
    if (!fresh) return note(routeId, "Research did not finish. Try again.");
    // A result from older evidence rules (when a snippet of an unopened page counted as a source) is never shown.
    if (fresh.rules !== RESEARCH_RULES) return note(routeId, "That result came from an older version and was not shown. Search again.");
    setRetry((m) => ({ ...m, [routeId]: false }));
    setResearch((s) => ({ ...s, [routeId]: { ...fresh, fingerprint: fp } }));
    if (fresh.note) note(routeId, fresh.note);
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
    <main style={{ maxWidth: 720, margin: "0 auto", padding: "24px clamp(12px, 4vw, 24px) 64px", overflowWrap: "anywhere", lineHeight: 1.6, color: "var(--bm-text)" }}>
      <h1 style={{ fontSize: 24, margin: 0 }}>Find a problem worth checking</h1>
      <p style={{ fontSize: 14, lineHeight: 1.6, color: "var(--bm-text2)" }}>This is exploring, not a project. Nothing here creates a company, a project or a Today task unless you approve it.</p>

      {!path && (
        <div style={{ display: "grid", gap: 10, marginTop: 16 }}>
          <button style={btn} onClick={() => { touch(); setPath("idea"); }}>I have an idea</button>
          <button style={btn} onClick={() => { touch(); setPath("problem"); }}>Help me find a problem</button>
        </div>
      )}

      {path && (
        <form style={{ display: "grid", gap: 10, marginTop: 16 }} onSubmit={(e) => { e.preventDefault(); void explore(); }}>
          {path === "idea" && (<label style={{ fontSize: 14 }}>Your idea in a sentence<textarea style={{ ...field, minHeight: 70 }} value={form.idea} onChange={set("idea")} maxLength={400} /></label>)}
          <label style={{ fontSize: 14 }}>{path === "idea" ? "Who is it for? (optional)" : "Which people or businesses do you want to understand?"}<input style={field} value={form.buyer} onChange={set("buyer")} maxLength={400} /></label>
          <label style={{ fontSize: 14 }}>Where are those buyers? (optional, a city, country or "overseas")<input style={field} value={form.geography} onChange={set("geography")} maxLength={400} /></label>
          <label style={{ fontSize: 14 }}>What do they do that you want to improve? (optional)<input style={field} value={form.workflow} onChange={set("workflow")} maxLength={400} /></label>
          <p style={{ margin: 0, fontSize: 12, color: "var(--bm-text2)" }}>We use only what you type. We do not use your location, IP address or time zone.</p>
          <div style={{ display: "flex", gap: 10 }}><button type="submit" style={btn} disabled={busy}>{busy ? "Working…" : "Find evidence"}</button><button type="button" style={btn} onClick={restart}>Back</button></div>
        </form>
      )}

      {restore === "loading" && <p role="status" style={{ marginTop: 12, fontSize: 14, color: "var(--bm-text2)" }}>Reopening your saved search…</p>}
      {restore === "failed" && (
        <div role="alert" style={{ marginTop: 12, fontSize: 14, color: "var(--bm-text2)" }}>
          <p style={{ margin: "0 0 8px" }}>We could not reopen your saved search. It is still saved.</p>
          <button style={btn} onClick={() => void restoreSaved()}>Try again</button>
        </div>
      )}
      {restore === "gone" && <p role="status" style={{ marginTop: 12, fontSize: 14, color: "var(--bm-text2)" }}>That saved search was not found. You can start a new one.</p>}

      {msg && <p role="status" style={{ marginTop: 12, fontSize: 14, color: "var(--bm-text2)" }}>{msg}</p>}

      {routes.map((r) => (
        <section key={r.id} style={{ marginTop: 24 }}>
          <h2 style={{ fontSize: 17, margin: "0 0 4px" }}>{r.label}</h2>
          <details style={{ margin: "8px 0", fontSize: 14 }}>
            <summary style={{ cursor: "pointer", fontWeight: 600 }}>Market assumptions</summary>
            <p style={{ margin: "8px 0", color: "var(--bm-text2)" }}>Local and international evidence are kept apart.</p>
            <dl style={{ display: "grid", gap: 10, margin: 0 }}>{r.assumptions.map((a) => (
              <div key={a.key}><dt style={{ fontWeight: 600 }}>{ASSUMPTION_LABELS[a.key]}</dt>
                <dd style={{ margin: 0, color: "var(--bm-text2)" }}>{a.value} <span>({a.source === "founder" ? "you set this" : "inferred"})</span></dd></div>
            ))}</dl>
          </details>
          {r.question ? (
            <QuestionForm text={r.question.text} k={r.question.key} onAnswer={(v) => explore([{ routeId: r.id, key: r.question!.key, value: v }])} signalled={Boolean(signalled[`${r.question.key}:${r.id}`])} onSignal={() => signal(`${r.question!.key}:${r.id}`.toLowerCase().replace(/[^a-z0-9:_-]/g, "-").slice(0, 80))} />
          ) : (
            <div style={{ marginTop: 12 }}>
              {(() => {
                const held = research[r.id]?.fingerprint === routeFingerprint(r) ? research[r.id] : undefined; // a result for other assumptions is never shown
                const working = Boolean(pending[r.id]);
                return (<>
                  {(!held || held.partial || retry[r.id]) && <button style={btn} onClick={() => runResearch(r.id)} disabled={working}>{working ? "Searching…" : held ? "Search again" : "Search for evidence"}</button>}
                  {notes[r.id] && <p role="status" style={{ marginTop: 8, fontSize: 14, color: "var(--bm-text2)" }}>{notes[r.id]}</p>}
                  {held && (
                    <EvidenceCardView title={r.segment || r.label} route={r} claims={held.claims} mixedMarkets={routes.length > 1}
                      summary={(displayedFindings) => <SourceSummary sourcesRead={held.sourcesRead} findings={displayedFindings} leads={held.leads?.length ?? 0} />}
                      actions={(rec) => <CheckDecision key={`${id}:${r.id}:${held.fingerprint}`} proposed={rec.proposedCheck} explorationId={id} onHold={() => decide("hold")} onDismiss={() => decide("dismissed")} />}>
                      <SourcesNote sourcesRead={held.sourcesRead} leads={held.leads ?? []} hypotheses={held.hypotheses ?? []} />
                    </EvidenceCardView>
                  )}
                </>);
              })()}
            </div>
          )}
        </section>
      ))}

      <details style={{ marginTop: 36 }}>
        <summary style={{ cursor: "pointer", fontSize: 18, fontWeight: 600 }}>Worked examples (not live findings)</summary>
      <p style={{ fontSize: 13, color: "var(--bm-text2)", margin: "0 0 12px" }}>These show what a finished card looks like. They are not live findings and do not show demand.</p>
      <div style={{ display: "grid", gap: 16 }}>
        {EXAMPLES.map((ex) => <EvidenceCardView key={ex.id} title={ex.title} label={ex.label} route={ex.route} claims={ex.claims} caveats={[...ex.caveats, `Source wording checked on ${ex.checkedOn}.`]} />)}
      </div>
      </details>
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
      <p style={{ margin: "6px 0 0", fontSize: 12, color: "var(--bm-text2)" }}>The second button only counts that you'd find an answer useful. It does not start research or show that anyone will pay.</p>
    </div>
  );
}

type Existing = { taskId: string; revision: string; existingProjectId: string | null; day: string; targetProjectId: string; replacement: string };
type Confirm = { existingTask: string; existingProjectName: string | null; targetProjectName: string | null; existing: Existing };
const newId = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : "00000000-0000-4000-8000-" + Math.random().toString(16).slice(2, 14).padEnd(12, "0"));

/** Hold, dismiss, or (only when a check is proposed) prepare it, pick the project, and approve. Nothing reaches Today before the last click. */
function CheckDecision({ proposed, explorationId, onHold, onDismiss }: { proposed: string | null; explorationId?: string; onHold: () => void; onDismiss: () => void }) {
  const projects = (useProjectsQuery().data ?? []).map((p) => ({ id: p.id, name: p.title }));
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(proposed ?? "");
  const [projectId, setProjectId] = useState("");
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [working, setWorking] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  // One id per approval attempt. A retry reuses it (so it cannot be applied twice); changing the check or the project starts a new one.
  const [approvalId, setApprovalId] = useState(newId);
  const [retry, setRetry] = useState(false);
  const sentConfirm = useRef<Existing | undefined>(undefined); // a retry sends exactly what the first attempt sent,
  const sentDay = useRef<string | undefined>(undefined); // including the local day it was first sent for (a retry after midnight must not change it)
  const target = projects.find((p) => p.id === projectId);
  const fresh = () => { setApprovalId(newId()); setRetry(false); setConfirm(null); sentConfirm.current = undefined; sentDay.current = undefined; };

  async function approve(confirmReplace?: Existing) {
    if (!explorationId || !projectId) return;
    setWorking(true); setResult(null);
    const sent = confirmReplace ?? (retry ? sentConfirm.current : undefined);
    sentConfirm.current = sent;
    sentDay.current ??= localDayKey();
    const r = await post<object>("/api/discovery/decide", { explorationId, decision: "explore", approvedCheck: text.trim(), projectId, approvalId, dayKey: sentDay.current, confirmReplace: sent });
    setWorking(false);
    const b = r.body;
    if (r.status === 409 && b.needsConfirm && b.existingTask && b.existing) return setConfirm({ existingTask: b.existingTask, existingProjectName: b.existingProjectName ?? null, targetProjectName: b.targetProjectName ?? target?.name ?? null, existing: b.existing as Existing });
    if (r.status === 0) { setRetry(true); return setResult("We couldn't confirm the save. Try again to check."); }
    if (!b.ok) { setConfirm(null); setRetry(r.status >= 500); return setResult(b.error ?? "We couldn't confirm the save. Try again to check."); }
    setConfirm(null); setOpen(false); setRetry(false);
    const name = target?.name ?? "that project";
    setResult(b.alreadyApplied
      ? `Saved. Your check was already added for ${name}. Nothing was added twice.`
      : b.replacedTask ? `Done. "${b.replacedTask}" was replaced on Today by your check for ${name}.` : `Done. Your check is on Today for ${name}.`);
  }

  return (
    <div style={{ marginTop: 10 }}>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {proposed && !open && <button style={btn} onClick={() => { setOpen(true); setResult(null); }}>Prepare this check</button>}
        <button style={btn} onClick={onHold}>Hold for now</button>
        <button style={btn} onClick={onDismiss}>Dismiss</button>
      </div>
      {open && !confirm && (
        <div style={{ marginTop: 10, display: "grid", gap: 8 }}>
          <label style={{ fontSize: 13 }}>The check, in your words<textarea style={{ ...field, minHeight: 60 }} value={text} onChange={(e) => { setText(e.target.value); fresh(); }} maxLength={300} /></label>
          <label style={{ fontSize: 13 }}>Which project is it for?
            <select style={field} value={projectId} onChange={(e) => { setProjectId(e.target.value); fresh(); }}>
              <option value="">Choose a project</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button style={btn} disabled={working || !projectId || text.trim().length < 8} onClick={() => approve()}>{working ? "Saving…" : retry ? "Try again" : "Put this on Today"}</button>
            <button style={btn} onClick={() => { setOpen(false); setResult("Not added. Nothing changed on Today."); }}>Not now</button>
          </div>
        </div>
      )}
      {confirm && (
        <div role="alertdialog" aria-label="Replace the task on Today?" style={{ marginTop: 10, padding: 12, borderRadius: 8, background: "var(--bm-bg3)" }}>
          <p style={{ margin: 0, fontSize: 14 }}>Today already has this task{confirm.existingProjectName ? ` (project: ${confirm.existingProjectName})` : ""}: <strong>{confirm.existingTask}</strong></p>
          <p style={{ margin: "6px 0 0", fontSize: 14 }}>Replace it with <strong>{text.trim()}</strong> for {confirm.targetProjectName ?? target?.name ?? "the chosen project"}?</p>
          <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
            <button style={btn} disabled={working} onClick={() => approve(confirm.existing)}>{working ? "Saving…" : "Replace it"}</button>
            <button style={btn} onClick={() => { setConfirm(null); setOpen(false); setResult("Kept what was on Today. Nothing changed."); }}>Keep what is there</button>
          </div>
        </div>
      )}
      {result && <p role="status" style={{ margin: "8px 0 0", fontSize: 13, color: "var(--bm-text2)" }}>{result}</p>}
    </div>
  );
}
