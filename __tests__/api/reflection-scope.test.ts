/**
 * A reflection lands on the right project, task and local day; saving twice never makes a duplicate; it reopens after a refresh.
 * Runs the real routes (reflect-action and reflections/saved) against an in-memory database. Synthetic data, no network, no model.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { FakeDb } from "../helpers/fakeAdmin";

const A = "0b328401-d620-482e-87b6-a2ad032cd683";
const B = "22222222-2222-4222-8222-222222222222";
const P1 = "aaaaaaaa-0000-4000-8000-000000000001";
const P2 = "aaaaaaaa-0000-4000-8000-000000000002";
const PB = "bbbbbbbb-0000-4000-8000-000000000002"; // belongs to account B
const T1 = "cccccccc-0000-4000-8000-000000000001"; // P1's task
const T2 = "cccccccc-0000-4000-8000-000000000002"; // P2's task, same wording as T1
const TASK = "Message five hawkers about change";

const h = vi.hoisted(() => ({ db: null as unknown, uid: "0b328401-d620-482e-87b6-a2ad032cd683" as string | null }));
vi.mock("@/app/api/ai/_planCheck", () => ({ getRouteUser: async () => (h.uid ? { ok: true, userId: h.uid, plan: "free" } : null) }));
vi.mock("@/app/api/ai/_utils", () => ({
  enforceAndTrackAIUsage: async () => undefined,
  hasAdminEnv: () => true,
  groqJSON: async () => ({ witnessed: "You messaged them.", nextAction: "Follow up tomorrow." }),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.db }));
vi.mock("@/lib/testMode", () => ({ loadTestMode: async () => false, markTestRun: (n: string) => n }));
vi.mock("@/lib/founderMemory", () => ({ generateFounderInsight: async () => null }));
vi.mock("@/lib/today/swapStore", () => ({ resolveSwap: async () => undefined }));
vi.mock("@/lib/server/logger", () => ({ logError: vi.fn() }));
vi.mock("@/lib/server/milestoneSync", () => ({ syncMilestoneForTask: async () => undefined }));

import { POST as save } from "@/app/api/ai/reflect-action/route";
import { GET as saved } from "@/app/api/reflections/saved/route";
import type { FakeDb as Db } from "../helpers/fakeAdmin";

const db = () => h.db as Db;
const rows = () => db().rows("reflections");
const day = (iso: string) => iso.slice(0, 10);
const body = (projectId: string, taskId: string | undefined, over: Record<string, unknown> = {}) => ({
  outcome: "completed", note: "Sent the messages to five people", what_tried: "Messaged five hawkers", confidence: 4,
  todayAction: TASK, streak: 1, projectId, taskId, dayKey: day(new Date().toISOString()), idempotencyKey: "page-key-0001", ...over,
});
const send = async (b: Record<string, unknown>) => {
  const r = await save(new Request("http://x/api/ai/reflect-action", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) }));
  return (await r.json()).data as { notSaved?: boolean; reflectionId?: string };
};
const reopen = async (projectId: string, dayKey: string) => {
  const r = await saved(new Request(`http://x/api/reflections/saved?projectId=${projectId}&dayKey=${dayKey}`));
  return { status: r.status, body: await r.json() };
};

beforeEach(() => {
  h.uid = A;
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));
  h.db = new FakeDb({
    projects: [{ id: P1, user_id: A, name: "PotentialOS" }, { id: P2, user_id: A, name: "PlayForge" }, { id: PB, user_id: B, name: "Other" }],
    tasks: [{ id: T1, user_id: A, project_id: P1, title: TASK, status: "pending" }, { id: T2, user_id: A, project_id: P2, title: TASK, status: "pending" }],
    reflections: [], founder_context: [], user_behavior_state: [],
  });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("right project and task", () => {
  it("two projects with identical task wording, note and (stale) page key each keep their own reflection", async () => {
    const one = await send(body(P1, T1));
    const two = await send(body(P2, T2)); // same wording, same note, same key, seconds later
    expect(one.notSaved).toBeUndefined();
    expect(two.notSaved).toBeUndefined();
    expect(one.reflectionId).not.toBe(two.reflectionId);
    expect(rows()).toHaveLength(2);
    expect(rows().find((r) => r.project_id === P1)!.task_id).toBe(T1);
    expect(rows().find((r) => r.project_id === P2)!.task_id).toBe(T2);
  });

  it("a task from the other project, a forged task, and a project the account does not own are refused and write nothing", async () => {
    expect((await send(body(P1, T2))).notSaved).toBe(true); // P2's task filed under P1
    expect((await send(body(P1, "cccccccc-0000-4000-8000-0000000000ff"))).notSaved).toBe(true); // no such task
    expect((await send(body(PB, undefined))).notSaved).toBe(true); // someone else's project
    expect(rows()).toHaveLength(0);
    expect(db().rows("tasks").every((t) => t.status === "pending")).toBe(true);
  });

  it("completing one project's task does not touch the same-worded task in the other project", async () => {
    await send(body(P1, T1));
    expect(db().rows("tasks").find((t) => t.id === T1)!.status).toBe("completed");
    expect(db().rows("tasks").find((t) => t.id === T2)!.status).toBe("pending");
  });
});

describe("local day", () => {
  it("just after midnight in a timezone ahead of UTC, the reflection belongs to the founder's new day", async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-12-07T11:10:00Z")); // 00:10 on 8 Dec in UTC+13
    expect((await send(body(P1, T1, { dayKey: "2026-12-08" }))).notSaved).toBeUndefined();
    expect(rows()[0].day_key).toBe("2026-12-08");
    expect((await reopen(P1, "2026-12-08")).body.reflection.id).toBe(rows()[0].id);
    expect((await reopen(P1, "2026-12-07")).body.reflection).toBeNull();
  });

  it("just after midnight behind UTC, the founder's day is the earlier date, not the UTC date", async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-12-08T04:50:00Z")); // 23:50 on 7 Dec in UTC-5
    await send(body(P1, T1, { dayKey: "2026-12-07" }));
    expect(rows()[0].day_key).toBe("2026-12-07");
    // Ten minutes later it is the 8th for the founder: a new day, so the same page key is a new reflection.
    vi.setSystemTime(new Date("2026-12-08T05:10:00Z"));
    await send(body(P1, T1, { dayKey: "2026-12-08" }));
    expect(rows().map((r) => r.day_key).sort()).toEqual(["2026-12-07", "2026-12-08"]);
  });

  it("a day key far from now is not trusted: it falls back to the server day", async () => {
    await send(body(P1, T1, { dayKey: "2031-01-01" }));
    expect(rows()[0].day_key).toBe(day(new Date().toISOString()));
  });
});

describe("saving twice and retrying", () => {
  it("a double tap or a retry with the same key saves once and returns the same reflection", async () => {
    const first = await send(body(P1, T1));
    const retry = await send(body(P1, T1)); // same key, same project, task and day
    expect(retry.notSaved).toBeUndefined();
    expect(retry.reflectionId).toBe(first.reflectionId);
    expect(rows()).toHaveLength(1);
    expect(db().rows("tasks").find((t) => t.id === T1)!.status).toBe("completed");
  });

  it("a retry after a lost response (the row committed, the answer never arrived) saves once", async () => {
    await send(body(P1, T1));
    const retry = await send(body(P1, T1, { note: "Sent the messages to five people" }));
    expect(rows()).toHaveLength(1);
    expect(retry.reflectionId).toBe(rows()[0].id);
  });

  it("a failed write saves nothing, says so, and the retry then saves once", async () => {
    db().failWrites = { table: "reflections", times: 1 };
    expect((await send(body(P1, T1))).notSaved).toBe(true);
    expect(rows()).toHaveLength(0);
    expect((await send(body(P1, T1))).notSaved).toBeUndefined();
    expect(rows()).toHaveLength(1);
  });

  it("an older client with no key is still protected inside the same project, and only there", async () => {
    await send(body(P1, T1, { idempotencyKey: undefined }));
    await send(body(P1, T1, { idempotencyKey: undefined }));
    expect(rows()).toHaveLength(1);
    await send(body(P2, T2, { idempotencyKey: undefined }));
    expect(rows()).toHaveLength(2);
  });
});

describe("reopening after a refresh", () => {
  it("returns this project's reflection for the day, never the other project's or another account's", async () => {
    const today = day(new Date().toISOString());
    await send(body(P1, T1, { note: "P1 note" }));
    await send(body(P2, T2, { note: "P2 note", outcome: "blocked", blocker: "waiting" }));
    const r1 = (await reopen(P1, today)).body.reflection;
    const r2 = (await reopen(P2, today)).body.reflection;
    expect(r1).toMatchObject({ note: "P1 note", outcome: "completed", task_id: T1 });
    expect(r2).toMatchObject({ note: "P2 note", outcome: "blocked", task_id: T2 });
    h.uid = B;
    expect((await reopen(P1, today)).body.reflection).toBeNull();
  });

  it("a failed read is a 503, not an empty answer; bad input is a 400; signed out is a 401", async () => {
    db().failTables.add("reflections");
    expect((await reopen(P1, "2026-12-07")).status).toBe(503);
    db().failTables.clear();
    expect((await reopen("not-a-uuid", "2026-12-07")).status).toBe(400);
    h.uid = null;
    expect((await reopen(P1, "2026-12-07")).status).toBe(401);
  });
});
