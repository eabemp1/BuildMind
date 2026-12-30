"use client";
import { useEffect, useState } from "react";
import { contactFunnelLine, type ContactFunnelReport } from "@/lib/experiments";

type Row = { id: string; goal: string; report: ContactFunnelReport };
export default function WeeklyContactFunnel({ projectId }: { projectId: string }) {
  const [state, setState] = useState<Row[] | "loading" | "unavailable">("loading");
  useEffect(() => {
    const abort = new AbortController();
    setState("loading");
    fetch("/api/experiments?summary=weekly&projectId=" + encodeURIComponent(projectId), { cache: "no-store", signal: abort.signal })
      .then(async r => r.ok ? r.json() : null)
      .then(r => {
        if (!abort.signal.aborted) setState(r?.ok && r.projectId === projectId && Array.isArray(r.experiments) ? r.experiments : "unavailable");
      }).catch(() => { if (!abort.signal.aborted) setState("unavailable"); });
    return () => abort.abort();
  }, [projectId]);
  return <section className="mb-4 rounded-xl border border-[var(--bm-border)] bg-[var(--bm-bg2)] p-4 text-[13px]">
    <h3 className="font-semibold">Customer experiment evidence</h3>
    <p className="mt-1 text-[var(--bm-text3)]">Founder-confirmed linked tracker contacts or distinct manual labels recorded in the last 7 days, per experiment. Contacts can appear at several stages. Reported payments and refunds are not transactions or net revenue.</p>
    {state === "loading" ? <p role="status">Loading recorded evidence…</p> :
      state === "unavailable" ? <p role="status">Complete evidence history unavailable. Totals are not known.</p> :
      state.length === 0 ? <p>No experiment records yet.</p> :
      <ul className="mt-2 list-none space-y-2 p-0">{state.map(r => <li key={r.id} className="border-t border-[var(--bm-border)] pt-2">
        <p className="font-medium">{r.goal}</p><p>{contactFunnelLine(r.report.last7Days)}</p>
      </li>)}</ul>}
  </section>;
}
