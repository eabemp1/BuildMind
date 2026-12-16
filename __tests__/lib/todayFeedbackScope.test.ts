import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildTodayPersonalisationContext } from "@/lib/todayPersonalisationContext";

const { rows, queries } = vi.hoisted(() => {
  const rows = [
    { user_id: "me", project_id: "project-b", reason: "no_users", task_text: "Message beta users", note: "No users for B", created_at: "2026-12-11" },
    { user_id: "me", project_id: null, reason: "no_users", task_text: "Message first users", note: "Legacy unassigned feedback", created_at: "2026-12-11" },
    { user_id: "other", project_id: "project-a", reason: "no_users", task_text: "Message beta users", note: "Other account", created_at: "2026-12-11" },
    { user_id: "me", project_id: "project-a", reason: "no_access", task_text: "Post to LinkedIn", note: "LinkedIn", created_at: "2026-12-11" },
  ];
  return { rows, queries: [] as { table: string; field: string; value: unknown }[] };
});

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from(table: string) {
      let data = table === "today_feedback" ? [...rows] : [];
      const chain = {
        select: () => chain, or: () => chain, neq: () => chain, gte: () => chain, order: () => chain, limit: () => chain,
        eq: (field: string, value: unknown) => {
          queries.push({ table, field, value });
          if (table === "today_feedback") data = data.filter(row => row[field as keyof typeof row] === value);
          return chain;
        },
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

describe("Today learns from the selected project only", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-11T12:00:00Z"));
    queries.length = 0;
  });
  afterEach(() => vi.useRealTimers());
  it("includes this founder's correction for this project, never another or an unassigned legacy correction", async () => {
    const ctx = await buildTodayPersonalisationContext("me", "project-a");
    expect(ctx.ledger?.facts.some(fact => fact.kind === "no_users")).toBe(false);
    expect(ctx.factsBlock).toMatch(/linkedin/i);
    expect(queries).toContainEqual({ table: "today_feedback", field: "project_id", value: "project-a" });
  });
});
