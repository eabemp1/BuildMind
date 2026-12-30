import { expect, it } from "vitest";
import { buildFounderIntelligenceState, type FounderIntelligenceInput } from "@/lib/founderIntelligence";

const now = new Date("2026-12-18T15:00:00Z");
const input = (id: string, audience: string): FounderIntelligenceInput => ({
  now, userId: "owner", projectId: id,
  project: { id, user_id: "owner", startup_stage: "Validation", target_users: audience, problem: "blocked workflows" },
});

it("keeps a cached same-day decision only for the verified owner and project", () => {
  const a = input("p1", "clinic managers");
  const first = buildFounderIntelligenceState(a).decision;
  expect(first.top_candidate).not.toBeNull();
  const cache = { date: "2026-12-18", decision: { ...first, top_candidate: { ...first.top_candidate!, action: "Cached clinic action" } } };

  expect(buildFounderIntelligenceState({ ...a, cachedDecision: cache }).decision.top_candidate?.action).toBe("Cached clinic action");
  const b = input("p2", "local drivers");
  const crossProject = buildFounderIntelligenceState({ ...b, cachedDecision: cache }).decision.top_candidate?.action;
  expect(crossProject).toContain("local drivers");
  expect(crossProject).not.toContain("clinic");
  expect(buildFounderIntelligenceState({ ...a, project: null, cachedDecision: cache }).decision.top_candidate?.action).not.toBe("Cached clinic action");
  const legacy = { ...cache, decision: { ...cache.decision, cache_scope: undefined } };
  expect(buildFounderIntelligenceState({ ...a, cachedDecision: legacy }).decision.top_candidate?.action).not.toBe("Cached clinic action");
});
