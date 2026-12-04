/**
 * lib/discovery/freshness.ts: when may a claim be called current? Rules by claim type (also in the PR description).
 *
 *   current_demand      observed_behavior or self_report, AND the observation date is within 365 days.
 *                       A recent publication date does not count: a fresh report can describe old fieldwork.
 *                       Unknown observation date means background, never current.
 *   price_or_cost       the newest known date (publication or observation) is within 180 days. No date: unknown.
 *   alternative_exists  the newest known date is within 730 days. A vendor page can show an alternative exists,
 *                       not that it works well.
 *   regulation          the newest known date is within 365 days.
 *   background          always background. Context, never support for a current claim.
 * Inference and vendor claims are never "current demand" evidence, at any age.
 * Dates are the source's own. The day we looked at a page is never used.
 */
import type { Claim } from "./types";

export type Verdict = "current" | "background" | "unknown_date";
export interface FreshnessResult { verdict: Verdict; reason: string }

export const WINDOW_DAYS = { current_demand: 365, price_or_cost: 180, alternative_exists: 730, regulation: 365 } as const;

const MS = 86400000;
const parse = (d: string | null): number | null => { if (!d || !/^\d{4}-\d{2}-\d{2}/.test(d)) return null; const t = Date.parse(d.slice(0, 10) + "T00:00:00Z"); return Number.isFinite(t) ? t : null; };
const ageDays = (d: string | null, now: Date) => { const t = parse(d); return t === null ? null : Math.floor((now.getTime() - t) / MS); };

export function judgeClaim(c: Pick<Claim, "type" | "kind" | "publishedAt" | "observedAt">, now: Date = new Date()): FreshnessResult {
  if (c.type === "background") return { verdict: "background", reason: "Background context, not support for a current claim." };
  const obs = ageDays(c.observedAt, now);
  const pub = ageDays(c.publishedAt, now);
  const newest = [obs, pub].filter((n): n is number => n !== null).sort((a, b) => a - b)[0] ?? null;

  if (c.type === "current_demand") {
    if (c.kind === "inference" || c.kind === "vendor_claim") return { verdict: "background", reason: c.kind === "inference" ? "An inference is not evidence of demand." : "A vendor's own claim is not evidence of demand." };
    if (obs === null) return { verdict: "background", reason: pub !== null ? "The source is recent but does not say when this was observed, so it cannot show current demand." : "No observation date, so it cannot show current demand." };
    if (obs < 0) return { verdict: "unknown_date", reason: "The observation date is in the future, so it cannot be used." };
    return obs <= WINDOW_DAYS.current_demand ? { verdict: "current", reason: `Observed ${obs} days ago.` } : { verdict: "background", reason: `Observed ${obs} days ago, older than ${WINDOW_DAYS.current_demand} days.` };
  }
  const win = WINDOW_DAYS[c.type];
  if (newest === null) return { verdict: "unknown_date", reason: c.type === "price_or_cost" ? "No date, so the price stays unknown." : "No date on the source." };
  if (newest < 0) return { verdict: "unknown_date", reason: "A date in the future cannot be used." };
  return newest <= win ? { verdict: "current", reason: `Dated ${newest} days ago.` } : { verdict: "background", reason: `Dated ${newest} days ago, older than ${win} days.` };
}
