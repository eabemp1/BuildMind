import { describe, it, expect, vi, beforeEach } from "vitest";
import { FakeDb } from "../helpers/fakeAdmin";

const UID = "0b328401-d620-482e-87b6-a2ad032cd683";
const TUTOR = "aaaaaaaa-0000-4000-8000-000000000001";
const BIKE = "bbbbbbbb-0000-4000-8000-000000000002";
const TODAY = new Date().toISOString().slice(0, 10);

const h = vi.hoisted(() => ({ db: null as unknown, gen: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "0b328401-d620-482e-87b6-a2ad032cd683" } }, error: null }) } }) }));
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
const get = async (projectId?: string, extra = "") => {
  const r = await GET(new Request(`http://x/api/morning-briefing?dayKey=${TODAY}${projectId ? `&projectId=${projectId}` : ""}${extra}`));
  return { status: r.status, body: await r.json() };
};
const at = (m: number) => new Date(Date.now() - m * 60000).toISOString();

const TUTOR_BRIEFING = { user_id: UID, win: "Three tutors tried it.", risk: "No tutors returned", action: "Email the three tutors", created_at: at(120), raw_context: { gaps: [{ question: "You are at Launch and have not asked why they left." }], stage: "Launch", projectId: TUTOR, dayKey: TODAY, actionKey: briefingActionKey(TUTOR, TODAY, "Email the three tutors") } };

beforeEach(() => {
  h.gen.mockReset();
  h.gen.mockImplementation(async (ctx: { stage: string; fixedAction?: string }) => ({ win: "", risk: `Nobody has said they would pay (${ctx.stage}).`, action: ctx.fixedAction ?? "Interview three people about their workarounds", gaps: [] }));
  h.db = new FakeDb({
    projects: [
      { id: TUTOR, user_id: UID, name: "Tutor booking", startup_stage: "Launch", updated_at: at(10) },
      { id: BIKE, user_id: UID, name: "Fictional QueuePilot QA", startup_stage: "Idea", updated_at: at(60) },
    ],
    founder_context: [{ user_id: UID, current_stage: "Launch" }],
    morning_briefings: [TUTOR_BRIEFING],
  });
});

describe("GET /api/morning-briefing is scoped to the project", () => {
  it("shows the tutor briefing for the tutor project", async () => {
    const r = await get(TUTOR);
    expect(r.body.cached).toBe(true);
    expect(r.body.data.risk).toBe("No tutors returned");
    expect(r.body.data.projectId).toBe(TUTOR);
    expect(h.gen).not.toHaveBeenCalled();
  });

  it("switching to QueuePilot never shows the tutor risk or the Launch gap, and writes an Idea-stage briefing for it", async () => {
    const r = await get(BIKE);
    const text = JSON.stringify(r.body.data);
    expect(text).not.toContain("No tutors returned");
    expect(text).not.toContain("Launch");
    expect(r.body.data.projectId).toBe(BIKE);
    // The stage handed to the generator is the project's own, not the account-wide Launch.
    expect(h.gen.mock.calls[0][0].stage).toBe("Idea");
    expect(h.gen.mock.calls[0][0].projectId).toBe(BIKE);
    const stored = db().rows("morning_briefings").find((b) => (b.raw_context as { projectId?: string }).projectId === BIKE);
    expect((stored?.raw_context as { stage?: string }).stage).toBe("Idea");
  });

  it("holds after returning to the tutor project and after a reload (same answers, no regeneration)", async () => {
    await get(BIKE); h.gen.mockClear();
    const tutor = await get(TUTOR);
    const bike = await get(BIKE);
    expect(tutor.body.data.risk).toBe("No tutors returned");
    expect(bike.body.data.risk).toContain("Idea");
    expect(bike.body.data.risk).not.toContain("tutors");
    expect(h.gen).not.toHaveBeenCalled();
  });

  it("a stale briefing (no project recorded) is not trusted for any project", async () => {
    h.db = new FakeDb({
      projects: [{ id: BIKE, user_id: UID, name: "Fictional QueuePilot QA", startup_stage: "Idea", updated_at: at(1) }],
      morning_briefings: [{ ...TUTOR_BRIEFING, raw_context: { gaps: [], stage: "Launch" } }],
    });
    const r = await get(BIKE);
    expect(r.body.cached).not.toBe(true);
    expect(r.body.data.risk).not.toContain("No tutors returned");
    expect(h.gen).toHaveBeenCalledTimes(1);
  });

  it("with no briefing and generation blocked, returns no briefing instead of another project's", async () => {
    h.gen.mockRejectedValue(new Error("model down"));
    const r = await get(BIKE);
    expect(JSON.stringify(r.body)).not.toContain("No tutors returned");
    expect(r.body.data?.projectId ?? BIKE).toBe(BIKE);
  });

  it("refuses a project that is not this user's", async () => {
    const r = await get("cccccccc-0000-4000-8000-000000000003");
    expect(r.status).toBe(404);
    expect(JSON.stringify(r.body)).not.toContain("No tutors returned");
  });

  it("another project's Today task neither replaces NOW nor marks the tutor briefing stale", async () => {
    await db().from("user_behavior_state").insert({ user_id: UID, key: "today_action_cache", updated_at: at(0), value: { date: TODAY, projectId: BIKE, data: { action: "Interview three people about their current workarounds" } } });
    const tutor = await get(TUTOR);
    expect(tutor.body.stale).toBeUndefined();
    expect(tutor.body.data.action).toBe("Email the three tutors");
  });

  it("when Today's task for this project differs from the one the briefing was written for, it is stale: no mixed NOW, RISK and GAP", async () => {
    await db().from("user_behavior_state").insert({ user_id: UID, key: "today_action_cache", updated_at: at(0), value: { date: TODAY, projectId: TUTOR, data: { action: "Call one tutor who stopped booking" } } });
    const r = await get(TUTOR);
    expect(r.body.stale).toBe(true);
    expect(r.body.reason).toBe("task_changed");
    expect(r.body.data).toBeNull();
    expect(JSON.stringify(r.body)).not.toContain("No tutors returned");
  });

  it("a refresh writes a briefing around Today's task and reports that task unchanged", async () => {
    const task = "Call one tutor who stopped booking";
    await db().from("user_behavior_state").insert({ user_id: UID, key: "today_action_cache", updated_at: at(0), value: { date: TODAY, projectId: TUTOR, data: { action: task } } });
    const r = await get(TUTOR, "&refresh=1");
    expect(h.gen.mock.calls[0][0].fixedAction).toBe(task);
    expect(r.body.stale).toBeUndefined();
    // Reading again is consistent: no longer stale, nothing regenerated.
    h.gen.mockClear();
    const again = await get(TUTOR);
    expect(again.body.stale).toBeUndefined();
    expect(h.gen).not.toHaveBeenCalled();
  });

  it("a briefing from another local day is not shown as today's", async () => {
    const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    const r = await GET(new Request(`http://x/api/morning-briefing?dayKey=${tomorrow}&projectId=${TUTOR}`));
    expect(r.status).toBe(200);
    expect(h.gen).toHaveBeenCalledTimes(1);
  });

  it("a day key outside one day of the server's date, or malformed, is not trusted: it is read as the server's day", async () => {
    for (const bad of ["2099-01-02", "2026-13-45x", "yesterday"]) {
      h.gen.mockClear();
      const r = await GET(new Request(`http://x/api/morning-briefing?dayKey=${bad}&projectId=${TUTOR}`));
      expect((await r.json()).data.dayKey).toBe(TODAY);
      expect(h.gen).not.toHaveBeenCalled(); // the briefing already saved for today's (server) day is served
    }
  });

  it("generating a briefing keeps the QueuePilot task Today already holds", async () => {
    const cached = { date: TODAY, projectId: BIKE, data: { action: "Interview three people about their current workarounds", time: "30 min" } };
    await db().from("user_behavior_state").insert({ user_id: UID, key: "today_action_cache", value: cached, updated_at: at(5) });
    await get(BIKE);
    const row = db().rows("user_behavior_state").find((r) => r.key === "today_action_cache");
    expect(row?.value).toEqual(cached);
  });

  it("another account never sees this account's briefing, and gets its own project check", async () => {
    const OTHER = "22222222-2222-4222-8222-222222222222";
    vi.doMock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: OTHER } }, error: null }) } }) }));
    vi.resetModules();
    const { GET: otherGet } = await import("@/app/api/morning-briefing/route");
    const r = await otherGet(new Request(`http://x/api/morning-briefing?dayKey=${TODAY}&projectId=${TUTOR}`));
    expect(r.status).toBe(404);
    expect(JSON.stringify(await r.json())).not.toContain("No tutors returned");
    vi.doUnmock("@/lib/supabase/server");
  });

  it("two projects asked at the same moment each get their own briefing", async () => {
    const [tutor, bike] = await Promise.all([get(TUTOR), get(BIKE)]);
    expect(tutor.body.data.projectId).toBe(TUTOR);
    expect(bike.body.data.projectId).toBe(BIKE);
    expect(JSON.stringify(bike.body.data)).not.toContain("No tutors returned");
  });

  describe("a chosen Break test and the briefing share one action ID", () => {
    const pred = (project_id: string | null) => db().rows("break_predictions").push({ id: "dddddddd-0000-4000-8000-000000000001", user_id: UID, project_id, created_at: new Date().toISOString(), tests: [{ id: "t2", status: "open", assumption: "Tutors pay", test: "Ask five tutors what they pay today.", provenWrongIf: "none", predictedHold: 0.3, chosenAt: new Date().toISOString() }] });
    it("a test chosen for this project makes an older briefing stale, with no cache involved", async () => {
      pred(TUTOR);
      const r = await get(TUTOR);
      expect(r.body.stale).toBe(true);
      expect(r.body.reason).toBe("task_changed");
    });
    it("a test whose analysis has no project, or belongs to another project, does not steer this briefing", async () => {
      pred(null);
      expect((await get(TUTOR)).body.stale).toBeUndefined();
      db().rows("break_predictions").length = 0;
      pred(BIKE);
      expect((await get(TUTOR)).body.stale).toBeUndefined();
    });
  });
});
