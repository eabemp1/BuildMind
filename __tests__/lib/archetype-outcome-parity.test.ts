import { expect, it } from "vitest";
import { buildFounderIntelligenceState } from "@/lib/founderIntelligence";
import { getCandidateArchetypeStats } from "@/lib/learningLoop";
import type { LearningLogRow } from "@/lib/learning";

it("Today and the learning reader count the same eligible evidence for the same action archetype", async () => {
  const base: LearningLogRow = {
    id: "fixture", user_id: "founder", session_id: "today_action:fixture", stage: "Validation",
    action_shown: "Send a specific question to a real founder", outcome: "completed",
    created_at: "2026-08-04T12:00:00Z",
  };
  const common = { ...base, prediction_source: "founder_intelligence", candidate_id: "evidence_probe" };
  const rows = [
    { ...common, id: "pending", signal_kind: "none", signal_trust: "self", evidence_match_score: 0.25 },
    { ...common, id: "thin", signal_kind: "visit", signal_trust: "verified", evidence_match_score: 0.4 },
    { ...common, id: "partial", outcome: "partial" as const, signal_kind: "payment", signal_trust: "verified", evidence_match_score: 0.6 },
    { ...common, id: "word-overlap", score_basis: "text", evidence_match_score: 0.95, evidence_references: [{ source: "reflection", recordId: "r" }] },
    { ...common, id: "unproven", signal_kind: "payment", signal_trust: "self", evidence_match_score: 0.4 },
    { ...common, id: "verified", signal_kind: "reply", signal_trust: "verified", evidence_match_score: 0.75 },
  ];
  const query = {
    eq: () => query, neq: () => query, not: () => query, order: () => query,
    limit: async () => ({ data: rows, error: null }),
  };
  const db = { from: () => ({ select: () => query }) };
  const state = buildFounderIntelligenceState({
    now: new Date("2026-08-05T12:00:00Z"), learningLogs: rows,
    founderContext: { current_stage: "Validation", momentum_score: 40 },
  });
  expect(state.archetype_stats.evidence_probe).toEqual({
    successes: 1, failures: 0, recent_successes: 1, recent_failures: 0,
  });
  expect(await getCandidateArchetypeStats(db, "founder")).toEqual({
    evidence_probe: { successes: 1, failures: 0 },
  });
});
