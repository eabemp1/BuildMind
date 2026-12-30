import { beforeEach, describe, expect, it, vi } from "vitest";

const project = "11111111-1111-4111-8111-111111111111";
const linked = "22222222-2222-4222-8222-222222222222";
const newer = "33333333-3333-4333-8333-333333333333";
const today = new Date().toISOString().slice(0, 10);

const fixture = vi.hoisted(() => ({
  writes: [] as Array<{ table: string; values: Record<string, unknown> }>,
  action: vi.fn(async (_input: unknown) => true),
  shownTitle: "Write to one founder",
  currentRow: "",
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "founder" } }, error: null }) } }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const filters = new Map<string, unknown>();
      const q = {
        select: () => q, is: () => q, eq: (key: string, value: unknown) => { filters.set(key, value); return q; }, gte: () => q, not: () => q, order: () => q, limit: () => q,
        maybeSingle: async () => ({
          data: table === "reflexion_learning_log" && (!filters.has("action_shown") || filters.get("action_shown") === fixture.shownTitle)
            ? { id: filters.get("id"), lifecycle_events: [] }
            : table === "user_behavior_state" && filters.get("key") === "today_action_cache"
              ? { value: { projectId: project, date: today, data: { action: fixture.shownTitle, log_row_id: fixture.currentRow, intelligence: { recommendation_id: fixture.currentRow } } } }
              : null,
          error: null,
        }),
        upsert: async () => ({ error: null }),
        update: (values: Record<string, unknown>) => { fixture.writes.push({ table, values }); return q; },
        insert: async (values: Record<string, unknown>) => { fixture.writes.push({ table, values }); return { error: null }; },
        then: (resolve: (result: { data: unknown[]; error: null }) => unknown) => Promise.resolve(resolve({ data: [], error: null })),
      };
      return q;
    },
    rpc: (name: string, args: Record<string, unknown>) => ({ single: async () => {
      const score = { momentum: 8, streak: 0, xp: 0, xp_earned: 0, consecutive: 0 };
      return { data: name === "complete_today_checkin_with_binding" ? { replayed: false, receipt: score, bound_recommendation_id: fixture.shownTitle === args.p_task_title && fixture.currentRow === args.p_recommendation_id ? fixture.currentRow : null } : score, error: null };
    } }),
  }),
}));
vi.mock("@/lib/learning", () => ({ recordActionOutcome: fixture.action, markIgnoredAfter24h: async () => {} }));
vi.mock("@/lib/server/activityLog", () => ({ recordActivity: async () => {} }));
vi.mock("@/lib/server/stageTransition", () => ({ evaluateAndCacheStageTransition: async () => {} }));
vi.mock("@/lib/founderCognition", () => ({ invalidateCognitionCache: () => {} }));

import { POST } from "@/app/api/founder-context/task-complete/route";

async function send(outcome: string, log_row_id?: string) {
  const response = await POST(new Request("https://example.com/api/founder-context/task-complete", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ taskTitle: "Write to one founder", outcome, projectId: project, log_row_id,
      ...(log_row_id ? { dayKey: today, operationId: "44444444-4444-4444-8444-444444444444", recommendation_id: log_row_id } : {}) }),
  }));
  expect(response.status).toBe(200);
}

describe("Today operational outcome records", () => {
  beforeEach(() => { fixture.writes = []; fixture.action.mockClear(); fixture.shownTitle = "Write to one founder"; fixture.currentRow = linked; });

  it.each([
    ["partial", "started"], ["learned", "started"], ["abandoned", "abandoned"],
  ])("does not promote %s to a completion in action_logs", async (outcome, event) => {
    await send(outcome);
    expect(fixture.writes.find((write) => write.table === "action_logs")?.values.outcome).toBe("partial");
    expect(fixture.writes.find((write) => write.table === "reflexion_learning_log")?.values).toMatchObject({
      outcome: "partial", lifecycle_events: [{ type: event }],
    });
  });

  it("keeps a linked blocked action partial and appends a blocked event", async () => {
    await send("blocked", linked);
    expect(fixture.action).toHaveBeenCalledWith(expect.objectContaining({ logRowId: linked, outcome: "partial" }));
    expect(fixture.writes).toContainEqual(expect.objectContaining({
      table: "reflexion_learning_log",
      values: expect.objectContaining({
        outcome: "partial", blocked_at: expect.any(String), blocked_reason: null,
        lifecycle_events: [expect.objectContaining({ type: "blocked" })],
      }),
    }));
  });
  it("records progress without writing an old learning row for a different displayed action", async () => {
    fixture.shownTitle = "Old action from another tab";
    await send("completed", linked);
    expect(fixture.action).not.toHaveBeenCalled();
    expect(fixture.writes).toContainEqual(expect.objectContaining({
      table: "reflexion_learning_log",
      values: expect.objectContaining({ action_shown: "Write to one founder" }),
    }));
  });

  it("does not claim an earlier instance when the current cached action repeats the same title", async () => {
    fixture.currentRow = newer;
    await send("completed", linked);
    expect(fixture.action).not.toHaveBeenCalled();
  });

});
