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

import { GET } from "@/app/api/morning-briefing/route";
import type { FakeDb as Db } from "../helpers/fakeAdmin";

const db = () => h.db as Db;
const get = async (projectId?: string) => {
  const r = await GET(new Request(`http://x/api/morning-briefing${projectId ? `?projectId=${projectId}` : ""}`));
  return { status: r.status, body: await r.json() };
};
const at = (m: number) => new Date(Date.now() - m * 60000).toISOString();

const TUTOR_BRIEFING = { user_id: UID, win: "Three tutors tried it.", risk: "No tutors returned", action: "Email the three tutors", created_at: at(120), raw_context: { gaps: [{ question: "You are at Launch and have not asked why they left." }], stage: "Launch", projectId: TUTOR } };

beforeEach(() => {
  h.gen.mockReset();
  h.gen.mockImplementation(async (ctx: { stage: string }) => ({ win: "", risk: `Nobody has said they would pay (${ctx.stage}).`, action: "Interview three people about their workarounds", gaps: [] }));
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

  it("NOW follows Today's task only for the project the cache belongs to", async () => {
    await db().from("user_behavior_state").insert({ user_id: UID, key: "today_action_cache", updated_at: at(0), value: { date: TODAY, projectId: BIKE, data: { action: "Interview three people about their current workarounds" } } });
    const tutor = await get(TUTOR);
    expect(tutor.body.data.action).toBe("Email the three tutors");
  });

  it("generating a briefing keeps the QueuePilot task Today already holds", async () => {
    const cached = { date: TODAY, projectId: BIKE, data: { action: "Interview three people about their current workarounds", time: "30 min" } };
    await db().from("user_behavior_state").insert({ user_id: UID, key: "today_action_cache", value: cached, updated_at: at(5) });
    await get(BIKE);
    const row = db().rows("user_behavior_state").find((r) => r.key === "today_action_cache");
    expect(row?.value).toEqual(cached);
  });
});
