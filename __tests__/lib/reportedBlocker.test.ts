import { describe, expect, it } from "vitest";
import { BLOCKER_RECOVERY_ID, classifyReportedBlocker, latestReportedBlocker } from "@/lib/today/reportedBlocker";
import { buildFounderIntelligenceState, buildFounderIntelligencePromptBlock } from "@/lib/founderIntelligence";
import { planTodayMission } from "@/lib/todayMission";
import { fallbackForKind } from "@/lib/todayFallbacks";

const NOW = new Date("2026-12-31T20:00:00.000Z");
const scope = { userId: "founder", projectId: "project" };
const first = {
  id: "reflection-1", user_id: scope.userId, project_id: scope.projectId,
  created_at: "2026-12-31T09:00:00.000Z", today_action: "Test a customer interview",
  outcome: "blocked", blocker: "Nobody replied",
};
const base = {
  ...scope, now: NOW, project: { id: scope.projectId, user_id: scope.userId, startup_stage: "Validation" },
};
const by = (blocker: string) => latestReportedBlocker([{ ...first, blocker }], scope, NOW);
const second = { ...first, id: "reflection-2", created_at: "2026-12-31T11:00:00.000Z" };

describe("latest owner-scoped reported blocker", () => {
  it("distinguishes six types without presenting a reported obstacle as a diagnosis", () => {
    expect(classifyReportedBlocker("I have no budget")).toBe("budget");
    expect(classifyReportedBlocker("I ran out of time")).toBe("time");
    expect(classifyReportedBlocker("Nobody replied")).toBe("no_reply");
    expect(classifyReportedBlocker("I don't know anyone")).toBe("no_contact");
    expect(classifyReportedBlocker("I couldn't access the group")).toBe("access");
    expect(classifyReportedBlocker("I felt stuck")).toBe("other");
    expect(by("Nobody replied")?.action).toContain("don't send it yet");
    expect(by("I have no budget")?.action).toContain("without spending");
    expect(by("I have no time")?.action).toContain("10-minute");
    expect(by("I couldn't access the group")?.action).toContain("accessible");
    expect(by("I don't know anyone")?.action).toContain("contact route");
    expect(by("Some unrelated PRIVATE TEXT")?.action).not.toContain("PRIVATE TEXT");
  });
  it("excludes missing scopes, unowned rows, other projects, undated and expired reports", () => {
    for (const row of [
      { ...first, user_id: "another" }, { ...first, project_id: "other" },
      { ...first, project_id: null }, { ...first, created_at: "not a date" },
      { ...first, created_at: "2026-12-25T00:00:00.000Z" },
      { ...first, created_at: "2027-01-01T00:00:00.000Z" },
      { ...first, id: null }, { ...first, blocker: "" },
    ]) expect(latestReportedBlocker([row], scope, NOW)).toBeNull();
    expect(latestReportedBlocker([first], { userId: scope.userId }, NOW)).toBeNull();
  });
  it("uses the latest same-project outcome regardless of input order; later progress retires recovery", () => {
    expect(latestReportedBlocker([first, { ...second, outcome: "completed" }], scope, NOW)).toBeNull();
    expect(latestReportedBlocker([{ ...second, outcome: "partial" }, first], scope, NOW)).toBeNull();
    expect(latestReportedBlocker([first, { ...second, outcome: "learned" }], scope, NOW)).toBeNull();
    expect(latestReportedBlocker([second, first], scope, NOW)?.key).toContain("reflection-2");
    expect(latestReportedBlocker([first, { ...second, outcome: "completed", project_id: "other" }], scope, NOW)?.key).toContain("reflection-1");
  });
});

describe("personalized deterministic decision and fallback", () => {
  it("offers a concrete recovery candidate immediately and skips it on explicit replacement", () => {
    const state = buildFounderIntelligenceState({ ...base, reflections: [first] });
    const candidate = state.decision.candidates.find(c => c.id === BLOCKER_RECOVERY_ID);
    expect(candidate?.action).toContain("unanswered");
    expect(candidate?.expected_evidence).toContain("no reply or customer interest is assumed");
    expect(candidate?.why_it_beats_alternatives).toContain("latest reflection");
    const replaced = buildFounderIntelligenceState({ ...base, reflections: [first], excludeAction: "previous task" });
    expect(replaced.decision.candidates.some(c => c.id === BLOCKER_RECOVERY_ID)).toBe(false);
    const foreign = buildFounderIntelligenceState({ ...base, project: { ...base.project, user_id: "other" }, reflections: [first] });
    expect(foreign.reported_blocker).toBeNull();
  });
  it("invalidates same-day ranking on a new blocker and on a newer outcome, but retains stable scope", () => {
    const initial = buildFounderIntelligenceState({ ...base, reflections: [] });
    const blocked = buildFounderIntelligenceState({ ...base, reflections: [first], cachedDecision: { date: "2026-12-31", decision: initial.decision } });
    expect(blocked.decision.recovery_key).not.toBe("");
    expect(blocked.decision.candidates.some(c => c.id === BLOCKER_RECOVERY_ID)).toBe(true);
    const stable = buildFounderIntelligenceState({ ...base, reflections: [first], cachedDecision: { date: "2026-12-31", decision: blocked.decision } });
    expect(stable.decision.candidates).toEqual(blocked.decision.candidates);
    const resolved = buildFounderIntelligenceState({ ...base, reflections: [first, { ...second, outcome: "completed" }], cachedDecision: { date: "2026-12-31", decision: blocked.decision } });
    expect(resolved.decision.recovery_key).toBe("");
    expect(resolved.decision.candidates.some(c => c.id === BLOCKER_RECOVERY_ID)).toBe(false);
  });
  it("keeps source-backed recovery small, with a measurable artifact and no generated outreach required", () => {
    const state = buildFounderIntelligenceState({ ...base, reflections: [first] });
    const candidate = state.decision.candidates.find(c => c.id === BLOCKER_RECOVERY_ID)!;
    const block = buildFounderIntelligencePromptBlock({ ...state, decision: { ...state.decision, top_candidate: candidate } });
    expect(block).toContain("Do not invent an external channel");
    const mission = planTodayMission({ stage: "Validation", recentTasks: [{ text: first.today_action, outcome: "blocked" }], blockers: [], avoidance: [], activeGoals: [], candidateId: BLOCKER_RECOVERY_ID });
    expect(mission.kind).toBe("unblock");
    expect(mission.reasons[0]).toContain("latest saved reflection");
    const result = fallbackForKind("unblock", { userType: "founders", problemDesc: "validation", productName: "Test", stage: "Validation", recovery: state.reported_blocker });
    expect(result.action).toBe(candidate.action);
    expect(result.message).toBe("");
    expect(result.done_when).toBe(candidate.expected_evidence);
  });
});

it("retires older recovery on a later same-project completion report, never on ambiguous partial or foreign history", () => {
  const completed = {user_id: scope.userId, project_id: scope.projectId, outcome:"completed", created_at:"2026-12-31T12:00:00Z"};
  for (const report of [{...completed,project_id:"other"},{...completed,user_id:"other"},{...completed,project_id:null},{...completed,outcome:"partial"},{...completed,created_at:"2027-01-01T00:00:00Z"}])
    expect(latestReportedBlocker([first],scope,NOW,[report])?.kind).toBe("no_reply");
  expect(latestReportedBlocker([first],scope,NOW,[completed])).toBeNull();
  const blocked = buildFounderIntelligenceState({...base,reflections:[first]});
  const newer = buildFounderIntelligenceState({...base,reflections:[first],actionLogs:[completed],cachedDecision:{date:"2026-12-31",decision:blocked.decision}});
  expect(newer.reported_blocker).toBeNull();
  expect(newer.decision.recovery_key).toBe("");
  expect(newer.decision.candidates.some(c=>c.id===BLOCKER_RECOVERY_ID)).toBe(false);
});
