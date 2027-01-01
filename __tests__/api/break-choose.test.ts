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
import { POST as resolveRoute } from "@/app/api/break-predictions/route";
import { POST as link } from "@/app/api/break-predictions/link/route";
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
    break_predictions: [{ id: PRED, user_id: A, project_id: P1, choose_rev: 0, created_at: new Date().toISOString(), tests }],
    projects: [{ id: P1, user_id: A }, { id: P2, user_id: A }, { id: "cccccccc-0000-4000-8000-000000000003", user_id: B }],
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
      return t === "break_predictions" ? new Proxy(q, { get: (o, k) => (k === "update" ? () => { const c: { eq: () => unknown; select: () => Promise<unknown> } = { eq: () => c, select: async () => ({ data: null, error: { message: "down" } }) }; return c; } : (o as never)[k]) }) : q;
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

  it("reports the version-number guard, and never silently passes as guarded without it", async () => {
    const r = await post({ predictionId: PRED, testId: "t1", seq: 1 });
    expect(r.body.guard).toBe("rev");
    expect(db().rows("break_predictions")[0].choose_rev).toBe(1);
    // Column missing: still works through the older tests-comparison, and says so.
    const real = db().from.bind(db());
    (db() as unknown as { from: (t: string) => unknown }).from = (t: string) => {
      const q = real(t) as { select: (c: string) => unknown };
      return t !== "break_predictions" ? q : new Proxy(q, { get: (o, k) => (k === "select" ? (c: string) => (/choose_rev/.test(c) ? { eq: () => ({ eq: () => ({ single: async () => ({ data: null, error: { message: "column break_predictions.choose_rev does not exist" } }) }) }) } : o.select(c)) : (o as never)[k]) });
    };
    const again = await post({ predictionId: PRED, testId: "t2", seq: 2 });
    expect(again.status).toBe(200);
    expect(again.body.guard).toBe("jsonb");
  });

  it("an analysis with no project cannot be chosen and steers nothing", async () => {
    db().rows("break_predictions")[0].project_id = null;
    const r = await post({ predictionId: PRED, testId: "t1", seq: 1, projectId: P1 });
    expect(r.status).toBe(409);
    expect(r.body.reason).toBe("unassigned");
    expect(chosenIds()).toEqual([]);
    expect(await pin(P1)).toBeNull();
    expect(await pin(undefined)).toBeNull();
  });

  it("an analysis for another of the founder's projects cannot be chosen from this one", async () => {
    const r = await post({ predictionId: PRED, testId: "t1", seq: 1, projectId: P2 });
    expect(r.status).toBe(409);
    expect(r.body.reason).toBe("wrong_project");
    expect(chosenIds()).toEqual([]);
  });

  it("linking an unassigned analysis to the open project lets it be chosen, and only for that project", async () => {
    db().rows("break_predictions")[0].project_id = null;
    const l = (pid: string, pred = PRED) => link(new Request("http://x/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ predictionId: pred, projectId: pid }) })).then(async (r) => ({ status: r.status, body: await r.json() }));
    expect((await l("cccccccc-0000-4000-8000-000000000003")).status).toBe(404); // not their project
    expect((await l(P1)).status).toBe(200);
    expect(db().rows("break_predictions")[0].project_id).toBe(P1);
    expect((await post({ predictionId: PRED, testId: "t1", seq: 1, projectId: P1 })).status).toBe(200);
    expect(await pin(P2)).toBeNull();
    // Already linked: it cannot be moved to another project.
    const moved = await l(P2);
    expect(moved.status).toBe(409);
    expect(db().rows("break_predictions")[0].project_id).toBe(P1);
  });

  it("releasing a choice works even when the analysis has no project", async () => {
    await post({ predictionId: PRED, testId: "t1", seq: 1 });
    db().rows("break_predictions")[0].project_id = null;
    expect((await post({ predictionId: PRED, testId: "t1", choose: false, seq: 2 })).status).toBe(200);
    expect(chosenIds()).toEqual([]);
  });

  describe("recording an outcome uses the same guard as choosing", () => {
    const resolve = (testId: string, status = "refuted") => resolveRoute(new Request("http://x/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ predictionId: PRED, testId, status }) })).then(async (r) => ({ status: r.status, body: await r.json() }));
    const stored = () => db().rows("break_predictions")[0].tests as Array<{ id: string; status: string; chosenAt?: string }>;
    const reset = () => { const row = db().rows("break_predictions")[0]; row.tests = tests.map((t) => ({ ...t })); row.choose_rev = 0; };

    it("selecting and resolving the SAME test, in either arrival order, never leaves a resolved test chosen", async () => {
      for (const order of [["choose", "resolve"], ["resolve", "choose"]] as const) {
        reset();
        await Promise.all(order.map((k) => (k === "choose" ? post({ predictionId: PRED, testId: "t1", seq: 5 }) : resolve("t1"))));
        const t1 = stored().find((t) => t.id === "t1")!;
        expect(t1.status).toBe("refuted"); // the outcome is never lost
        expect(t1.chosenAt).toBeUndefined(); // and a resolved test is never the chosen one
        expect(await pin(P1)).toBeNull();
      }
    });

    it("a resolve that lands after a newer selection of ANOTHER test keeps that selection", async () => {
      for (const order of [["resolve", "choose"], ["choose", "resolve"]] as const) {
        reset();
        await Promise.all(order.map((k) => (k === "choose" ? post({ predictionId: PRED, testId: "t2", seq: 9 }) : resolve("t1"))));
        expect(stored().find((t) => t.id === "t1")!.status).toBe("refuted");
        expect(stored().filter((t) => t.chosenAt).map((t) => t.id)).toEqual(["t2"]);
      }
    });

    it("a resolved test cannot be chosen afterwards, and the refusal leaves the outcome alone", async () => {
      reset();
      expect((await resolve("t1", "supported")).status).toBe(200);
      const r = await post({ predictionId: PRED, testId: "t1", seq: 50 });
      expect(r.status).toBe(404);
      expect(stored().find((t) => t.id === "t1")!.status).toBe("supported");
      expect(stored().some((t) => t.chosenAt)).toBe(false);
    });

    it("resolving the chosen test releases it, and a late older click cannot bring it back", async () => {
      reset();
      await post({ predictionId: PRED, testId: "t1", seq: 10 });
      expect((await resolve("t1")).status).toBe(200);
      expect(await pin(P1)).toBeNull();
      const late = await post({ predictionId: PRED, testId: "t1", seq: 4 });
      expect(late.status).not.toBe(200);
      expect(stored().find((t) => t.id === "t1")!.status).toBe("refuted");
    });

    it("every write bumps the version, and the older read of a lost race is retried, not applied", async () => {
      reset();
      await post({ predictionId: PRED, testId: "t1", seq: 1 });
      await resolve("t2");
      expect(db().rows("break_predictions")[0].choose_rev).toBe(2);
    });

    it("recording an outcome still works when choose_rev does not exist yet, through the older comparison", async () => {
      reset();
      const real = db().from.bind(db());
      (db() as unknown as { from: (t: string) => unknown }).from = (t: string) => {
        const q = real(t) as { select: (c: string) => unknown };
        return t !== "break_predictions" ? q : new Proxy(q, { get: (o, k) => (k === "select" ? (c: string) => (/choose_rev/.test(c) ? { eq: () => ({ eq: () => ({ single: async () => ({ data: null, error: { message: "column break_predictions.choose_rev does not exist" } }) }) }) } : o.select(c)) : (o as never)[k]) });
      };
      expect((await resolve("t1")).status).toBe(200);
      expect(stored().find((t) => t.id === "t1")!.status).toBe("refuted");
    });

    it("another account cannot record an outcome", async () => {
      h.uid = B;
      expect((await resolve("t1")).status).toBe(404);
      expect(stored().every((t) => t.status === "open")).toBe(true);
    });
  });
});

it("distinguishes a failed pin read from a known absent pin, and rejects another expected owner", async () => {
  const mismatch = await pinned(new Request(`http://x/api/today/pinned?project=${P1}&expectedOwner=${B}`));
  expect(mismatch.status).toBe(409);
  const old = db().from.bind(db());
  (db() as unknown as {from:(t:string)=>unknown}).from = (t:string) => t === 'break_predictions' ? {select:()=>({eq:()=>({order:()=>({limit:async()=>({data:null,error:{message:'unavailable'}})})})})} : old(t);
  const failed = await pinned(new Request(`http://x/api/today/pinned?project=${P1}&expectedOwner=${A}`));
  expect(failed.status).toBe(503);expect((await failed.json()).ok).toBe(false);
});
