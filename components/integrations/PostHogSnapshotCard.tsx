"use client";

import React, { useEffect, useState } from "react";
import type { FormEvent, CSSProperties } from "react";
import type { PostHogSnapshot } from "@/lib/integrations/posthogSnapshot";

const ENDPOINT = "/api/integrations/posthog/snapshot";
const muted: CSSProperties = { fontSize: "var(--text-xs)", color: "var(--bm-text2)", lineHeight: 1.55, margin: 0 };
const control: CSSProperties = {
  font: "inherit", fontSize: "var(--text-xs)", minHeight: 44, boxSizing: "border-box",
  maxWidth: "100%", border: "1px solid var(--bm-border2)", borderRadius: 8,
  color: "var(--bm-text)", background: "var(--bm-bg3)", padding: "6px 10px",
};

export default function PostHogSnapshotCard() {
  const [projects, setProjects] = useState<Array<{ id: string; name: string }> | null>(null);
  const [selected, setSelected] = useState("");
  const [importsEnabled, setImportsEnabled] = useState(true);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [region, setRegion] = useState("us");
  const [sourceId, setSourceId] = useState("");
  const [snapshot, setSnapshot] = useState<PostHogSnapshot | null>(null);
  const [status, setStatus] = useState("");

  useEffect(() => {
    const ctrl = new AbortController();
    fetch(ENDPOINT, { cache: "no-store", signal: ctrl.signal })
      .then(async r => {
        if (!r.ok) return;
        const data = await r.json();
        setImportsEnabled(data.importsEnabled !== false);
        setProjects(data.projects ?? []);
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, []);

  useEffect(() => {
    setSnapshot(null); setStatus(""); setSourceId("");
    if (!selected) { setLoading(false); return; }
    const ctrl = new AbortController();
    setLoading(true);
    void (async () => {
      try {
        const r = await fetch(`${ENDPOINT}?projectId=${encodeURIComponent(selected)}`, { cache: "no-store", signal: ctrl.signal });
        if (!r.ok) throw new Error("Unavailable");
        const data = await r.json();
        if (ctrl.signal.aborted) return;
        setSnapshot(data.snapshot ?? null);
        setSourceId(data.snapshot?.posthogProjectId ?? "");
        setRegion(data.snapshot?.region ?? "us");
      } catch {
        if (!ctrl.signal.aborted) setStatus("The saved snapshot could not be read.");
      } finally {
        if (!ctrl.signal.aborted) setLoading(false);
      }
    })();
    return () => ctrl.abort();
  }, [selected]);

  if (!projects?.length) return null;

  async function importSnapshot(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!importsEnabled || !selected || busy || loading) return;
    const field = event.currentTarget.elements.namedItem("posthog-token") as HTMLInputElement | null;
    const token = field?.value.trim();
    if (!token) return;
    if (field) field.value = "";
    setBusy(true); setStatus("");
    try {
      const r = await fetch(ENDPOINT, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ buildmindProjectId: selected, region, project: sourceId.trim(), token }),
      });
      const data = await r.json();
      if (!r.ok) { setStatus(data.error ?? "Could not import. The saved snapshot was not changed."); return; }
      setSnapshot(data.snapshot);
      setStatus("Imported the snapshot. Your key was not saved.");
    } catch { setStatus("Could not import. Check your connection and try again."); }
    finally { setBusy(false); }
  }

  async function removeSnapshot() {
    if (!selected || busy || loading) return;
    setBusy(true); setStatus("");
    try {
      const r = await fetch(`${ENDPOINT}?projectId=${encodeURIComponent(selected)}`, { method: "DELETE" });
      if (!r.ok) { setStatus("Could not remove the saved snapshot."); return; }
      setSnapshot(null); setStatus("Snapshot removed.");
    } catch { setStatus("Could not remove the saved snapshot."); }
    finally { setBusy(false); }
  }

  return (
    <section aria-label="PostHog" style={{ border: "1px solid var(--bm-border)", borderRadius: 12, padding: "12px 14px", display: "grid", gap: 8 }}>
      <div style={{ fontSize: "var(--text-sm)", fontWeight: 600, color: "var(--bm-text)" }}>PostHog</div>
      <p style={muted}>{importsEnabled ? "Import seven complete days of tracked pageviews from the selected PostHog project. Counts may include preview and other hosts. Fresh Today advice may use those counts when relevant. No profiles, recordings or payment data." : "New imports are turned off. You can still remove a snapshot you saved."}</p>
      <button type="button" aria-expanded={open} onClick={() => setOpen(o => !o)} disabled={busy} style={{ ...control, justifySelf: "start" }}>{open ? "Hide PostHog" : importsEnabled ? "Set up PostHog snapshot" : "Manage saved PostHog snapshot"}</button>
      {open && <>
        <label style={muted}>
          BuildMind project<br />
          <select value={selected} onChange={e => setSelected(e.target.value)} disabled={busy} style={control}>
            <option value="">Choose a project</option>
            {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        {selected && <>
          {loading && <p style={muted}>Checking for a saved snapshot…</p>}
          {snapshot && !loading && <div style={{ display: "grid", gap: 4, color: "var(--bm-text)" }}>
            <strong>{snapshot.pageviews.toLocaleString()} tracked pageviews · {snapshot.distinctPageviewIds.toLocaleString()} distinct tracking IDs</strong>
            <p style={muted}>PostHog project {snapshot.posthogProjectId}, {snapshot.region.toUpperCase()} Cloud. Window: {snapshot.start} through {snapshot.end} (end exclusive, UTC). Imported {snapshot.importedAt.slice(0, 10)}.</p>
            <p style={muted}>Distinct tracking IDs are not verified people. {snapshot.pageviews === 0 ? "Check that pageview tracking is installed before drawing conclusions." : "Use this to check traffic; it does not measure activation or sales."}</p>
            <button type="button" onClick={removeSnapshot} disabled={busy} style={{ ...control, justifySelf: "start" }}>Remove saved snapshot</button>
          </div>}
          {importsEnabled && !loading && <form onSubmit={importSnapshot} style={{ display: "grid", gap: 8 }}>
            <p style={muted}>Create a dedicated personal API key in PostHog with only Query: Read for the chosen project. The key is used once, not stored.</p>
            <label style={muted}>PostHog Cloud region<br /><select value={region} onChange={e => setRegion(e.target.value)} disabled={busy} style={control}><option value="us">US Cloud</option><option value="eu">EU Cloud</option></select></label>
            <label style={muted}>PostHog project ID<br /><input value={sourceId} onChange={e => setSourceId(e.target.value)} disabled={busy} required inputMode="numeric" pattern="[1-9][0-9]{0,11}" style={control} /></label>
            <label style={muted}>PostHog read key<br /><input name="posthog-token" type="password" autoComplete="off" spellCheck={false} maxLength={160} disabled={busy} required style={control} /></label>
            <button type="submit" disabled={busy} style={{ ...control, justifySelf: "start" }}>{busy ? "Working…" : snapshot ? "Refresh PostHog snapshot" : "Import PostHog snapshot"}</button>
          </form>}
        </>}
        {status && <p role="status" style={muted}>{status}</p>}
      </>}
    </section>
  );
}
