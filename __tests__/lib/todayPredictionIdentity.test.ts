import { beforeEach, describe, expect, it, vi } from "vitest";
import { adoptPredictionAsShown } from "@/lib/learning";

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[] }));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      if (table !== "reflexion_learning_log") throw new Error("unexpected table");
      const filters: Array<[string, unknown]> = [];
      let patch: Row;
      const query = {
        update: (value: Row) => { patch = value; return query; },
        eq: (column: string, value: unknown) => { filters.push([column, value]); return query; },
        is: (column: string, value: unknown) => { filters.push([column, value]); return query; },
        select: async () => {
          const updated = db.rows.filter((row) => filters.every(([column, value]) => row[column] === value));
          for (const row of updated) Object.assign(row, patch);
          return { data: updated.map(({ id }) => ({ id })), error: null };
        },
      };
      return query;
    },
  }),
}));

const candidate = {
  id: "prediction-1", user_id: "founder", project_id: "project-a",
  action_shown: "Interview two workshop owners",
  candidate_id: "customer-interview", predicted_evidence: "Two interview notes",
  prediction_source: "founder_intelligence", outcome: "pending",
};
const shown = {
  recommendationId: "prediction-1", userId: "founder", projectId: "project-a",
  sessionId: "session", stage: "Validation", actionShown: candidate.action_shown,
};

describe("Today prediction identity", () => {
  beforeEach(() => { db.rows = [{ ...candidate }]; });

  it("leaves a different candidate untouched when composition replaces the action", async () => {
    expect(await adoptPredictionAsShown({ ...shown, actionShown: "Fix the signup form" })).toBeNull();
    expect(db.rows).toEqual([candidate]);
  });

  it("cannot adopt an otherwise identical prediction belonging to another project", async () => {
    expect(await adoptPredictionAsShown({ ...shown, projectId: "project-b" })).toBeNull();
    expect(db.rows).toEqual([candidate]);
  });

  it("adopts an exact match without rewriting its identity or evidence", async () => {
    expect(await adoptPredictionAsShown(shown)).toBe("prediction-1");
    expect(db.rows[0]).toMatchObject({ ...candidate, session_id: "session" });
  });

  it("supports an exact match where both project values are absent", async () => {
    db.rows[0].project_id = null;
    expect(await adoptPredictionAsShown({ ...shown, projectId: null })).toBe("prediction-1");
  });
});
