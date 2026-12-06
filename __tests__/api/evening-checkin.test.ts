import { describe, it, expect, vi, beforeEach } from "vitest";
import { FakeDb } from "../helpers/fakeAdmin";

const A = "0b328401-d620-482e-87b6-a2ad032cd683";
const B = "22222222-2222-4222-8222-222222222222";
const P1 = "aaaaaaaa-0000-4000-8000-000000000001";
const P2 = "aaaaaaaa-0000-4000-8000-000000000002";
const PB = "bbbbbbbb-0000-4000-8000-000000000002"; // belongs to B
const TASK = "Message five hawkers about change";

const h = vi.hoisted(() => ({ db: null as unknown, uid: "0b328401-d620-482e-87b6-a2ad032cd683" as string | null }));
vi.mock("@/app/api/ai/_planCheck", () => ({ getRouteUser: async () => (h.uid ? { ok: true, userId: h.uid, plan: "free" } : null) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.db }));
vi.mock("@/lib/server/rateLimit", () => ({ getClientIp: () => "1.1.1.1", rateLimitAsync: async () => ({ ok: true }) }));
vi.mock("@/lib/ai-providers", () => ({ callModelJSON: async () => null }));

import { POST } from "@/app/api/evening-checkin/route";
import type { FakeDb as Db } from "../helpers/fakeAdmin";

const db = () => h.db as Db;
const send = async (body: Record<string, unknown>) => {
  const r = await POST(new Request("http://x/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) as never);
  return { status: r.status, body: await r.json() };
};
const closeout = (projectId: string | null, over: Record<string, unknown> = {}) => ({ note: "Sent the messages to five people", outcome: "done", task: TASK, projectId, dayKey: new Date().toISOString().slice(0, 10), ...over });
const reflections = () => db().rows("reflections");

beforeEach(() => {
  h.uid = A;
  h.db = new FakeDb({ projects: [{ id: P1, user_id: A }, { id: P2, user_id: A }, { id: PB, user_id: B }], reflections: [], founder_context: [], user_behavior_state: [] });
});

describe("evening close-out is scoped to the project and the account", () => {
  it("two owned projects with the same task wording each get their own close-out; one is never overwritten by the other", async () => {
    expect((await send(closeout(P1))).body).toEqual({ ok: true, saved: true });
    expect((await send(closeout(P2, { note: "Blocked, nobody answered", outcome: "didnt", blocker: "waiting" }))).body.saved).toBe(true);
    expect(reflections()).toHaveLength(2);
    const p1 = reflections().find((r) => r.project_id === P1)!;
    const p2 = reflections().find((r) => r.project_id === P2)!;
    expect(p1.outcome).toBe("completed");
    expect(p2.outcome).toBe("blocked");
    // Editing project one's close-out updates project one's row only.
    await send(closeout(P1, { note: "Sent to six people actually" }));
    expect(reflections()).toHaveLength(2);
    expect(reflections().find((r) => r.project_id === P1)!.note).toContain("six");
    expect(reflections().find((r) => r.project_id === P2)!.outcome).toBe("blocked");
  });

  it("close-out follows the founder's local day: one row per local day, across the UTC date change, and one per day after midnight", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // UTC-5. 18:00 and 23:30 on 7 Dec local are 23:00Z on the 7th and 04:30Z on the 8th: different UTC dates, ONE local day.
    vi.setSystemTime(new Date("2026-12-07T23:00:00Z"));
    await send(closeout(P1, { dayKey: "2026-12-07" }));
    vi.setSystemTime(new Date("2026-12-08T04:30:00Z"));
    await send(closeout(P1, { dayKey: "2026-12-07", note: "Sent to six people actually" }));
    expect(reflections()).toHaveLength(1);
    expect(reflections()[0].day_key).toBe("2026-12-07");
    expect(String(reflections()[0].note)).toContain("six");
    // Just after local midnight the identical close-out is the new day's.
    vi.setSystemTime(new Date("2026-12-08T05:00:20Z"));
    await send(closeout(P1, { dayKey: "2026-12-08", note: "Sent to six people actually" }));
    expect(reflections().map((r) => r.day_key).sort()).toEqual(["2026-12-07", "2026-12-08"]);
    // Retrying the new day's close-out edits it; it does not add a third.
    await send(closeout(P1, { dayKey: "2026-12-08", note: "Sent to six people actually" }));
    expect(reflections()).toHaveLength(2);
    vi.useRealTimers();
  });

  it("a project the account does not own is refused before anything is written", async () => {
    const r = await send(closeout(PB));
    expect(r.status).toBe(404);
    expect(reflections()).toHaveLength(0);
    expect(db().rows("founder_context")).toHaveLength(0);
    expect(db().rows("user_behavior_state")).toHaveLength(0);
  });

  it("a second account's close-out leaves the first account's untouched", async () => {
    await send(closeout(P1));
    const before = JSON.stringify(reflections());
    h.uid = B;
    expect((await send(closeout(PB, { note: "Different account, different day" }))).body.saved).toBe(true);
    expect(JSON.stringify(reflections().filter((r) => r.user_id === A))).toBe(before);
    expect(reflections().filter((r) => r.user_id === B)).toHaveLength(1);
  });

  it("a refused save says saved:false and records nothing", async () => {
    db().failWrites = { table: "reflections", times: 1 };
    const r = await send(closeout(P1));
    expect(r.body).toEqual({ ok: true, saved: false });
    expect(reflections()).toHaveLength(0);
    expect(db().rows("user_behavior_state").some((x) => x.key === "tomorrow_first_move")).toBe(true); // existing behaviour, unchanged here
  });

  it("a blocked close-out is recorded as blocked, not completed", async () => {
    await send(closeout(P1, { outcome: "didnt", blocker: "avoided", note: "Avoided it all day" }));
    expect(reflections()[0].outcome).toBe("blocked");
  });
});
