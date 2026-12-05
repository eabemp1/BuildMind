/**
 * The on-demand Morning Briefing must never replace a newer Today action, and must save under the founder's own local day.
 * All providers are stubs; data is synthetic. Assertions are on what is PERSISTED (cache row, briefing row, write count),
 * not just on the HTTP status.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { FakeDb } from "../helpers/fakeAdmin";

const UID = "0b328401-d620-482e-87b6-a2ad032d0001";
const A = "aaaaaaaa-0000-4000-8000-0000000000a1";
const B = "bbbbbbbb-0000-4000-8000-0000000000b2";
const SAME_WORDS = "Message three founders about how they pick what to drop";
const NEWER = "Call two customers who stopped booking";

const h = vi.hoisted(() => ({ db: null as unknown, gen: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "0b328401-d620-482e-87b6-a2ad032d0001" } }, error: null }) } }) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.db }));
vi.mock("@/app/api/ai/_utils", () => ({ hasAdminEnv: () => true }));
vi.mock("@/app/api/ai/_usageGate", () => ({ gateAIUsage: async () => null }));
vi.mock("@/lib/server/plan", () => ({ getEffectivePlan: async () => "builder", getFreshPlanForUser: async () => "builder" }));
vi.mock("@/lib/testMode", () => ({ loadTestMode: async () => false }));
vi.mock("@/lib/executionDebtGate", () => ({ checkExecutionDebtSuppression: async () => ({ suppressed: false }) }));
vi.mock("@/lib/learning", () => ({ recordActionShown: async () => undefined }));
vi.mock("@/lib/reflexion", () => ({ generateMorningBriefing: (...a: unknown[]) => h.gen(...a) }));

import { briefingActionKey } from "@/lib/briefingScope";
import { GET } from "@/app/api/morning-briefing/route";
import type { FakeDb as Db } from "../helpers/fakeAdmin";

const db = () => h.db as Db;
const NOW = new Date();
const UTC_DAY = NOW.toISOString().slice(0, 10);
const get = async (projectId: string, day = UTC_DAY) => {
  const r = await GET(new Request(`http://x/api/morning-briefing?dayKey=${day}&projectId=${projectId}&refresh=1`));
  return { status: r.status, body: await r.json() };
};
const cacheRow = () => db().rows("user_behavior_state").find((r) => r.key === "today_action_cache");
const todayValue = (projectId: string, action: string, date = UTC_DAY) => ({ date, projectId, stage: "Idea", data: { action, time: "30 min" }, generatedAt: new Date().toISOString(), source: "today-action" });
const saveTodayAction = (projectId: string, action: string, date = UTC_DAY) => {
  const row = cacheRow();
  if (row) { row.value = todayValue(projectId, action, date); row.updated_at = new Date(Date.now() + 5).toISOString(); }
  else db().rows("user_behavior_state").push({ user_id: UID, key: "today_action_cache", value: todayValue(projectId, action, date), updated_at: new Date().toISOString() });
};
/** Counts every write to the Today cache row, whoever makes it. */
let cacheWrites: Array<{ mode: string }>;
const spyOnCacheWrites = () => {
  cacheWrites = [];
  const d = db() as unknown as { from: (t: string) => Record<string, unknown> };
  const orig = d.from.bind(d);
  d.from = (t: string) => {
    const q = orig(t);
    if (t === "user_behavior_state") for (const m of ["insert", "update", "upsert", "delete"]) { const f = q[m] as (...a: unknown[]) => unknown; q[m] = (...a: unknown[]) => { cacheWrites.push({ mode: m }); return f.apply(q, a); }; }
    return q;
  };
};
/** Makes the next generation wait; returns the function that lets it finish. */
const pauseGeneration = (action = "Interview three people about their workarounds") => {
  let release: () => void = () => undefined;
  h.gen.mockImplementationOnce(() => new Promise((res) => { release = () => res({ win: "", risk: "RISK WRITTEN FOR THE OLD ACTION", action, gaps: [{ question: "GAP FOR THE OLD ACTION" }] }); }));
  return () => release();
};
const waitForModel = (n: number) => vi.waitFor(() => expect(h.gen.mock.calls.length).toBeGreaterThan(n));

beforeEach(() => {
  h.gen.mockReset();
  h.gen.mockImplementation(async (ctx: { fixedAction?: string }) => ({ win: "", risk: "Nobody has said they would pay.", action: ctx.fixedAction ?? "Interview three people about their workarounds", gaps: [] }));
  h.db = new FakeDb({
    projects: [
      { id: A, user_id: UID, name: "Project A", startup_stage: "Idea", updated_at: new Date().toISOString() },
      { id: B, user_id: UID, name: "Project B", startup_stage: "Idea", updated_at: new Date(Date.now() - 60000).toISOString() },
    ],
    founder_context: [{ user_id: UID, current_stage: "Idea" }],
    morning_briefings: [],
    user_behavior_state: [],
  });
});
afterEach(() => { vi.useRealTimers(); });

describe("Briefing vs a newer Today action", () => {
  it("Today saves a task for A while the briefing is generating: the task stays, nothing is written, and the old RISK/GAPS are not presented", async () => {
    spyOnCacheWrites();
    const release = pauseGeneration();
    const calls0 = h.gen.mock.calls.length;
    const request = get(A);
    await waitForModel(calls0);
    saveTodayAction(A, NEWER); // the founder's ordinary Today task, saved during generation
    const before = JSON.stringify(cacheRow());
    const writesBefore = cacheWrites.length;
    release();
    const r = await request;
    expect(r.status).toBe(200);
    expect(r.body.stale).toBe(true);
    expect(r.body.reason).toBe("task_changed");
    expect(r.body.data).toBeNull();
    expect(JSON.stringify(r.body)).not.toContain("RISK WRITTEN FOR THE OLD ACTION");
    expect(cacheWrites.length).toBe(writesBefore); // the briefing made zero writes to Today's cache
    expect(JSON.stringify(cacheRow())).toBe(before);
    expect((cacheRow()!.value as { data: { action: string } }).data.action).toBe(NEWER);
    // The abandoned briefing was not saved, and a later ordinary read writes one around Today's newer action, not the old one.
    expect(db().rows("morning_briefings")).toHaveLength(0);
    const again = await GET(new Request(`http://x/api/morning-briefing?dayKey=${UTC_DAY}&projectId=${A}`));
    const body = await again.json();
    expect(body.data.action).toBe(NEWER);
    expect(JSON.stringify(body)).not.toContain("RISK WRITTEN FOR THE OLD ACTION");
    expect(cacheWrites.length).toBe(writesBefore);
  });

  it.each([
    ["no Today cache row at all (insert-if-absent loses)", false],
    ["a cache row from another day (the conditional update loses)", true],
  ])("Today wins in the last moment before the database write, with %s: Today's action stays", async (_n, rowExists) => {
    if (rowExists) saveTodayAction(A, "Yesterday's task", "2000-01-01");
    const writeNewer = (d: Db) => {
      const row = d.rows("user_behavior_state").find((r) => r.key === "today_action_cache");
      if (row) { row.value = todayValue(A, NEWER); row.updated_at = new Date(Date.now() + 5).toISOString(); }
      else d.rows("user_behavior_state").push({ user_id: UID, key: "today_action_cache", value: todayValue(A, NEWER), updated_at: new Date().toISOString() });
    };
    // Fires after the briefing's last check and just before its own write.
    if (rowExists) db().beforeUpdate = { table: "user_behavior_state", run: writeNewer };
    else db().beforeInsert = { table: "user_behavior_state", run: writeNewer };
    const r = await get(A);
    expect(r.body.stale).toBe(true);
    expect(r.body.data).toBeNull();
    expect((cacheRow()!.value as { data: { action: string }; projectId: string }).data.action).toBe(NEWER);
    expect(db().rows("user_behavior_state")).toHaveLength(1);
  });

  it("empty state: with no Today task the briefing may create the initial action, once, under the founder's day", async () => {
    spyOnCacheWrites();
    const r = await get(A);
    expect(r.body.data.action).toBe("Interview three people about their workarounds");
    expect(cacheWrites).toHaveLength(1);
    const v = cacheRow()!.value as { projectId: string; date: string; data: { action: string } };
    expect(v).toMatchObject({ projectId: A, date: UTC_DAY });
    expect(v.data.action).toBe("Interview three people about their workarounds");
  });

  it("already-existing action: the briefing is written around it and makes no cache write", async () => {
    saveTodayAction(A, NEWER);
    spyOnCacheWrites();
    const r = await get(A);
    expect(h.gen.mock.calls.at(-1)![0].fixedAction).toBe(NEWER);
    expect(r.body.data.action).toBe(NEWER);
    expect(cacheWrites).toHaveLength(0);
    expect((cacheRow()!.value as { data: { action: string } }).data.action).toBe(NEWER);
  });

  it("already-existing action that changes while the briefing generates: stale, Today's newer action stays, no write", async () => {
    saveTodayAction(A, NEWER);
    spyOnCacheWrites();
    const release = pauseGeneration(NEWER);
    const calls0 = h.gen.mock.calls.length;
    const request = get(A);
    await waitForModel(calls0);
    saveTodayAction(A, "Ask five tutors what they pay today"); // Today moved on again
    const writesBefore = cacheWrites.length;
    release();
    const r = await request;
    expect(r.body.stale).toBe(true);
    expect(cacheWrites.length).toBe(writesBefore);
    expect((cacheRow()!.value as { data: { action: string } }).data.action).toBe("Ask five tutors what they pay today");
  });
});

describe("Briefing and the founder's local day", () => {
  it("near UTC midnight, with the founder already on the next day: the Today cache AND the briefing record use the founder's day", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-05T23:30:00Z"));
    const r = await get(A, "2026-12-06");
    expect(r.body.data.dayKey).toBe("2026-12-06");
    expect((cacheRow()!.value as { date: string }).date).toBe("2026-12-06");
    const row = db().rows("morning_briefings")[0];
    expect((row.raw_context as { dayKey: string }).dayKey).toBe("2026-12-06");
    // The same action is then Today's action for that day.
    const again = await GET(new Request(`http://x/api/morning-briefing?dayKey=2026-12-06&projectId=${A}`));
    expect((await again.json()).cached).toBe(true);
    expect(h.gen).toHaveBeenCalledTimes(1);
  });

  it("a day key more than a day from the server's date, or malformed, is not trusted: the UTC day is used everywhere", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-05T10:00:00Z"));
    for (const bad of ["2026-12-09", "2099-01-01", "not-a-day"]) {
      db().tables.user_behavior_state = [];
      db().tables.morning_briefings = [];
      const r = await get(A, bad);
      expect(r.body.data.dayKey).toBe("2026-12-05");
      expect((cacheRow()!.value as { date: string }).date).toBe("2026-12-05");
      expect((db().rows("morning_briefings")[0].raw_context as { dayKey: string }).dayKey).toBe("2026-12-05");
    }
  });
});

describe("Two projects, identical task wording", () => {
  it("A's briefing never replaces B's Today action and B's risk/gaps never reach A", async () => {
    // B holds the same wording as Today's task for the day, with its own briefing.
    saveTodayAction(B, SAME_WORDS);
    db().rows("morning_briefings").push({ user_id: UID, win: "", risk: "B-ONLY RISK", action: SAME_WORDS, created_at: new Date().toISOString(), raw_context: { gaps: [{ question: "B-ONLY GAP" }], stage: "Idea", projectId: B, dayKey: UTC_DAY, actionKey: briefingActionKey(B, UTC_DAY, SAME_WORDS) } });
    spyOnCacheWrites();
    h.gen.mockImplementation(async () => ({ win: "", risk: "A risk about its own task", action: SAME_WORDS, gaps: [] }));
    const r = await get(A);
    const text = JSON.stringify(r.body);
    expect(text).not.toContain("B-ONLY");
    expect(r.body.data.projectId).toBe(A);
    expect(cacheWrites).toHaveLength(0); // B's row is left alone
    expect((cacheRow()!.value as { projectId: string }).projectId).toBe(B);
    // B's briefing is still B's.
    const b = await GET(new Request(`http://x/api/morning-briefing?dayKey=${UTC_DAY}&projectId=${B}`));
    expect((await b.json()).data.risk).toBe("B-ONLY RISK");
  });
});
