import React from "react";
import { C, Panel } from "./ui";

type Row = { source: string; visitors: number; signups: number; firstAction: number | null; returnEligible: number; returned: number };
type Report = { days: number; total: Row; bySource: Row[]; excludedAccounts: number; diagnosis: string; enoughData: boolean };

const count = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
const validRow = (v: Row) => !!v && typeof v.source === "string" && count(v.visitors) && count(v.signups) && (v.firstAction === null || count(v.firstAction)) && count(v.returnEligible) && count(v.returned) && v.returned <= v.returnEligible && (v.firstAction === null || v.firstAction <= v.signups);
const validReport = (v: Report) => !!v && count(v.days) && v.days >= 1 && v.days <= 90 && count(v.excludedAccounts) && typeof v.diagnosis === "string" && typeof v.enoughData === "boolean" && validRow(v.total) && Array.isArray(v.bySource) && v.bySource.every(validRow);

const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)}%` : "–");

/** Where founders drop off: visitors, signups, first completed Today check-in, back within 7 days. known excluded accounts. */
export function FunnelCard() {
  const [r, setR] = React.useState<Report | null>(null);
  const [note, setNote] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  React.useEffect(() => {
    let live = true;
    fetch("/api/admin/funnel?days=30")
      .then((x) => (x.ok ? x.json() : Promise.reject()))
      .then((j) => { if (!validReport(j?.report) || typeof j.excludeListSet !== "boolean") throw Error("Invalid report"); if (live) { setR(j.report); setNote(!j.excludeListSet); } })
      .catch(() => live && setFailed(true));
    return () => { live = false; };
  }, []);
  const th: React.CSSProperties = { textAlign: "right", fontSize: 11, color: C.t3, fontWeight: 500, padding: "4px 6px" };
  const td: React.CSSProperties = { textAlign: "right", fontSize: 12, color: C.t, padding: "5px 6px", borderTop: `1px solid ${C.b}`, whiteSpace: "nowrap" };
  return (
    <Panel title="Where founders drop off" right={r ? <span style={{ fontSize: 11, color: C.t3 }}>last {r.days} days · QA left out ({r.excludedAccounts})</span> : undefined}>
      {failed && <div style={{ fontSize: 12, color: C.t3 }}>Could not load the funnel. Data unavailable.</div>}
      {!failed && !r && <div style={{ fontSize: 12, color: C.t3 }}>Loading…</div>}
      {r && (
        <>
          <div style={{ fontSize: 12, color: C.t2, marginBottom: 8 }}>{r.diagnosis}</div>
          <div tabIndex={0} role="region" aria-label="Funnel counts by source, scroll for more columns" style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead><tr>
                <th style={{ ...th, textAlign: "left" }}>Source</th><th style={th}>Visitors</th><th style={th}>Signups</th><th style={th}>First completed check-in</th><th style={th}>Recorded return (7 days)</th>
              </tr></thead>
              <tbody>
                {[r.total, ...r.bySource].map((x, i) => (
                  <tr key={x.source}>
                    <td style={{ ...td, textAlign: "left", fontWeight: i === 0 ? 600 : 400 }}>{x.source}</td>
                    <td style={td}>{x.visitors}</td>
                    <td style={td}>{x.signups}</td>
                    <td style={td}>{x.firstAction === null ? "Unavailable" : <>{x.firstAction} <span style={{ color: C.t3 }}>{pct(x.firstAction, x.signups)}</span></>}</td>
                    <td style={td}>{x.returned}/{x.returnEligible} <span style={{ color: C.t3 }}>{pct(x.returned, x.returnEligible)}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div style={{ fontSize: 11, color: C.t3, marginTop: 8, lineHeight: 1.5 }}>
            Visits and registrations are not linked person-by-person; no signup conversion rate is asserted. Visitors are distinct browsers that loaded the landing or free preview page after this tracking went live. Each browser is attributed to its earliest recorded visit within the window. Conflicting sources at the same instant are unknown for both browser visits and signup events. Direct includes visits without a recorded referrer; anonymous internal or bot traffic may remain. Signup attribution uses the earliest recorded source within two days of account creation; missing sources are “unknown”.
            Completed check-ins are saved Today reports, not verified customer actions.
            Recorded return counts activity on a later UTC calendar day, up to day 7, among accounts at least 7 days old. It is not an independent day-7 cohort measure.
            {note && " FUNNEL_EXCLUDE_EMAILS is not set, so only admins and +qa addresses are left out."}
            {!r.enoughData && " Fewer than 20 signups, so treat the percentages as a first look."}
          </div>
        </>
      )}
    </Panel>
  );
}
