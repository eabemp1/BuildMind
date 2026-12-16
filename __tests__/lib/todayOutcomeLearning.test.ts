import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { buildTodayPersonalisationContext } from "@/lib/todayPersonalisationContext";
import { failsMissionPreScreen, missionMeta, planTodayMission, type Mission } from "@/lib/todayMission";
import { fallbackForKind } from "@/lib/todayFallbacks";

const { rows } = vi.hoisted(() => ({
  rows: {} as Record<string, Record<string, unknown>[]>,
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from(table: string) {
      let data = [...(rows[table] ?? [])];
      const chain = {
        select: () => chain, neq: () => chain, order: () => chain, limit: () => chain,
        eq: (key: string, value: unknown) => { data = data.filter(row => row[key] === value); return chain; },
        or: (predicate: string) => {
          const m = /^project_id\.eq\.([^,]+),project_id\.is\.null$/.exec(predicate);
          if (!m) throw Error("Unexpected test query: " + predicate);
          data = data.filter(row => row.project_id === m[1] || row.project_id === null);
          return chain;
        },
        gte: (key: string, value: string) => { data = data.filter(row => typeof row[key] === "string" && String(row[key]) >= value); return chain; },
        then: (resolve: (value: unknown) => unknown) => resolve({ data, count: 1, error: null }),
      };
      return chain;
    },
  }),
}));
vi.mock("@/lib/projectFacts", () => ({ factsBlock: () => "", loadFacts: async () => [] }));
vi.mock("@/lib/testMode", () => ({ testModeRule: () => "", loadTestMode: async () => false }));
vi.mock("@/lib/constraints", () => ({ constraintsRule: () => "", loadConstraints: async () => [] }));
vi.mock("@/lib/radar/store", () => ({ radarPromptBlock: async () => "" }));

const original = "Send 2 follow-up messages to your existing beta users on WhatsApp asking which step took longest.";
const meta = missionMeta("follow_up");
const mission = { kind: "follow_up", requires: meta.requires } as Mission;
const fallbackInput = { userType: "shopkeepers", problemDesc: "reconciling orders", productName: "Order Notes", stage: "launch" };
const projectA = "project-a", projectB = "project-b";
const outcome = (project_id: string | null, what_happened: string, extra = {}) => ({
  user_id: "founder", project_id, created_at: "2026-12-10T13:08:00Z", what_happened, outcome: "completed", ...extra,
});
const noUsersFeedback = (project_id: string, created_at = "2026-12-08T13:08:00Z") => ({
  user_id: "founder", project_id, reason: "no_users", task_text: original, note: "", created_at,
});
async function choose(project: string) {
  const ctx = await buildTodayPersonalisationContext("founder", project);
  const gate = failsMissionPreScreen(original, mission, { ledger: ctx.ledger, recentTasks: [] });
  const fallback = fallbackForKind(mission.kind, fallbackInput, "fixed-review-seed", ctx.ledger);
  const planned = planTodayMission({
    stage: "Growth", recentTasks: [], avoidance: [], blockers: [], activeGoals: [],
    noUsers: ctx.ledger?.facts.some(fact => fact.kind === "no_users"),
  });
  return { gate, output: gate.fails ? fallback.action : original, ctx, planned };
}

describe("Today saved feedback and recorded outcome influence the next recommendation", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-11T12:00:00Z"));
    for (const key of Object.keys(rows)) delete rows[key];
  });
  afterEach(() => vi.useRealTimers());

  it("routes around a correction only for its own project, even when the generated candidate is identical", async () => {
    const before = await choose(projectA);
    expect(before.gate.failed_checks).toEqual([]);
    rows.today_feedback = [noUsersFeedback(projectA)];
    expect((await choose(projectA)).gate.failed_checks).toContain("contradicts_fact");
    const corrected = await choose(projectA);
    expect(corrected.output).not.toEqual(before.output);
    expect(corrected.planned.reasons.join(" ")).toMatch(/getting your first users/i);
    const unrelated = await choose(projectB);
    expect(unrelated.output).toEqual(before.output);
    expect(unrelated.planned).toEqual(before.planned);
  });

  it("lets a newer recorded acquisition replace an older no-users correction without changing the other project", async () => {
    rows.today_feedback = [noUsersFeedback(projectA), noUsersFeedback(projectB)];
    const before = await choose(projectB);
    expect((await choose(projectA)).gate.failed_checks).toContain("contradicts_fact");
    rows.reflections = [outcome(projectA, "I onboarded two beta users.")];
    const after = await choose(projectA);
    expect(after.ctx.recentReflectionsBlock).toContain("I onboarded two beta users.");
    expect(after.gate.failed_checks).toEqual([]);
    expect(after.output).toEqual(original);
    expect(after.planned.reasons.join(" ")).not.toMatch(/getting your first users/i);
    expect((await choose(projectB)).output).toEqual(before.output);
    expect((await choose(projectB)).planned).toEqual(before.planned);
  });

  it("does not let unassigned or cross-project reflections impose an outcome on the active project", async () => {
    rows.reflections = [outcome(null, "I have no beta users"), outcome(projectB, "I have no beta users")];
    expect((await choose(projectA)).gate.failed_checks).toEqual([]);
    expect((await choose(projectA)).ctx.recentReflectionsBlock).toBe("");
    expect((await choose(projectB)).gate.failed_checks).toContain("contradicts_fact");
  });

  it.each([
    ["a plan", "I plan to onboard two beta users.", {}],
    ["a simulation", "I onboarded two beta users using simulated data.", {}],
    ["a negated result", "I did not onboard two beta users.", {}],
    ["an unassigned outcome", "I onboarded two beta users.", { project_id: null }],
    ["another project", "I onboarded two beta users.", { project_id: projectB }],
    ["a draft in What I tried", "Nobody replied.", { what_tried: "I onboarded two beta users." }],
    ["another account", "I onboarded two beta users.", { user_id: "not-founder" }],
  ])("does not override an existing correction using %s", async (_label, whatHappened, extra) => {
    rows.today_feedback = [noUsersFeedback(projectA)];
    rows.reflections = [outcome(projectA, whatHappened, extra)];
    expect((await choose(projectA)).gate.failed_checks).toContain("contradicts_fact");
  });

  it("still respects a newer no-users outcome after a previous acquisition", async () => {
    rows.today_feedback = [noUsersFeedback(projectA)];
    rows.reflections = [
      outcome(projectA, "I onboarded two beta users."),
      outcome(projectA, "I have no beta users.", { created_at: "2026-12-11T09:00:00Z" }),
    ];
    expect((await choose(projectA)).gate.failed_checks).toContain("contradicts_fact");
  });

  it("keeps a correction recorded at or after the positive outcome", async () => {
    rows.reflections = [outcome(projectA, "I onboarded two beta users.")];
    rows.today_feedback = [noUsersFeedback(projectA, "2026-12-10T13:08:00Z")];
    expect((await choose(projectA)).gate.failed_checks).toContain("contradicts_fact");
    rows.today_feedback = [noUsersFeedback(projectA, "2026-12-10T14:00:00Z")];
    expect((await choose(projectA)).gate.failed_checks).toContain("contradicts_fact");
  });
});
