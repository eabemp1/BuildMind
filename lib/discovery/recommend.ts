/**
 * lib/discovery/recommend.ts: turns a card into a recommendation. It is advice the founder can disagree with, continue
 * or dismiss: it never blocks anything and never creates a task by itself.
 */
import type { EvidenceCard } from "./card";
import { independentSources, independentSupport } from "./independence";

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

  // Recent evidence that cuts the other way is shown on the card either way. It holds the recommendation only when it is as well
  // supported as the evidence for the problem (as many independent sources), so one counter-claim does not silence a finding
  // and a finding does not silence equal counter-evidence.
  const current = [...card.who, ...card.doNow].filter((c) => c.type === "current_demand" && c.freshness.verdict === "current");
  const currentAgainst = card.against.filter((c) => c.kind !== "inference" && c.freshness.verdict === "current");
  if (card.hasCurrentDemand && currentAgainst.length && independentSources(currentAgainst) >= independentSources(current))
    return { action: "hold", label: "Hold for now", reason: "Recent evidence points both ways: as many independent sources cut against the idea as support it. Settle which holds before spending a check.", wouldChange: ["A check that decides between the two accounts", ...card.missing.slice(0, 1)], proposedCheck: null };

  // One thread or one report is a lead. Two independent sources (different publishers, not one passage copied around) are the least that justifies a check.
  if (card.hasCurrentDemand && independentSources(current) >= 2 && independentSupport(current) < 2)
    return { action: "hold", label: "Hold for now", reason: "The recent sources are independent, but they are about different needs. Explore needs two independent sources that support the same finding.", wouldChange: ["A second, independent recent source for the same finding", ...card.missing.filter((m) => /against|cost/.test(m)).slice(0, 2)], proposedCheck: null };

  if (card.hasCurrentDemand && independentSources(current) < 2)
    return { action: "hold", label: "Hold for now", reason: "Only one independent recent source points to this. One publisher, or one passage repeated on several sites, is a lead to watch, not enough to act on.", wouldChange: ["A second, independent recent source", ...card.missing.filter((m) => /against|cost/.test(m)).slice(0, 2)], proposedCheck: null };

  if (card.hasCurrentDemand && supported(card.who) && supported(card.doNow)) {
    // "What people do today" is only claimed when a recent, observed workaround supports the same need. Otherwise say what to check first.
    const reason = card.hasCurrentWorkaround
      ? "There is recent, observed evidence of the problem and of what people do about it today. That justifies a check, not a build."
      : "There is recent, observed evidence of the problem. What people do about it today is not yet shown by a recent source for the same need, so check that first. That justifies a check, not a build.";
    const check = card.hasCurrentWorkaround ? card.unknown : "What do they do about this need today, and is it recent?";
    return { action: "explore", label: "Explore this", reason, wouldChange: ["Counter-evidence that people are already well served", "A check that finds the problem is rare"], proposedCheck: check };
  }

  return { action: "hold", label: "Hold for now", reason: "The evidence is thin or dated. It is background, not a reason to act yet.", wouldChange: card.missing.slice(0, 3), proposedCheck: null };
}
