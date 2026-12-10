/**
 * lib/discovery/card.ts: builds the short evidence card from claims and says exactly what is missing.
 * No score, no market size, no willingness-to-pay number: if the evidence is not there, the card says what is absent.
 */
import { hasCurrentWorkaround } from "./independence";
import { judgeClaim, type FreshnessResult } from "./freshness";
import type { Claim, MarketRoute, Section } from "./types";

export interface JudgedClaim extends Claim { freshness: FreshnessResult }
export interface EvidenceCard {
  routeId: string;
  who: JudgedClaim[];
  doNow: JudgedClaim[];
  alternatives: JudgedClaim[];
  against: JudgedClaim[];
  /** Exactly what is not known, in plain words. Empty only when every section has support. */
  missing: string[];
  /** The one unknown that would change the decision. */
  unknown: string;
  hasCurrentDemand: boolean;
  /** Recent, observed evidence of what people do about the same need today. */
  hasCurrentWorkaround: boolean;
}

const placeholder = (u: string) => { try { return new URL(u).protocol.startsWith("http"); } catch { return false; } };

/** A claim needs a real source URL, the geography it applies to, and its segment. Anything less is dropped, not repaired. */
export const isUsable = (c: Claim) => placeholder(c.sourceUrl) && c.geography.trim() !== "" && c.segment.trim() !== "" && c.text.trim() !== "";

const sameRoute = (c: Claim, r: MarketRoute) => {
  // A claim about another place is not evidence for this route. "Global" is never a place.
  const g = c.geography.toLowerCase();
  if (/^(global|worldwide|everywhere)$/.test(g)) return false;
  const place = (r.geography.place ?? "").toLowerCase();
  return !place || g.includes(place) || place.includes(g);
};

export function buildCard(route: MarketRoute, claims: Claim[], now: Date = new Date()): EvidenceCard {
  const usable = claims.filter(isUsable).filter((c) => sameRoute(c, route)).map((c) => ({ ...c, freshness: judgeClaim(c, now) }));
  const by = (s: Section) => usable.filter((c) => c.section === s);
  const [who, doNow, alternatives, against] = (["who", "do_now", "alternatives", "against"] as Section[]).map(by);
  const hasCurrentDemand = usable.some((c) => c.type === "current_demand" && c.freshness.verdict === "current");

  const currentDemand = usable.filter((c) => c.type === "current_demand" && c.freshness.verdict === "current");
  const hasWorkaround = hasCurrentWorkaround(doNow, currentDemand);
  const missing: string[] = [];
  const where = route.geography.place ?? "this market";
  if (!who.length) missing.push(`No source yet says who has this problem among ${route.segment || "these buyers"} in ${where}.`);
  if (!hasWorkaround) missing.push(`No recent source shows what ${route.segment || "they"} do about this need today.${doNow.length ? " What is listed is older or about something else." : ""}`);
  if (!alternatives.length) missing.push("No existing alternatives found yet.");
  else if (!alternatives.some((c) => c.type === "price_or_cost" && c.freshness.verdict !== "unknown_date")) missing.push("No dated source states what the alternatives cost, so costs are unknown.");
  if (!against.length) missing.push("No evidence against the idea has been looked for or found. That does not mean none exists.");
  if (!hasCurrentDemand) missing.push("No recent, observed evidence of current demand. Older or undated material is background only.");

  const unknown = (() => {
    if (!who.length) return `Who exactly has this problem in ${where}, and how often?`;
    if (alternatives.length && !against.length) return "What does the existing alternative fail to cover for them?";
    if (!hasCurrentDemand) return "Is this still happening now, and how often?";
    return "Would they change what they do today, and what would it cost them to switch?";
  })();

  return { routeId: route.id, who, doNow, alternatives, against, missing, unknown, hasCurrentDemand, hasCurrentWorkaround: hasWorkaround };
}
