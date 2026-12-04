import { describe, it, expect, vi, beforeEach } from "vitest";
import { FakeDb } from "../helpers/fakeAdmin";

const A = "0b328401-d620-482e-87b6-a2ad032cd683";
const B = "22222222-2222-4222-8222-222222222222";
const P1 = "aaaaaaaa-0000-4000-8000-000000000001";
const P2 = "bbbbbbbb-0000-4000-8000-000000000002";
const PRED = "dddddddd-0000-4000-8000-000000000001";
const TODAY = new Date().toISOString().slice(0, 10);

const h = vi.hoisted(() => ({ db: null as unknown, uid: "0b328401-d620-482e-87b6-a2ad032cd683" as string | null }));
vi.mock("@/app/api/ai/_planCheck", () => ({ getRouteUser: async () => (h.uid ? { ok: true, userId: h.uid, plan: "free" } : null) }));
vi.mock("@/app/api/ai/_utils", () => ({ hasAdminEnv: () => true }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.db }));

import { POST as choose } from "@/app/api/break-predictions/choose/route";
import { GET as pinned } from "@/app/api/today/pinned/route";
import type { FakeDb as Db } from "../helpers/fakeAdmin";

const db = () => h.db as Db;
const post = async (body: Record<string, unknown>) => {
  const r = await choose(new Request("http://x/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
  return { status: r.status, body: await r.json() };
};
const pin = async (project?: string) => (await (await pinned(new Request(`http://x/api/today/pinned${project ? `?project=${project}` : ""}`))).json()).pin;
const chosenIds = () => (db().rows("break_predictions")[0].tests as Array<{ id: string; chosenAt?: string }>).filter((t) => t.chosenAt).map((t) => t.id);

const tests = [
  { id: "t1", component: "demand", assumption: "Tutors will pay", test: "Ask five tutors what they pay for scheduling today.", provenWrongIf: "None pay for anything.", predictedHold: 0.3, status: "open" },
  { id: "t2", component: "reach", assumption: "Tutors can be reached", test: "Message ten tutors in one local Facebook group.", provenWrongIf: "Fewer than two reply.", predictedHold: 0.6, status: "open" },
];

beforeEach(() => {
  h.uid = A;
  h.db = new FakeDb({
    break_predictions: [{ id: PRED, user_id: A, project_id: P1, created_at: new Date().toISOString(), tests }],
    user_behavior_state: [{ user_id: A, key: "today_action_cache", value: { date: TODAY, projectId: P1, data: { action: "A model-written task that is not the chosen test" } } }],
  });
});

describe("choosing a Break My Startup test", () => {
  it("is stored, has a stable id, and is what Today is told after a reload", async () => {
    const r = await post({ predictionId: PRED, testId: "t2", seq: 1 });
    expect(r.status).toBe(200);
    expect(r.body.actionId).toBe(`${PRED}:t2`);
    expect(chosenIds()).toEqual(["t2"]);
    // "Reload": a fresh read of the stored choice, in the teardown's own words.
    const p = await pin(P1);
    expect(p.actionId).toBe(`${PRED}:t2`);
    expect(p.test).toBe(tests[1].test);
  });

  it("still shows the chosen test when the cached action could not be cleared", async () => {
    const real = db().from.bind(db());
    (db() as unknown as { from: (t: string) => unknown }).from = (t: string) => (t === "user_behavior_state" ? { delete: () => ({ eq: () => ({ eq: async () => ({ error: { message: "down" } }) }) }), select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) }) }) } : real(t));
    const r = await post({ predictionId: PRED, testId: "t1", seq: 1 });
    expect(r.status).toBe(200);
    expect((await pin(P1)).test).toBe(tests[0].test);
    // The stale cached task is still stored; the pin is what Today asks first, so it cannot hide the choice.
    expect(db().rows("user_behavior_state")).toHaveLength(1);
  });

  it("refuses an older click that arrives after a newer one, and keeps the newer choice", async () => {
    expect((await post({ predictionId: PRED, testId: "t2", seq: 5 })).status).toBe(200);
    const late = await post({ predictionId: PRED, testId: "t1", seq: 3 });
    expect(late.status).toBe(409);
    expect(late.body.reason).toBe("superseded");
    expect(chosenIds()).toEqual(["t2"]);
  });

  it("the same request twice is one choice: no duplicate, same timestamp", async () => {
    await post({ predictionId: PRED, testId: "t1", seq: 4 });
    const first = (db().rows("break_predictions")[0].tests as Array<{ chosenAt?: string }>)[0].chosenAt;
    const again = await post({ predictionId: PRED, testId: "t1", seq: 4 });
    expect(again.status).toBe(200);
    expect(chosenIds()).toEqual(["t1"]);
    expect((db().rows("break_predictions")[0].tests as Array<{ chosenAt?: string }>)[0].chosenAt).toBe(first);
    expect(db().rows("break_predictions")).toHaveLength(1);
  });

  it("two requests at once leave exactly one test chosen", async () => {
    await Promise.all([post({ predictionId: PRED, testId: "t1", seq: 1 }), post({ predictionId: PRED, testId: "t2", seq: 2 })]);
    expect(chosenIds()).toHaveLength(1);
  });

  it("a failed save says so and keeps the previous choice", async () => {
    await post({ predictionId: PRED, testId: "t1", seq: 1 });
    const real = db().from.bind(db());
    (db() as unknown as { from: (t: string) => unknown }).from = (t: string) => {
      const q = real(t) as { update: (p: unknown) => unknown };
      return t === "break_predictions" ? new Proxy(q, { get: (o, k) => (k === "update" ? () => ({ eq: () => ({ eq: async () => ({ error: { message: "down" } }) }) }) : (o as never)[k]) }) : q;
    };
    const r = await post({ predictionId: PRED, testId: "t2", seq: 2 });
    expect(r.status).toBe(500);
    expect(r.body.success).toBe(false);
    expect(chosenIds()).toEqual(["t1"]);
  });

  it("releasing the choice clears it, and Today stops being steered", async () => {
    await post({ predictionId: PRED, testId: "t1", seq: 1 });
    const r = await post({ predictionId: PRED, testId: "t1", choose: false, seq: 2 });
    expect(r.status).toBe(200);
    expect(await pin(P1)).toBeNull();
  });

  it("another account cannot choose, read or steer with this one's test", async () => {
    h.uid = B;
    const r = await post({ predictionId: PRED, testId: "t1", seq: 1 });
    expect(r.status).toBe(404);
    expect(chosenIds()).toEqual([]);
    h.uid = A; await post({ predictionId: PRED, testId: "t1", seq: 1 });
    h.uid = B;
    expect(await pin(P1)).toBeNull();
  });

  it("a test chosen for one project does not steer another project", async () => {
    await post({ predictionId: PRED, testId: "t1", seq: 1 });
    expect((await pin(P1)).testId).toBe("t1");
    expect(await pin(P2)).toBeNull();
  });

  it("a test that is already resolved cannot be chosen", async () => {
    db().rows("break_predictions")[0].tests = [{ ...tests[0], status: "refuted" }, tests[1]];
    expect((await post({ predictionId: PRED, testId: "t1", seq: 1 })).status).toBe(404);
  });

  it("refuses a request when signed out", async () => {
    h.uid = null;
    expect((await post({ predictionId: PRED, testId: "t1", seq: 1 })).status).toBe(401);
  });

  it("of two quick selections, the later click is what Today keeps after a reload, whichever request lands last", async () => {
    for (const order of [["t1", "t2"], ["t2", "t1"]] as const) {
      db().rows("break_predictions")[0].tests = tests.map((t) => ({ ...t }));
      const seqOf = { t1: 10, t2: 20 };
      await Promise.all(order.map((id) => post({ predictionId: PRED, testId: id, seq: seqOf[id] })));
      expect(chosenIds()).toEqual(["t2"]);
      expect((await pin(P1)).actionId).toBe(`${PRED}:t2`);
    }
  });
});
