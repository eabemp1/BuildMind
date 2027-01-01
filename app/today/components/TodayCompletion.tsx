"use client";

import { useEffect, useId, useState } from "react";
import { PROGRESS_UUID, RECORDED_PROGRESS_LIMIT, suggestedRecordedStep, type RecordedProgress } from "@/lib/recordedProgress";
import { sanitizeOutput } from "@/lib/sanitizeOutput";

type Scope = { ownerId: string; projectId: string; dayKey: string };
type View = { state: "loading" } | { state: "unavailable" } | { state: "ready"; data: RecordedProgress };

function parseProgress(value: unknown, scope: Scope): RecordedProgress | null {
  if (!value || typeof value !== "object") return null;
  const result = value as Partial<RecordedProgress> & { scope?: Scope };
  if (result.scope?.ownerId !== scope.ownerId || result.scope?.projectId !== scope.projectId ||
      result.scope?.dayKey !== scope.dayKey || !Array.isArray(result.checkins) || !Array.isArray(result.reflections)) return null;
  const text = (v: unknown) => typeof v === "string";
  const base = (r: unknown) => {
    if (!r || typeof r !== "object") return false;
    const row = r as Record<string, unknown>;
    return row.day === scope.dayKey && text(row.title) && text(row.label) &&
      (row.suggestedStep === null || text(row.suggestedStep)) &&
      (row.recordedAt === null || (typeof row.recordedAt === "string" && Number.isFinite(Date.parse(row.recordedAt))));
  };
  if (result.checkins.length > RECORDED_PROGRESS_LIMIT || result.reflections.length > RECORDED_PROGRESS_LIMIT ||
      !result.checkins.every(base) || !result.reflections.every(r => base(r) && PROGRESS_UUID.test(r.id) &&
      (r.note === null || (r.note && text(r.note.label) && text(r.note.text))))) return null;
  return { checkins: result.checkins, reflections: result.reflections };
}

const paragraph = { margin: "0 0 10px", lineHeight: 1.55, fontSize: 14, color: "var(--bm-text2)", overflowWrap: "anywhere" } as const;
const card = { textAlign: "left", padding: "16px", marginBottom: 16, background: "var(--bm-bg2)", border: "1px solid var(--bm-border2)", borderRadius: 14, minWidth: 0 } as const;

/**
 * A daily completion flag prevents a new recommendation but does not prove which
 * project, task, or outcome was recorded. Display only the scoped server reports.
 * Never award, infer, regenerate, or send notifications on opening this screen.
 */
export function TodayCompletion({ ownerId, projectId, dayKey }: Scope) {
  const scope = JSON.stringify([ownerId, projectId, dayKey]);
  const titleId = useId();
  const [saved, setSaved] = useState<{ scope: string; view: View }>({ scope, view: { state: "loading" } });
  const [retry, setRetry] = useState(0);
  const view = saved.scope === scope ? saved.view : { state: "loading" } as const;
  useEffect(() => {
    const ctl = new AbortController();
    let live = true;
    setSaved({ scope, view: { state: "loading" } });
    const params = new URLSearchParams({ projectId, dayKey, expectedOwner: ownerId });
    fetch(`/api/progress/recorded?${params}`, { signal: ctl.signal, cache: "no-store" })
      .then(async r => r.ok ? parseProgress(await r.json(), { ownerId, projectId, dayKey }) : null)
      .then(data => { if (live) setSaved({ scope, view: data ? { state: "ready", data } : { state: "unavailable" } }); })
      .catch(() => { if (live) setSaved({ scope, view: { state: "unavailable" } }); });
    return () => { live = false; ctl.abort(); };
  }, [scope, projectId, ownerId, dayKey, retry]);

  if (view.state === "loading") return <section role="status" aria-busy="true" style={card}>
    <h2 style={{ fontSize: 20, margin: "0 0 8px", color: "var(--bm-text)" }}>Checking today&apos;s recorded work</h2>
    <p style={paragraph}>Looking for a saved check-in and reflection in this project.</p>
  </section>;
  if (view.state === "unavailable") return <section style={card} aria-labelledby={titleId}>
    <h2 id={titleId} style={{ fontSize: 20, margin: "0 0 8px", color: "var(--bm-text)" }}>Today&apos;s recorded work is unavailable</h2>
    <p role="status" style={paragraph}>We couldn&apos;t confirm the saved details. This doesn&apos;t mean the check-in was lost. No new task was created.</p>
    <button className="bm-readable-control" type="button" style={{ minHeight: 44 }} onClick={() => setRetry(n => n + 1)}>Check again</button>
  </section>;

  // The API sorts by exact recorded time and stable identity. The latest
  // titled check-in and latest reflection are distinct founder reports, not
  // inferred matches, and neither proves customer or business outcomes.
  const checkin = view.data.checkins[0] ?? null;
  const reflection = view.data.reflections[0] ?? null;
  if (!checkin && !reflection) return <section style={card} aria-labelledby={titleId}>
    <h2 id={titleId} style={{ fontSize: 20, margin: "0 0 8px", color: "var(--bm-text)" }}>No confirmed check-in details for this project</h2>
    <p style={paragraph}>Today is already marked checked in, but we couldn&apos;t find a recorded task or reflection for the selected project and day. It may belong to another project or be an older record without these details.</p>
    <p style={{ ...paragraph, marginBottom: 0 }}>Switch to the project you worked on, or view your progress. Nothing has been counted again.</p>
  </section>;

  const next = suggestedRecordedStep({
    checkins: checkin ? [checkin] : [], reflections: reflection ? [reflection] : [],
  });
  const href = `/reflect?project=${encodeURIComponent(projectId)}${reflection ? "&reflectionId=" + encodeURIComponent(reflection.id) : ""}`;
  return <section style={card} aria-labelledby={titleId} data-testid="today-completion-receipt">
    <p style={{ ...paragraph, fontSize: 12, fontWeight: 650, marginBottom: 4 }}>TODAY&apos;S RECORDED WORK</p>
    <h2 id={titleId} style={{ fontSize: 22, lineHeight: 1.25, margin: "0 0 12px", color: "var(--bm-text)" }}>{checkin?.label ?? "Reflection recorded"}</h2>
    {checkin && <>
      <p style={{ ...paragraph, fontWeight: 600, color: "var(--bm-text)" }}>{sanitizeOutput(checkin.title)}</p>
      <p style={paragraph}>Your check-in report is saved. It is not independent proof of a customer or business outcome.</p>
    </>}
    {reflection && <div style={{ borderTop: "1px solid var(--bm-border)", paddingTop: 12, marginTop: 12 }}>
      <p style={{ ...paragraph, marginBottom: 4, fontWeight: 600, color: "var(--bm-text)" }}>Saved reflection · {reflection.label}</p>
      {reflection.title && <p style={paragraph}>{sanitizeOutput(reflection.title)}</p>}
      {reflection.note && <p style={paragraph}><strong>{reflection.note.label}: </strong>{sanitizeOutput(reflection.note.text)}</p>}
      <p style={{ ...paragraph, fontSize: 12, marginBottom: 4 }}>Your recorded observation, shown separately from the check-in.</p>
    </div>}
    <div style={{ borderTop: "1px solid var(--bm-border)", paddingTop: 12, marginTop: 12 }}>
      <p style={{ ...paragraph, fontWeight: 650, marginBottom: 4, color: "var(--bm-text)" }}>Next useful step</p>
      <p style={paragraph}>{next ?? "Review your saved report and decide what is still uncertain."}</p>
      {!reflection && <p style={paragraph}>One honest line about what happened, what you learned, or what stopped you is enough.</p>}
      <a href={href} style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", minHeight: 44, maxWidth: "100%", textDecoration: "none", padding: "8px 14px", borderRadius: 9, background: "var(--bm-accent)", color: "#151109", fontSize: 14, fontWeight: 700 }}>{reflection ? "Open saved reflection" : "Reflect on today"} →</a>
    </div>
  </section>;
}
