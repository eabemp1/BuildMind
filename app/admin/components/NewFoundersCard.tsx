import React from "react";
import { C, Panel } from "./ui";

type Founder = {
  status?: { level: "ok" | "watch" | "risk"; text: string }; activeDays?: number; lastSeenDays?: number | null;
  label: string; project: string; stage: string | null; saidWhoFor: boolean; daysSince: number; finished: number; recordedCompleted: number;
  tasks: Array<{ task: string; outcome: string | null; curated: boolean }>;
};

const count = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
const validFounder = (f: Founder) => !!f && typeof f.label === "string" && typeof f.project === "string" && (f.stage === null || typeof f.stage === "string") && typeof f.saidWhoFor === "boolean" && count(f.daysSince) && count(f.recordedCompleted) && count(f.finished) && count(f.activeDays) && (f.lastSeenDays === null || count(f.lastSeenDays)) && !!f.status && ["ok","watch","risk"].includes(f.status.level) && typeof f.status.text === "string" && Array.isArray(f.tasks) && f.tasks.length <= 3 && f.tasks.every(t => !!t && typeof t.task === "string" && (t.outcome === null || typeof t.outcome === "string") && typeof t.curated === "boolean");

/** The first tasks every recent signup was given, so a bad first task is seen before the founder leaves. */
export function NewFoundersCard() {
  const [report, setReport] = React.useState<{ founders: Founder[]; days: number } | null>(null);
  const rows = report?.founders;
  const [failed, setFailed] = React.useState(false);

  React.useEffect(() => {
    let live = true;
    fetch("/api/admin/new-founders")
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((j) => {
        if (!Array.isArray(j?.founders) || !Number.isInteger(j.days) || j.days < 1 || j.days > 30 || !j.founders.every(validFounder)) throw Error("Invalid report");
        if (live) setReport(j);
      })
      .catch(() => live && setFailed(true));
    return () => { live = false; };
  }, []);

  return (
    <Panel title="Recent first-project cohort: recorded tasks" right={rows ? <span style={{ fontSize: 11, color: C.t3 }}>{rows.length} in the last {report!.days} days</span> : undefined}>
      {failed && <div style={{ fontSize: 12, color: C.t3 }}>Could not load new founders. Data unavailable.</div>}
      {!failed && !rows && <div style={{ fontSize: 12, color: C.t3 }}>Loading…</div>}
      {rows && rows.length === 0 && <div style={{ fontSize: 12, color: C.t3 }}>No qualifying first-project accounts recorded in the last {report!.days} days.</div>}
      {rows && rows.length > 0 && <div style={{ fontSize: 11, color: C.t3, lineHeight: 1.5, marginBottom: 8 }}>Earliest currently recorded project per account. Only project-scoped Today logs are counted; these are self-reported outcomes, not verified customer actions. The list samples the first record for each of the first three distinct task titles, while the completed count includes the entire recorded project history in this window.</div>}
      {rows?.map((f) => (
        <div key={f.label} style={{ borderTop: `1px solid ${C.b}`, padding: "8px 0" }}>
          <div style={{ fontSize: 12, color: C.t, fontWeight: 600, overflowWrap: "anywhere" }}>
            {f.label} · {f.project || "Unnamed"} · {f.stage ?? "no stage"} · day {f.daysSince}
          </div>
          {f.status && <div style={{ fontSize: 11, fontWeight: 600, color: f.status.level === "risk" ? C.red : f.status.level === "watch" ? C.amber : C.t3 }}>{f.status.text} · Today log on {f.activeDays ?? 0} day{f.activeDays === 1 ? "" : "s"}</div>}
          <div style={{ fontSize: 11, color: f.saidWhoFor ? C.t3 : C.amber, marginBottom: 4 }}>
            {f.saidWhoFor ? "Target audience recorded" : "No target audience recorded"} · {f.recordedCompleted} distinct task title{f.recordedCompleted === 1 ? "" : "s"} with a completed outcome recorded
          </div>
          {f.tasks.length === 0 && <div style={{ fontSize: 11, color: C.t3 }}>No project-scoped Today task recorded.</div>}
          {f.tasks.map((t, i) => (
            <div key={i} style={{ fontSize: 11, color: C.t2, overflowWrap: "anywhere", padding: "2px 0" }}>
              {i + 1}. {t.task} <span style={{ color: C.t4 }}>· {t.outcome ?? "pending"}{t.curated ? " · nearby curation signal" : ""}</span>
            </div>
          ))}
        </div>
      ))}
    </Panel>
  );
}
