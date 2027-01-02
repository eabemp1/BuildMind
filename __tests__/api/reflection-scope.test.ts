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

const h = vi.hoisted(() => ({ db: null as unknown, uid: "0b328401-d620-482e-87b6-a2ad032cd683" as string | null, charge: vi.fn(), coach: vi.fn(async () => ({ witnessed: "You messaged them.", nextAction: "Follow up tomorrow." })) }));
vi.mock("@/app/api/ai/_planCheck", () => ({ getRouteUser: async () => (h.uid ? { ok: true, userId: h.uid, plan: "free" } : null) }));
vi.mock("@/app/api/ai/_utils", () => ({
  enforceAndTrackAIUsage: h.charge,
  hasAdminEnv: () => true,
  groqJSON: h.coach,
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
  return (await r.json()).data as { notSaved?: boolean; reflectionId?: string; receipt?: { outcome: string; what_tried: string; what_happened: string }; replayed?: boolean; nextAction?: string };
};
const reopen = async (projectId: string, dayKey: string, reflectionId?: string) => {
  const r = await saved(new Request(`http://x/api/reflections/saved?projectId=${projectId}&dayKey=${dayKey}${reflectionId ? `&reflectionId=${reflectionId}` : ""}`));
  return { status: r.status, body: await r.json() };
};

beforeEach(() => {
  h.uid = A;
  h.charge.mockReset();
  h.coach.mockClear();
  h.charge.mockResolvedValue(undefined);
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));
  h.db = new FakeDb({
    projects: [{ id: P1, user_id: A, name: "PotentialOS" }, { id: P2, user_id: A, name: "PlayForge" }, { id: PB, user_id: B, name: "Other" }],
    // Like the real schema: a task has no project column, it belongs to a project through its milestone.
    milestones: [{ id: "m1", user_id: A, project_id: P1 }, { id: "m2", user_id: A, project_id: P2 }],
    tasks: [{ id: T1, user_id: A, milestone_id: "m1", title: TASK, status: "pending" }, { id: T2, user_id: A, milestone_id: "m2", title: TASK, status: "pending" }],
    reflections: [], founder_context: [], user_behavior_state: [], reflexion_learning_log: [],
  });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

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

describe("empty-task fallback is scoped to the project", () => {
  const shown = (project: string, action: string, minutesAgo: number) => ({
    id: `rll-${project}-${minutesAgo}`, user_id: A, project_id: project, session_id: `today_action:${project}`, action_shown: action,
    prediction_source: "today", created_at: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
  });
  it("A and B both have tasks, B is newer: a reflection on A takes A's task, and one on B takes B's", async () => {
    db().rows("reflexion_learning_log").push(shown(P1, "Message five hawkers about change", 120), shown(P2, "Book three playtests", 5)); // B is newer
    await send(body(P1, undefined, { todayAction: "" }));
    await send(body(P2, undefined, { todayAction: "", idempotencyKey: "page-key-0002" }));
    expect(rows().find((r) => r.project_id === P1)!.today_action).toBe("Message five hawkers about change");
    expect(rows().find((r) => r.project_id === P2)!.today_action).toBe("Book three playtests");
  });

  it("only B has a task: a reflection on A leaves the task blank instead of borrowing B's", async () => {
    db().rows("reflexion_learning_log").push(shown(P2, "Book three playtests", 5));
    await send(body(P1, undefined, { todayAction: "" }));
    const saved = rows().find((r) => r.project_id === P1)!;
    expect(saved.today_action ?? "").toBe("");
    expect(JSON.stringify(rows())).not.toContain("Book three playtests");
  });
});

describe("identical saves around local midnight", () => {
  const at = (iso: string) => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(iso)); };
  // UTC-5: 23:59:40 on 7 Dec local is 04:59:40Z on 8 Dec; 00:00:20 on 8 Dec local is 05:00:20Z.
  it("an identical keyless save 40 seconds apart across midnight is two reflections, one per local day", async () => {
    at("2026-12-08T04:59:40Z");
    await send(body(P1, T1, { dayKey: "2026-12-07", idempotencyKey: undefined }));
    at("2026-12-08T05:00:20Z");
    await send(body(P1, T1, { dayKey: "2026-12-08", idempotencyKey: undefined }));
    expect(rows().map((r) => r.day_key).sort()).toEqual(["2026-12-07", "2026-12-08"]);
    // ...and a double tap inside one local day is still one.
    await send(body(P1, T1, { dayKey: "2026-12-08", idempotencyKey: undefined }));
    expect(rows()).toHaveLength(2);
  });

  it("a keyed retry of the original save, sent after midnight with the pinned day, is the same save", async () => {
    at("2026-12-08T04:59:40Z");
    const original = await send(body(P1, T1, { dayKey: "2026-12-07" }));
    at("2026-12-08T05:00:20Z");
    const retry = await send(body(P1, T1, { dayKey: "2026-12-07" })); // the page kept the day it first tried to save
    expect(retry.reflectionId).toBe(original.reflectionId);
    expect(rows()).toHaveLength(1);
    expect(rows()[0].day_key).toBe("2026-12-07");
    expect(String(rows()[0].idempotency_key)).toBe(`${P1}:${T1}:2026-12-07:page-key-0001`); // the exact scoped key
    // The same words saved on purpose in the new day (a fresh key) are a new reflection.
    const next = await send(body(P1, T1, { dayKey: "2026-12-08", idempotencyKey: "page-key-0002" }));
    expect(next.reflectionId).not.toBe(original.reflectionId);
    expect(rows()).toHaveLength(2);
  });

  it("acknowledges a lost response after midnight even at the usage limit, without charging again", async () => {
    at("2026-12-08T04:59:40Z");
    const original = await send(body(P1, T1, { dayKey: "2026-12-07" }));
    expect(original.reflectionId).toBeTruthy();
    h.charge.mockRejectedValue(new Error("Daily limit reached"));
    at("2026-12-08T05:00:20Z");
    const retry = await send(body(P1, T1, { dayKey: "2026-12-07" }));
    expect(retry.reflectionId).toBe(original.reflectionId);
    expect(rows()).toHaveLength(1);
    expect(h.charge).toHaveBeenCalledTimes(1);
    const refused = await save(new Request("http://x/api/ai/reflect-action", {
      method: "POST",
      body: JSON.stringify(body(P2, T2, { dayKey: "2026-12-07" })),
    }));
    expect(refused.status).toBe(429);
    expect(rows()).toHaveLength(1);
  });

  it("the keyed lookup uses the exact scoped key: another day's or project's row with the same raw key is never returned", async () => {
    await send(body(P1, T1, { dayKey: day(new Date().toISOString()) }));
    const other = await send(body(P2, T2, { dayKey: day(new Date().toISOString()) })); // same raw key
    expect(other.reflectionId).not.toBe(rows().find((r) => r.project_id === P1)!.id);
    expect(rows().map((r) => r.idempotency_key).sort()).toEqual([`${P1}:${T1}:${day(new Date().toISOString())}:page-key-0001`, `${P2}:${T2}:${day(new Date().toISOString())}:page-key-0001`].sort());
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

  it("reopens the exact receipt, not a newer same-day reflection or one outside its scope", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-07T12:00:00Z"));
    const first = await send(body(P1, T1, { note: "First receipt" }));
    vi.setSystemTime(new Date("2026-12-07T12:05:00Z"));
    const second = await send(body(P1, T1, { note: "Newer reflection", idempotencyKey: "page-key-0002" }));
    expect(first.reflectionId).toBeTruthy();
    expect((await reopen(P1, "2026-12-07")).body.reflection.id).toBe(second.reflectionId);
    expect((await reopen(P1, "2026-12-07", first.reflectionId)).body.reflection).toMatchObject({ id: first.reflectionId, note: "First receipt" });
    expect((await reopen(P2, "2026-12-07", first.reflectionId)).body.reflection).toBeNull();
    expect((await reopen(P1, "2026-12-08", first.reflectionId)).body.reflection).toBeNull();
    expect((await reopen(P1, "2026-12-07", "not-an-id")).status).toBe(400);
    h.uid = B;
    expect((await reopen(P1, "2026-12-07", first.reflectionId)).body.reflection).toBeNull();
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
describe("keyed receipt check", () => {
  const sendRaw = (input: Record<string, unknown>) => save(new Request("http://x/api/ai/reflect-action", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input),
  }));

  it("blocks a new save on a receipt lookup error and allows it when the lookup finds zero rows", async () => {
    const input = body(P1, T1);
    db().failTables.add("reflections");
    const blocked = await sendRaw(input);
    expect(blocked.status).toBe(503);
    expect(await blocked.json()).toMatchObject({
      success: false, code: "reflection_receipt_unavailable", retryable: true,
    });
    expect(h.charge).not.toHaveBeenCalled();
    expect(h.coach).not.toHaveBeenCalled();
    expect(rows()).toHaveLength(0);
    db().failTables.delete("reflections");
    expect((await send(input)).reflectionId).toEqual(expect.any(String));
    expect(rows()).toHaveLength(1);
    expect(h.charge).toHaveBeenCalledTimes(1);
    expect(h.coach).toHaveBeenCalledTimes(1);
  });

  it("replays a committed save after a failed receipt lookup without spending or coaching again", async () => {
    const input = body(P1, T1);
    const first = await send(input);
    db().failTables.add("reflections");
    expect((await sendRaw(input)).status).toBe(503);
    db().failTables.delete("reflections");
    const replay = await send({ ...input, outcome: "partial", note: "Changed retry text" });
    expect(replay.reflectionId).toBe(first.reflectionId);
    expect(rows()[0].outcome).toBe("completed");
    expect(rows()).toHaveLength(1);
    expect(h.charge).toHaveBeenCalledTimes(1);
    expect(h.coach).toHaveBeenCalledTimes(1);
  });
});


it("exposes a voice check-in only for an enabled pilot founder and exact project/day", async () => {
  const date = "2026-12-11";
  db().rows("today_checkin_receipts").push({
    user_id: A, project_id: P1, day_key: date, operation_id: T1, task_title: TASK, outcome: "completed", created_at: `${date}T11:00:00Z`,
  });
  vi.stubEnv("VOICE_REFLECTION_USE_PRIMARY_KEY", "0");
  vi.stubEnv("VOICE_REFLECTION_PILOT", "0");
  vi.stubEnv("VOICE_REFLECTION_PILOT_USERS", A);
  expect((await reopen(P1, date)).body.voiceCheckinId).toBeUndefined();
  vi.stubEnv("VOICE_REFLECTION_PILOT", "1");
  vi.stubEnv("VOICE_REFLECTION_OPENAI_KEY", "");
  const fallback = await reopen(P1, date);
  expect(fallback.body.voiceCheckinId).toBeUndefined();
  expect(fallback.body.checkin).toEqual({action: TASK, outcome: "completed"});
  expect(fallback.body.checkinId).toBe(T1);
  vi.stubEnv("VOICE_REFLECTION_OPENAI_KEY", "synthetic-key");
  expect((await reopen(P1, date)).body.voiceCheckinId).toBe(T1);
  expect((await reopen(P2, date)).body.voiceCheckinId).toBeUndefined();
  vi.stubEnv("VOICE_REFLECTION_OPENAI_KEY", "");
  vi.stubEnv("VOICE_REFLECTION_USE_PRIMARY_KEY", "1");
  vi.stubEnv("OPENAI_API_KEY", "primary-fixture");
  vi.stubEnv("OPENAI_FIRST", "on");
  vi.stubEnv("OPENAI_MONTHLY_BUDGET_CENTS", "0");
  expect((await reopen(P1, date)).body.voiceCheckinId).toBeUndefined();
  vi.stubEnv("OPENAI_MONTHLY_BUDGET_CENTS", "20000");
  expect((await reopen(P1, date)).body.voiceCheckinId).toBe(T1);
  expect((await reopen(P1, "2026-12-12")).body.voiceCheckinId).toBeUndefined();
  h.uid = B;
  expect((await reopen(P1, date)).body.voiceCheckinId).toBeUndefined();
  expect((await reopen(P1, date)).body.checkinId).toBeUndefined();
});

it("returns the original stored report on a retry with changed content, without coaching or counting it again", async () => {
  const first = await send(body(P1, T1, { outcome: "partial", what_tried: "Contacted owners", what_happened: "One reply" }));
  const stored = rows()[0];
  expect(first.receipt).toMatchObject({ outcome: stored.outcome, what_tried: "Contacted owners", what_happened: "One reply" });
  expect(first.replayed).toBe(false);
  const beforeCoach = h.coach.mock.calls.length;
  const beforeUsage = h.charge.mock.calls.length;
  const second = await send(body(P1, T1, { outcome: "completed", what_tried: "A different draft", what_happened: "Ten replies" }));
  expect(second.reflectionId).toBe(first.reflectionId);
  expect(second.replayed).toBe(true);
  expect(second.receipt).toMatchObject(first.receipt!);
  expect(second.nextAction).toBeUndefined();
  expect(rows()).toHaveLength(1);
  expect(h.coach.mock.calls.length).toBe(beforeCoach);
  expect(h.charge.mock.calls.length).toBe(beforeUsage);
});
