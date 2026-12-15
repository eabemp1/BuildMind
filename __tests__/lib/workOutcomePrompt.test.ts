import { afterEach, describe, expect, it, vi } from "vitest";
import { loadWorkOutcomePrompt } from "@/lib/work/outcomeServer";
import { workOutcomePrompt } from "@/lib/work/outcomeContract";

const user = "11111111-1111-4111-8111-111111111111";
const project1 = "22222222-2222-4222-8222-222222222222";
const project2 = "33333333-3333-4333-8333-333333333333";
const mode = { value: { on: false } };
const snapshot = ["Product", "Simple order intake", null];
function fixture(modeRow: unknown = mode) {
  const builder = {
    select: vi.fn(() => builder), eq: vi.fn(() => builder),
    maybeSingle: vi.fn().mockResolvedValueOnce({ data: { name: snapshot[0], description: snapshot[1], problem: snapshot[2] }, error: null })
      .mockResolvedValueOnce({ data: modeRow, error: null }),
  };
  const db = { from: vi.fn(() => builder), rpc: vi.fn(async (_rpc, args) => ({
    data: args.p_project === project1 ? [{ day: "2026-12-11", kind: "no_reply", who: "PRIVATE ALIAS", note: "PRIVATE NOTE" }] : [],
    error: null,
  })) };
  return { db: db as unknown as Parameters<typeof loadWorkOutcomePrompt>[0], spy: db };
}
afterEach(() => vi.unstubAllEnvs());

describe("bounded Work result input for Today", () => {
  it("passes no free text or notes and never interprets silence as decline", () => {
    const result = workOutcomePrompt([{ day: "2026-12-11", kind: "no_reply", who: "PRIVATE", note: "PRIVATE" }]);
    expect(result).toContain("No reply yet");
    expect(result).toContain("Silence is not rejection");
    expect(result).not.toContain("PRIVATE");
    expect(workOutcomePrompt([{ day: "other input", kind: "paid" }])).toBe("");
    expect(workOutcomePrompt([{ day: "2026-12-11", kind: "note" }])).toBe("");
  });
  it("turns a recent unpaid pilot agreement into a concrete next step without claiming it ran", () => {
    const block = workOutcomePrompt([{ day: "2026-12-15", kind: "pilot_agreed", who: "PRIVATE" }]);
    expect(block).toContain("confirm the start date");
    expect(block).toContain("one measurable success criterion");
    expect(block).toContain("Do not imply the pilot started, generated insights, or was paid");
    expect(block).not.toContain("PRIVATE");
  });
  it("does not prescribe pilot follow-up after a newer result says it was delivered", () => {
    const block = workOutcomePrompt([
      { day: "2026-12-15", kind: "delivered" },
      { day: "2026-12-14", kind: "pilot_agreed" },
    ]);
    expect(block).toContain("The pilot was delivered");
    expect(block).not.toContain("confirm the start date");
  });
  it("does not even load the project for a signed-in account outside the Work pilot", async () => {
    vi.stubEnv("WORK_OUTCOME_LINEAGE", "1");
    vi.stubEnv("WORK_OUTCOME_TODAY_CONTEXT", "1");
    vi.stubEnv("WORK_OUTCOME_PILOT_USERS", project1);
    const { db, spy } = fixture();
    expect(await loadWorkOutcomePrompt(db, user, project1)).toBe("");
    expect(spy.from).not.toHaveBeenCalled();
    expect(spy.rpc).not.toHaveBeenCalled();
  });
  it("uses no RPC unless both flags are exact and selected project is confirmed live", async () => {
    vi.stubEnv("WORK_OUTCOME_LINEAGE", "1");
    vi.stubEnv("WORK_OUTCOME_TODAY_CONTEXT", "0");
    const { db, spy } = fixture(null);
    expect(await loadWorkOutcomePrompt(db, user, project1)).toBe("");
    expect(spy.from).not.toHaveBeenCalled();
    vi.stubEnv("WORK_OUTCOME_TODAY_CONTEXT", "1");
    expect(await loadWorkOutcomePrompt(db, user, project1)).toBe("");
    expect(spy.rpc).not.toHaveBeenCalled();
  });
  it("passes only exact user and project to the audited projection; changing project excludes prior outcome", async () => {
    vi.stubEnv("WORK_OUTCOME_LINEAGE", "1");
    vi.stubEnv("WORK_OUTCOME_TODAY_CONTEXT", "1");
    vi.stubEnv("WORK_OUTCOME_PILOT_USERS", user);
    const a = fixture(), b = fixture();
    const evidence = await loadWorkOutcomePrompt(a.db, user, project1);
    expect(evidence).toContain("No reply yet");
    expect(evidence).not.toContain("PRIVATE");
    expect(a.spy.rpc).toHaveBeenCalledWith("list_work_outcomes_for_today", { p_user: user, p_project: project1, p_snapshot: snapshot });
    expect(await loadWorkOutcomePrompt(b.db, user, project2)).toBe("");
  });
});

it("inserts the shared Work result once in each Today prompt path", async () => {
  const { readFile } = await import("node:fs/promises");
  const streams = await readFile("app/api/ai/today-action/stream/route.ts", "utf8");
  const json = await readFile("app/api/ai/today-action/route.ts", "utf8");
  const shared = await readFile("lib/todayPersonalisationContext.ts", "utf8");
  const block = workOutcomePrompt([{ day: "2026-12-11", kind: "no_reply" }]);
  const heading = block.split("\n")[0];
  const pattern = /\$\{(?:tctx\.)?personalisationCtx\.(?:factsBlock|workOutcomeBlock)(?: \?\? "")?\}/g;
  expect(shared).toMatch(/const workOutcomeBlock = testMode \? "" : await loadWorkOutcomePrompt\(supabase, userId, projectId\)/);
  expect(shared).toMatch(/const factsBlock = \[.*workOutcomeBlock\]/);
  for (const route of [streams, json]) {
    // Render only the real context insertions with controlled values; scope/load behavior is tested above.
    const fill = (input: string) => [...route.matchAll(pattern)].map(() => input).join("\n\n");
    expect(fill(block).split(heading).length - 1).toBe(1);
    expect(fill(block)).toContain("No reply yet");
    expect(fill("")).not.toContain(heading);
    expect(route).not.toMatch(/loadWorkOutcomePrompt\(/);
  }
});
