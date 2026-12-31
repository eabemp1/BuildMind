"use client";

import { useEffect, useState } from "react";
import { suggestedRecordedStep, type RecordedProgress as ProgressData } from "@/lib/recordedProgress";

const linkStyle = { color: "var(--bm-text)", textDecoration: "underline", textUnderlineOffset: 3 };
const rowStyle = { borderTop: "1px solid var(--bm-border)", padding: "11px 0", overflowWrap: "anywhere" } as const;
const metaStyle = { color: "var(--bm-text2)", fontSize: "var(--text-sm)" };
const headingStyle = { fontSize: "var(--text-base)", margin: "16px 0 5px" };

type LoadState = { status: "loading" } | { status: "error" } | { status: "ready"; data: ProgressData };

function ReflectionLink({ projectId, id, day }: { projectId: string; id: string; day: string }) {
  const query = new URLSearchParams({ project: projectId, dayKey: day, reflectionId: id });
  return <a style={linkStyle} href={`/reflect?${query}`}>Open saved reflection</a>;
}

function ProjectProgress({ projectId }: { projectId: string }) {
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setState({ status: "loading" });
    void (async () => {
      try {
        const res = await fetch(`/api/progress/recorded?projectId=${encodeURIComponent(projectId)}`, {
          signal: controller.signal, cache: "no-store",
        });
        if (!res.ok) throw new Error("Recorded work unavailable");
        const data: ProgressData = await res.json();
        if (!Array.isArray(data.checkins) || !Array.isArray(data.reflections)) throw new Error("Invalid response");
        if (!controller.signal.aborted) setState({ status: "ready", data });
      } catch {
        if (!controller.signal.aborted) setState({ status: "error" });
      }
    })();
    return () => controller.abort();
  }, [projectId, attempt]);

  if (state.status === "loading") return <p role="status" style={metaStyle}>Loading recorded work…</p>;
  if (state.status === "error") return (
    <div role="status" style={metaStyle}>
      <p>Could not load recorded work. Your saved work may still be available.</p>
      <button type="button" className="bm-readable-control" onClick={() => setAttempt(v => v + 1)}
        style={{ padding: "8px 14px", background: "var(--bm-bg2)", color: "var(--bm-text)", border: "1px solid var(--bm-border2)", borderRadius: 8 }}>
        Retry
      </button>
    </div>
  );
  const { checkins, reflections } = state.data;
  if (!checkins.length && !reflections.length) return (
    <p style={metaStyle}>No saved check-ins or dated reflections for this project yet. <a href="/today" style={linkStyle}>Start with a Today task.</a></p>
  );
  // These are separate records; a reflection and check-in can describe the same action.
  // Never sum them, infer a pairing, or present them as verified results.
  const suggestedStep = suggestedRecordedStep(state.data);
  return (
    <>
      {checkins.length > 0 && <div>
        <h3 style={headingStyle}>Recent check-ins</h3>
        {checkins.map((item, index) => (
          <div key={`${item.day}-${index}`} style={rowStyle}>
            <div style={metaStyle}><time dateTime={item.day}>{item.day}</time> · {item.label}</div>
            <div style={{ marginTop: 3, fontWeight: 600 }}>{item.title}</div>
          </div>
        ))}
      </div>}
      {reflections.length > 0 && <div>
        <h3 style={headingStyle}>Recent reflections</h3>
        {reflections.map(item => (
          <div key={item.id} style={rowStyle}>
            <div style={metaStyle}><time dateTime={item.day}>{item.day}</time> · {item.label}</div>
            {item.title && <div style={{ marginTop: 3, fontWeight: 600 }}>{item.title}</div>}
            {item.note && <p style={{ ...metaStyle, margin: "4px 0" }}><strong>{item.note.label}:</strong> {item.note.text}</p>}
            <div style={{ marginTop: 5, fontSize: "var(--text-sm)" }}><ReflectionLink projectId={projectId} id={item.id} day={item.day} /></div>
          </div>
        ))}
      </div>}
      {suggestedStep && <div style={{ borderTop: "1px solid var(--bm-border)", paddingTop: 12, marginTop: 4 }}>
        <strong>Suggested next step</strong>
        <p style={{ ...metaStyle, margin: "5px 0" }}>{suggestedStep}</p>
        <a style={linkStyle} href="/today">Open Today</a>
      </div>}
    </>
  );
}

export function RecordedProgress({ projectId }: { projectId: string | null }) {
  // The active project can be initialized from browser storage; its server
  // value is null. Hydrate the same neutral placeholder on both sides before
  // showing or fetching the scoped project. Do not hide mismatches with
  // suppressHydrationWarning or change the shared active-project hook.
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);
  return (
    <section aria-label="Recent recorded work" style={{
      color: "var(--bm-text)", background: "var(--bm-bg2)", border: "1px solid var(--bm-border)",
      borderRadius: 14, padding: 18, marginBottom: 16, minWidth: 0,
    }}>
      <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>Recent recorded work</h2>
      <p style={{ ...metaStyle, margin: "6px 0 10px" }}>Your saved check-ins and reflections, not independently verified business results.</p>
      {!hydrated ? <p role="status" style={metaStyle}>Loading recorded work…</p> :
        projectId ? <ProjectProgress key={projectId} projectId={projectId} /> :
        <p style={metaStyle}><a href="/projects" style={linkStyle}>Choose a project</a> to see its recorded work.</p>}
    </section>
  );
}
