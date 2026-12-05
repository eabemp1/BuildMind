import React from "react";
import type { ReactNode } from "react";
import { buildCard, type JudgedClaim } from "@/lib/discovery/card";
import { recommend, type Recommendation } from "@/lib/discovery/recommend";
import type { Claim, EvidenceKind, MarketRoute } from "@/lib/discovery/types";

/** Presentational and pure: the same card is used for the labelled examples and for live research. */
const KIND: Record<EvidenceKind, string> = {
  observed_behavior: "Observed behavior",
  self_report: "What people said",
  vendor_claim: "Vendor's own claim",
  inference: "Inference",
};
const FRESH = { current: "Recent", background: "Background only", unknown_date: "Date unknown" } as const;

function ClaimRow({ c }: { c: JudgedClaim }) {
  return (
    <li style={{ padding: "10px 0", borderTop: "1px solid var(--bm-border)" }}>
      <p style={{ margin: 0, fontSize: 14, lineHeight: 1.5, color: "var(--bm-text)" }}>{c.text}</p>
      <p style={{ margin: "4px 0 0", fontSize: 12, lineHeight: 1.5, color: "var(--bm-text3)" }}>
        {KIND[c.kind]} · {FRESH[c.freshness.verdict]} · {c.geography}, {c.segment}
      </p>
      <p style={{ margin: "2px 0 0", fontSize: 12, lineHeight: 1.5, color: "var(--bm-text3)" }}>
        {c.publishedAt ? `Published ${c.publishedAt}` : "Publication date unknown"}
        {c.observedAt ? ` · Observed ${c.observedAt}` : " · Observation date unknown"}
      </p>
      <p style={{ margin: "2px 0 0", fontSize: 12, wordBreak: "break-all" }}>
        <a href={c.sourceUrl} target="_blank" rel="noopener noreferrer" style={{ color: "var(--bm-accent)" }}>{c.sourceUrl}</a>
      </p>
    </li>
  );
}

function Block({ title, claims, empty }: { title: string; claims: JudgedClaim[]; empty: string }) {
  return (
    <section style={{ marginTop: 18 }}>
      <h3 style={{ margin: 0, fontSize: 15, fontWeight: 600, color: "var(--bm-text)" }}>{title}</h3>
      {claims.length ? <ul style={{ listStyle: "none", margin: "6px 0 0", padding: 0 }}>{claims.map((c) => <ClaimRow key={c.id} c={c} />)}</ul>
        : <p style={{ margin: "6px 0 0", fontSize: 13, color: "var(--bm-text3)" }}>{empty}</p>}
    </section>
  );
}

export function EvidenceCardView({ title, label, route, claims, caveats, mixedMarkets, now, actions, children }: {
  title: string; label?: string; route: MarketRoute; claims: Claim[]; caveats?: string[]; mixedMarkets?: boolean; now?: Date;
  /** Founder decision controls, rendered under the recommendation. */
  actions?: ReactNode | ((rec: Recommendation) => ReactNode); children?: ReactNode;
}) {
  const card = buildCard(route, claims, now);
  const rec = recommend(card, { mixedMarkets });
  return (
    <article style={{ border: "1px solid var(--bm-border)", borderRadius: 12, padding: 16, background: "var(--bm-bg2)" }}>
      {label && <p style={{ margin: "0 0 8px", fontSize: 12, fontWeight: 600, color: "var(--bm-accent)" }}>{label}</p>}
      <h2 style={{ margin: 0, fontSize: 18, lineHeight: 1.3, color: "var(--bm-text)" }}>{title}</h2>
      <p style={{ margin: "6px 0 0", fontSize: 13, color: "var(--bm-text3)" }}>{route.label}. User: {route.user}. Payer: {route.payer}.</p>
      <Block title="Who has the problem" claims={card.who} empty="No source yet." />
      <Block title="What they do now" claims={card.doNow} empty="No source yet." />
      <Block title="Alternatives and what they cost" claims={card.alternatives} empty="None found yet. Costs stay unknown until a dated source states them." />
      <Block title="What cuts against the idea" claims={card.against} empty="Nothing found yet. That does not mean nothing exists." />
      <section style={{ marginTop: 18 }}>
        <h3 style={{ margin: 0, fontSize: 15, fontWeight: 600, color: "var(--bm-text)" }}>What is missing</h3>
        <ul style={{ margin: "6px 0 0", paddingLeft: 18, fontSize: 13, lineHeight: 1.6, color: "var(--bm-text2)" }}>{card.missing.map((m) => <li key={m}>{m}</li>)}</ul>
        <p style={{ margin: "10px 0 0", fontSize: 14, color: "var(--bm-text)" }}><strong>The one unknown that would change the decision:</strong> {card.unknown}</p>
      </section>
      <section style={{ marginTop: 18, padding: 12, borderRadius: 8, background: "var(--bm-bg3)" }} aria-label="Recommendation">
        <p style={{ margin: 0, fontSize: 15, fontWeight: 600, color: "var(--bm-text)" }}>{rec.label}</p>
        <p style={{ margin: "4px 0 0", fontSize: 13, lineHeight: 1.5, color: "var(--bm-text2)" }}>{rec.reason}</p>
        {rec.wouldChange.length > 0 && (<><p style={{ margin: "8px 0 0", fontSize: 13, fontWeight: 600, color: "var(--bm-text)" }}>What would change this</p>
          <ul style={{ margin: "4px 0 0", paddingLeft: 18, fontSize: 13, lineHeight: 1.5, color: "var(--bm-text2)" }}>{rec.wouldChange.map((w) => <li key={w}>{w}</li>)}</ul></>)}
        {rec.proposedCheck && <p style={{ margin: "8px 0 0", fontSize: 13, color: "var(--bm-text2)" }}>Possible next check, not on Today until you approve it: {rec.proposedCheck}</p>}
        {typeof actions === "function" ? actions(rec) : actions}
      </section>
      {caveats && caveats.length > 0 && (<ul style={{ margin: "14px 0 0", paddingLeft: 18, fontSize: 12, lineHeight: 1.5, color: "var(--bm-text3)" }}>{caveats.map((c) => <li key={c}>{c}</li>)}</ul>)}
      {children}
    </article>
  );
}
