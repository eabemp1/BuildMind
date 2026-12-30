import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

type Row = Record<string, unknown>;
const fixture = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  users: [] as Row[],
  failTable: null as string | null,
  missingCount: null as string | null,
  countDrift: null as string | null,
  duplicatePage: null as string | null,
  cap: 1000,
  authCap: 1000,
  authFailPage: 0,
  authTotal: null as number | null,
  authRepeat: false,
  reads: [] as { table: string; from: number; to: number }[],
  authPages: [] as number[],
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => ({
      select: (columns: string, opts: { count: string }) => {
        if (opts?.count !== "exact" || !columns.split(",").includes("id")) throw Error("missing exact count or identity");
        return {
          order: (key: string, opts: { ascending: boolean }) => {
            if (key !== "id" || !opts.ascending) throw Error("unstable order");
            return {
              range: async (from: number, to: number) => {
                fixture.reads.push({ table, from, to });
                const all = fixture.tables[table] ?? [];
                const start = fixture.duplicatePage === table && from > 0 ? 0 : from;
                const data = all.slice(start, start + Math.min(to - from + 1, fixture.cap));
                const count = fixture.missingCount === table ? null : all.length + (fixture.countDrift === table && from > 0 ? 1 : 0);
                return { data, count, error: fixture.failTable === table ? { message: "simulated private database details" } : null };
              },
            };
          },
        };
      },
    }),
    auth: { admin: { listUsers: async ({ page, perPage }: { page: number; perPage: number }) => {
      fixture.authPages.push(page);
      const cap = Math.min(perPage, fixture.authCap);
      const start = fixture.authRepeat ? 0 : (page - 1) * cap;
      return {
        data: { users: fixture.users.slice(start, start + cap), total: fixture.authTotal ?? 0 },
        error: fixture.authFailPage === page ? { message: "simulated auth failure" } : null,
      };
    } } },
  }),
}));

import { getGrowthMetrics, GROWTH_METRICS_UNAVAILABLE } from "@/lib/server/growthMetrics";

const NOW = new Date("2026-12-30T09:00:00Z");
const at = NOW.toISOString();
const metric = (data: Awaited<ReturnType<typeof getGrowthMetrics>>, key: string) => data.summary.find(m => m.key === key);
beforeEach(() => {
  fixture.tables = {};
  fixture.users = [];
  fixture.failTable = null;
  fixture.missingCount = null;
  fixture.countDrift = null;
  fixture.duplicatePage = null;
  fixture.cap = 1000;
  fixture.authCap = 1000;
  fixture.authFailPage = 0;
  fixture.authTotal = null;
  fixture.authRepeat = false;
  fixture.reads = [];
  fixture.authPages = [];
});

describe("truthful growth metrics", () => {
  it("never sums a task, matched reflection and learning row as three unique completions or treats partial/learned as completed", async () => {
    fixture.users = [{ id: "founder", created_at: at, user_metadata: { plan: "builder" } }];
    fixture.tables.projects = [{ id: "project", user_id: "founder", created_at: at }];
    fixture.tables.milestones = [{ id: "milestone", project_id: "project" }];
    fixture.tables.tasks = [{ id: "task", milestone_id: "milestone", is_completed: true, updated_at: at }];
    // They could all describe the same real-world action; legacy records cannot
    // prove linkage. Repeated learning rows could describe a retry of it.
    fixture.tables.reflections = [
      { id: "reflection", user_id: "founder", outcome: "completed", created_at: at },
      { id: "learned-reflection", user_id: "founder", outcome: "learned", created_at: at },
      { id: "partial-reflection", user_id: "founder", outcome: "partial", created_at: at },
    ];
    fixture.tables.reflexion_learning_log = [
      { id: "learning", user_id: "founder", outcome: "completed", outcome_recorded_at: at },
      { id: "retry-learning", user_id: "founder", outcome: "completed", outcome_recorded_at: at },
      { id: "partial-learning", user_id: "founder", outcome: "partial", outcome_recorded_at: at },
      { id: "pending-learning", user_id: "founder", outcome: "pending", created_at: at },
    ];
    fixture.tables.subscriptions = [{ id: "subscription", user_id: "founder", plan: "builder" }];
    const data = await getGrowthMetrics(NOW);
    expect(data.executionBehavior).toMatchObject({ totalTasks: 1, completedTasks: 1, completedReflexionActions: 2, partialReflexionActions: 1, resolvedReflexionActions: 3, foundersWithThreeCompletedActions: null, averageCompletedActionsPerActivatedFounder: null });
    expect(data.conversion).toEqual({ activatedUsers: null, paidActivatedUsers: null });
    expect(metric(data, "activated_to_paid")).toMatchObject({ value: null, status: "no_data" });
    expect(data.acquisition).toMatchObject({ registeredAccountsToday: 1, genuineNewUsersToday: null, firstVerifiedLivePayersThisWeek: null, builderSubscriptionAccounts: 1 });
    expect(data.weeklyActive.founders).toBe(1);
    expect(metric(data, "execution_behavior")).toMatchObject({ value: 100, status: "no_data" }); // diagnostic row ratio, not verified target progress
  });

  it("does not treat editable Builder metadata, webhook claim or canonical Builder record as a verified payment", async () => {
    fixture.users = [{ id: "metadata-only", created_at: at, user_metadata: { plan: "builder" } }, { id: "subscription", created_at: at }];
    fixture.tables.profiles = [{ id: "metadata-only", plan: "builder" }];
    fixture.tables.processed_webhooks = [{ id: "claim", event_name: "charge.success", user_id: "metadata-only" }];
    fixture.tables.subscriptions = [{ id: "sub", user_id: "subscription", plan: "builder", status: "canceled" }];
    const data = await getGrowthMetrics(NOW);
    expect(data.acquisition.builderSubscriptionAccounts).toBe(1);
    expect(data.acquisition.firstVerifiedLivePayersThisWeek).toBeNull();
    expect(data.conversion.paidActivatedUsers).toBeNull();
    expect(fixture.reads.some(x => ["profiles", "processed_webhooks"].includes(x.table))).toBe(false);
  });

  it("keeps real zeros for complete empty sources, but targets requiring evidence remain unknown", async () => {
    const data = await getGrowthMetrics(NOW);
    expect(data.weeklyActive.founders).toBe(0);
    expect(data.executionBehavior.completedTasks).toBe(0);
    expect(data.acquisition.registeredAccountsToday).toBe(0);
    expect(data.acquisition.genuineNewUsersToday).toBeNull();
    expect(metric(data, "first_live_payers_this_week")).toMatchObject({ value: null, target: 2, status: "no_data" });
    expect(data.acquisition.dayStart).toBe("2026-12-30T00:00:00.000Z");
    expect(data.acquisition.weekStart).toBe("2026-12-28T00:00:00.000Z");
  });

  it("uses the Ghana calendar window, excludes immature D30 cohorts and excludes unacted AI generation/automatic update as activity", async () => {
    const old = new Date(NOW.getTime() - 40 * 86400000).toISOString();
    const immature = new Date(NOW.getTime() - 32 * 86400000).toISOString();
    fixture.users = [
      { id: "today", created_at: "2026-12-30T00:00:00Z" },
      { id: "yesterday", created_at: "2026-12-29T23:59:59Z" },
      { id: "future", created_at: "2026-12-30T12:00:00Z" },
      { id: "old", created_at: old },
      { id: "immature", created_at: immature },
    ];
    fixture.tables.founder_context = [{ id: "context", user_id: "today", updated_at: at }];
    fixture.tables.reflexion_learning_log = [{ id: "shown", user_id: "yesterday", outcome: "pending", created_at: at }, { id: "ignored", user_id: "immature", outcome: "ignored", outcome_recorded_at: at }];
    fixture.tables.reflections = [{ id: "ref", user_id: "old", outcome: "learned", created_at: new Date(NOW.getTime() - 5 * 86400000).toISOString() }];
    const data = await getGrowthMetrics(NOW);
    expect(data.acquisition.registeredAccountsToday).toBe(1);
    expect(data.cohorts.d30).toMatchObject({ cohortSize: 1, retained: 1 });
    expect(data.weeklyActive.founders).toBe(1);
  });

  it("paginates exact table counts and auth even when the server returns a short capped page", async () => {
    fixture.cap = 2;
    fixture.authCap = 2;
    fixture.users = Array.from({ length: 5 }, (_, i) => ({ id: "user-" + i, created_at: at }));
    fixture.tables.tasks = Array.from({ length: 5 }, (_, i) => ({ id: "task-" + i, is_completed: true }));
    const data = await getGrowthMetrics(NOW);
    expect(data.acquisition.registeredAccountsToday).toBe(5);
    expect(data.executionBehavior.completedTasks).toBe(5);
    expect(fixture.reads.filter(r => r.table === "tasks").map(r => r.from)).toEqual([0, 2, 4]);
    expect(fixture.authPages).toEqual([1, 2, 3, 4]);
  });

  it.each(["failTable", "missingCount", "countDrift", "duplicatePage"] as const)("fails closed on a table read integrity issue: %s", async (kind) => {
    fixture.cap = 1;
    fixture.tables.tasks = [{ id: "t1" }, { id: "t2" }];
    fixture[kind] = "tasks";
    await expect(getGrowthMetrics(NOW)).rejects.toThrow(GROWTH_METRICS_UNAVAILABLE);
  });

  it("fails closed on auth failure after a nonempty page, mismatched total, repeated pages and capped scan", async () => {
    fixture.authCap = 1;
    fixture.users = [{ id: "u1", created_at: at }, { id: "u2", created_at: at }];
    fixture.authFailPage = 2;
    await expect(getGrowthMetrics(NOW)).rejects.toThrow(GROWTH_METRICS_UNAVAILABLE);
    fixture.authFailPage = 0;
    fixture.authTotal = 3;
    await expect(getGrowthMetrics(NOW)).rejects.toThrow(GROWTH_METRICS_UNAVAILABLE);
    fixture.authTotal = null;
    fixture.authRepeat = true;
    await expect(getGrowthMetrics(NOW)).rejects.toThrow(GROWTH_METRICS_UNAVAILABLE);
    fixture.authRepeat = false;
    fixture.users = Array.from({ length: 12 }, (_, i) => ({ id: "u" + i, created_at: at }));
    await expect(getGrowthMetrics(NOW)).rejects.toThrow(GROWTH_METRICS_UNAVAILABLE);
  });

  it("does not silently exclude an auth account with a missing creation date", async () => {
    fixture.users = [{ id: "malformed", created_at: null }];
    await expect(getGrowthMetrics(NOW)).rejects.toThrow(GROWTH_METRICS_UNAVAILABLE);
  });

  it("fails closed when an exact count exceeds the bounded table scan", async () => {
    fixture.tables.tasks = Array.from({ length: 10001 }, (_, i) => ({ id: "t" + i }));
    await expect(getGrowthMetrics(NOW)).rejects.toThrow(GROWTH_METRICS_UNAVAILABLE);
  });

  it("keeps the admin UI clear of prior stale values and misleading paid/activation cards", () => {
    const source = readFileSync("app/admin/page.tsx", "utf8").split("function GrowthTab()")[1].split("// SECTION: PROOF")[0];
    expect(source).toContain('setLoading(true); setError(""); setData(null);');
    expect(source).toContain("No counts are shown until the source is available.");
    expect(source).toContain("Builder subscription markers");
    expect(source).not.toContain("data.conversion.paidActivatedUsers");
    expect(source).not.toContain("data.executionBehavior.foundersWithThreeCompletedActions");
    expect(source).toContain('m.value === null ? "Unavailable"');
  });
});
