/**
 * lib/discovery/recommend.ts: turns a card into a recommendation. It is advice the founder can disagree with, continue
 * or dismiss: it never blocks anything and never creates a task by itself.
 */
import type { EvidenceCard } from "./card";

export type RecommendationAction = "explore" | "narrow" | "hold";
export interface Recommendation {
  action: RecommendationAction;
  label: string;
  reason: string;
  /** What would change this recommendation. */
  wouldChange: string[];
  /** What "continue" would mean, as a check to prepare. Not a task until the founder approves it. */
  proposedCheck: string | null;
}

export function recommend(card: EvidenceCard, opts: { mixedMarkets?: boolean } = {}): Recommendation {
  const supported = (s: EvidenceCard["who"]) => s.filter((c) => c.kind !== "inference").length;
  const coveredByAlternative = card.alternatives.some((c) => c.freshness.verdict !== "unknown_date");
  const noEvidence = !supported(card.who) && !supported(card.doNow) && !card.alternatives.length && !card.against.length;

  if (noEvidence) return { action: "hold", label: "Hold for now", reason: "There is not enough evidence to say anything about this yet.", wouldChange: card.missing.slice(0, 3), proposedCheck: null };

  if (opts.mixedMarkets) return { action: "narrow", label: "Narrow the market", reason: "Two different markets are in play and their evidence does not combine. Pick one to check first.", wouldChange: ["Choosing which market to check first"], proposedCheck: null };

  if (coveredByAlternative && !card.hasCurrentDemand)
    return { action: "narrow", label: "Narrow the market", reason: "An alternative already exists and nothing recent shows an unmet need. A narrower group or workflow the alternative does not cover may still be worth checking.", wouldChange: ["Recent, observed evidence of a gap the alternative leaves", ...card.missing.filter((m) => /demand|against/.test(m)).slice(0, 1)], proposedCheck: card.unknown };

  // One thread or one report is a lead. Two separate sources are the least that justifies spending a check on it.
  const currentSources = new Set([...card.who, ...card.doNow].filter((c) => c.type === "current_demand" && c.freshness.verdict === "current").map((c) => c.sourceUrl)).size;
  if (card.hasCurrentDemand && currentSources < 2)
    return { action: "hold", label: "Hold for now", reason: "Only one recent source points to this. A single thread or report is a lead to watch, not enough to act on.", wouldChange: ["A second, independent recent source", ...card.missing.filter((m) => /against|cost/.test(m)).slice(0, 2)], proposedCheck: null };

  if (card.hasCurrentDemand && supported(card.who) && supported(card.doNow))
    return { action: "explore", label: "Explore this", reason: "There is recent, observed evidence of the problem and of what people do today. That justifies a check, not a build.", wouldChange: ["Counter-evidence that people are already well served", "A check that finds the problem is rare"], proposedCheck: card.unknown };

  return { action: "hold", label: "Hold for now", reason: "The evidence is thin or dated. It is background, not a reason to act yet.", wouldChange: card.missing.slice(0, 3), proposedCheck: null };
}
