import React from "react";
import { C, Panel } from "./ui";

type Slo = { key: string; label: string; value: number | null; target: number; direction: "max" | "min"; status: "ok" | "warn" | "breach" | "nodata"; detail: string };
type Resp = {
  days: number; legacyTimeCount: number; overall: Slo["status"]; slos: Slo[]; byRule: Array<[string, number]>; pending: number;
  recent: Array<{ kind: string; rules: string[]; task: string | null; detail: string | null; at: string }>;
  audit?: Array<[string, number]>; auditRecent?: Array<{ rules: string[]; task: string | null }>;
};
type Replay = {
  days: number;
  replay: { total: number; flagged: number; flaggedPct: number | null; excludedUnscoped: number; legacyTimeCount: number; byRule: Record<string, number>; flaggedAndRejected: number; flaggedButCompleted: number; rows: Array<{ at: string; task: string; outcome: string | null; rules: string[] }> };
};

const COLOR = { ok: C.a, warn: C.amber, breach: C.red, nodata: C.t4 } as const;
const WORD = { ok: "On target", warn: "Watch", breach: "Breached", nodata: "Not enough data" } as const;

export function TodayQualityCard() {
  const [d, setD] = React.useState<Resp | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [rp, setRp] = React.useState<Replay | null>(null);
  const [rpBusy, setRpBusy] = React.useState(false);
  const [rpError, setRpError] = React.useState(false);

  React.useEffect(() => {
    let live = true;
    fetch("/api/admin/today-quality")
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((j) => {
        if (!j || !Array.isArray(j.slos) || !Array.isArray(j.byRule) || !Number.isSafeInteger(j.pending) || !Number.isSafeInteger(j.legacyTimeCount) || typeof j.overall !== "string") throw Error("Invalid quality report");
        if(live)setD(j);
      })
      .catch(() => live && setFailed(true));
    return () => { live = false; };
  }, []);

  async function runReplay() {
    setRpBusy(true); setRp(null); setRpError(false);
    try {
      const r = await fetch("/api/admin/today-quality?replay=1&days=21");
      if (!r.ok) throw Error();
      const j=await r.json();
      if(!j?.replay || !Array.isArray(j.replay.rows) || !Number.isSafeInteger(j.replay.total) || !Number.isSafeInteger(j.replay.excludedUnscoped) || (j.replay.total>0 && typeof j.replay.flaggedPct!=="number"))throw Error("Invalid replay report");
      setRp(j);
    } catch {setRpError(true);} finally { setRpBusy(false); }
  }

  const btn: React.CSSProperties = { background: "transparent", border: `1px solid ${C.b}`, borderRadius: 6, color: C.t2, fontSize: 11, padding: "3px 8px", cursor: "pointer", fontFamily: "inherit" };

  return (
    <Panel
      title="Today quality (recorded telemetry)"
      right={d ? <span style={{ fontSize: 11, fontWeight: 600, color: COLOR[d.overall] }}>{WORD[d.overall]}</span> : undefined}
    >
      {rpError && <p role="alert" style={{color:C.red}}>Replay source unavailable.</p>}
      {failed && <div style={{ fontSize: 12, color: C.t3 }}>Today quality data unavailable or incomplete.</div>}
      {!failed && !d && <div style={{ fontSize: 12, color: C.t3 }}>Loading…</div>}
      {d && (
        <>
          <div style={{ display: "grid", gap: 0 }}>
            {d.slos.map((s) => (
              <div key={s.key} style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8, padding: "6px 0", borderTop: `1px solid ${C.b}` }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 12, color: C.t }}>{s.label}</div>
                  <div style={{ fontSize: 11, color: C.t3, overflowWrap: "anywhere" }}>{s.detail}</div>
                </div>
                <div style={{ textAlign: "right", flexShrink: 0 }}>
                  <span style={{ fontSize: 13, fontWeight: 700, color: COLOR[s.status] }}>{s.value === null ? "–" : `${s.value}%`}</span>
                  <div style={{ fontSize: 10, color: C.t4 }}>{s.direction === "max" ? "≤" : "≥"} {s.target}%</div>
                </div>
              </div>
            ))}
          </div>
          <div style={{ fontSize: 11, color: C.t3, marginTop: 8 }}>Last {d.days} days · {d.pending} recorded tasks awaiting an outcome</div>
          <div style={{ fontSize: 11, color: C.t3, lineHeight: 1.5, marginTop: 5 }}>Counts recorded Today sessions, including adopted predictions and internal/test activity. {d.legacyTimeCount > 0 && `${d.legacyTimeCount} legacy records use creation time instead of recorded show time. `}Task traction uses completed, partial, overridden and ignored outcomes only.</div>

          {d.byRule.length > 0 && (
            <div style={{ marginTop: 10 }}>
              <div style={{ fontSize: 11, color: C.t3, marginBottom: 4 }}>Guard rejections by rule</div>
              {d.byRule.map(([rule, n]) => (
                <div key={rule} style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: C.t2 }}>
                  <span>{rule}</span><span>{n}</span>
                </div>
              ))}
            </div>
          )}

          {d.audit && d.audit.length > 0 && (
            <div style={{ marginTop: 10 }}>
              <div style={{ fontSize: 11, color: C.t3, marginBottom: 4 }}>Nightly check: tasks that assume things the founder never said</div>
              {d.audit.map(([rule, n]) => (
                <div key={rule} style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: C.t2 }}><span>{rule}</span><span>{n}</span></div>
              ))}
              {(d.auditRecent ?? []).slice(0, 5).map((a, i) => (
                <div key={i} style={{ marginTop: 6, paddingTop: 6, borderTop: `1px solid ${C.b}` }}>
                  <div style={{ fontSize: 12, color: C.t, overflowWrap: "anywhere" }}>{(a.task ?? "").slice(0, 140)}</div>
                  <div style={{ fontSize: 11, color: C.t3 }}>{a.rules.join(", ")}</div>
                </div>
              ))}
            </div>
          )}

          <div style={{ marginTop: 12, display: "flex", alignItems: "center", gap: 8 }}>
            <button type="button" style={btn} disabled={rpBusy} onClick={() => void runReplay()}>
              {rpBusy ? "Replaying…" : "Replay last 21 days"}
            </button>
            <span style={{ fontSize: 11, color: C.t4 }}>Tests current guards against earlier recorded history of the same project and owner</span>
          </div>

          {rp && (
            <div style={{ marginTop: 10, fontSize: 12, color: C.t2 }}>
              <div>
                {rp.replay.total===0 ? "No eligible project-scoped recorded tasks to replay." : <>{rp.replay.flagged} of {rp.replay.total} eligible recorded tasks would be blocked ({rp.replay.flaggedPct}%).{" "}{rp.replay.flaggedAndRejected} were ignored or replaced; {rp.replay.flaggedButCompleted} had a completed outcome (review for false positives).</>}
                {rp.replay.excludedUnscoped > 0 && <div style={{fontSize:11,color:C.t3,marginTop:4}}>{rp.replay.excludedUnscoped} records excluded because owner or project was unassigned.</div>}
                <div style={{fontSize:11,color:C.t3,marginTop:4}}>Approximate historical replay, not proof of what the original decision knew.</div>
              </div>
              {rp.replay.rows.slice(0, 8).map((r, i) => (
                <div key={i} style={{ marginTop: 6, paddingTop: 6, borderTop: `1px solid ${C.b}` }}>
                  <div style={{ color: C.t, overflowWrap: "anywhere" }}>{r.task.slice(0, 140)}</div>
                  <div style={{ fontSize: 11, color: C.t3 }}>{r.rules.join(", ")} · {r.outcome ?? "pending"}</div>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </Panel>
  );
}
