import { afterEach, describe, expect, it, vi } from "vitest";
import { getWeeklyReportMetrics } from "@/lib/data/reports";

type Row = Record<string, string | number>;
const fx = vi.hoisted(() => ({
  rows: {} as Record<string, Row[]>,
  cutoffs: [] as Array<[string, string, string]>,
}));

vi.mock("@/lib/data/projects", () => ({
  getCurrentUser: async () => ({ id: "founder" }),
  getProjectSummaries: async () => [{ id: "project", startup_stage: "MVP" }],
}));
vi.mock("@/lib/scoring", () => ({ computeStartupScore: () => 70 }));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    from: (table: string) => {
      let rows = fx.rows[table] ?? [];
      const query = {
        select: () => query,
        eq: () => query,
        order: () => query,
        limit: () => query,
        gte: (field: string, value: string) => {
          fx.cutoffs.push([table, field, value]);
          rows = rows.filter((row) => Date.parse(String(row[field])) >= Date.parse(value));
          return query;
        },
        then: (resolve: (result: { data: Row[] }) => unknown) => resolve({ data: rows }),
      };
      return query;
    },
  }),
}));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("weekly progress windows keep their UTC Monday boundaries across DST", () => {
  it.each([
    ["2025-03-10T18:00:00.000Z", "2025-03-03", "2025-02-10"],
    ["2025-11-03T18:00:00.000Z", "2025-10-27", "2025-10-06"],
  ])("preserves the report cutoffs at %s", async (now, previous, fourWeeksAgo) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(now));
    vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }));
    const previousStart = previous + "T00:00:00.000Z";
    const tooOld = new Date(Date.parse(previousStart) - 1).toISOString();
    fx.cutoffs = [];
    fx.rows = {
      score_history: [
        { score: 45, recorded_at: previousStart },
        { score: 99, recorded_at: tooOld },
      ],
      reflexion_learning_log: [
        { outcome: "completed", outcome_recorded_at: previousStart, session_id: "today_action_real" },
        { outcome: "blocked", outcome_recorded_at: tooOld, session_id: "today_action_earlier" },
      ],
    };

    const report = await getWeeklyReportMetrics("project");
    expect(report).toMatchObject({
      previousScore: 45,
      tasksCompletedPreviousWeek: 1,
      previous_intention_vs_execution_rate: 100,
    });
    expect(fx.cutoffs).toContainEqual(["reflexion_learning_log", "outcome_recorded_at", previousStart]);
    expect(fx.cutoffs).toContainEqual(["reflections", "created_at", fourWeeksAgo + "T00:00:00.000Z"]);
  });
});
