import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "../helpers/fakeAdmin";

const f = vi.hoisted(() => ({ db: null as unknown as FakeDb }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => f.db }));
vi.mock("@/app/api/ai/_planCheck", () => ({ getRouteUser: async () => ({ userId: "founder" }) }));

const experimentId = "10000000-0000-4000-8000-000000000001";
const liveId = "10000000-0000-4000-8000-000000000002";
const projectId = "10000000-0000-4000-8000-000000000004";
const testId = "10000000-0000-4000-8000-000000000003";
const request = (method: string, body: Record<string, unknown>) => new Request("https://example.invalid/api/experiments/events", {
  method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
});
const revise = (correctsId: string) => request("POST", { experimentId, correctsId, who: "Shop A", kind: "declined", clientKey: "correct_123" });

describe("Experiment event test-mode boundary", () => {
  beforeEach(() => {
    f.db = new FakeDb({
      customer_experiments: [{ id: experimentId, user_id: "founder", status: "running", project_id: projectId }],
      projects: [{ id: projectId, user_id: "founder", name: "Live A" }],
      experiment_events: [
        { id: liveId, experiment_id: experimentId, user_id: "founder", who: "Shop A", kind: "pilot_agreed", synthetic: false, work_item_id: "work-one" },
        { id: testId, experiment_id: experimentId, user_id: "founder", who: "Synthetic shop", kind: "replied", synthetic: true },
      ],
    });
  });

  it("records an explicit booking once and never treats a booking as a completed interview or payment", async () => {
    const { POST } = await import("@/app/api/experiments/events/route");
    const body = { experimentId, who: "Shop C", kind: "booked", clientKey: "new_booking_1" };
    expect((await POST(request("POST", body))).status).toBe(200);
    expect((await POST(request("POST", body))).status).toBe(200);
    expect(f.db.rows("experiment_events").filter(r => r.kind === "booked")).toHaveLength(1);
    expect((await POST(request("POST", {...body,kind:"interview_completed"}))).status).toBe(409);
    expect((await POST(request("POST", {...body,clientKey:undefined}))).status).toBe(400);
    expect((await POST(request("POST", {...body,correctsId:liveId,clientKey:"other_booking"}))).status).toBe(409);
    expect((await POST(request("POST", {...body,kind:"refunded",clientKey:"refund_record"}))).status).toBe(200);
  });

  it("does not let a simulated correction occupy a live Work outcome's correction slot", async () => {
    const { POST } = await import("@/app/api/experiments/events/route");
    f.db.rows("user_behavior_state").push({ user_id: "founder", key: "test_mode", value: { on: true } });
    const response = await POST(revise(liveId));
    expect(response.status).toBe(409);
    expect(f.db.rows("experiment_events")).toHaveLength(2);
  });

  it("does not turn a simulated observation into live evidence through correction", async () => {
    const { POST } = await import("@/app/api/experiments/events/route");
    const response = await POST(revise(testId));
    expect(response.status).toBe(409);
    expect(f.db.rows("experiment_events")).toHaveLength(2);
  });

  it("does not let a test-mode withdrawal hide a real Work outcome", async () => {
    const { DELETE } = await import("@/app/api/experiments/events/route");
    f.db.rows("user_behavior_state").push({ user_id: "founder", key: "test_mode", value: { on: true } });
    const response = await DELETE(request("DELETE", { id: liveId }));
    expect(response.status).toBe(409);
    expect(f.db.rows("experiment_events")).toHaveLength(2);
  });

  it("keeps a permitted withdrawal of a simulated event synthetic outside test mode", async () => {
    const { DELETE } = await import("@/app/api/experiments/events/route");
    const response = await DELETE(request("DELETE", { id: testId }));
    expect(response.status).toBe(200);
    expect(f.db.rows("experiment_events").at(-1)).toMatchObject({ corrects_id: testId, kind: "retracted", synthetic: true });
  });

  it("still saves corrections within the same test context", async () => {
    const { POST } = await import("@/app/api/experiments/events/route");
    f.db.rows("user_behavior_state").push({ user_id: "founder", key: "test_mode", value: { on: true } });
    const response = await POST(revise(testId));
    expect(response.status).toBe(200);
    expect(f.db.rows("experiment_events").at(-1)).toMatchObject({ corrects_id: testId, kind: "declined", synthetic: true });
  });
  it.each(["user_behavior_state", "projects"])("blocks live writes when the %s query fails", async (table) => {
    const { POST, DELETE } = await import("@/app/api/experiments/events/route");
    f.db.failTables.add(table);
    const original = structuredClone(f.db.rows("experiment_events"));
    expect((await POST(revise(liveId))).status).toBe(503);
    expect((await POST(request("POST", { experimentId, who: "Shop A", kind: "declined" }))).status).toBe(503);
    expect((await DELETE(request("DELETE", { id: liveId }))).status).toBe(503);
    expect(f.db.rows("experiment_events")).toEqual(original);
  });

  it("does not infer test context from an unrelated project", async () => {
    const { POST } = await import("@/app/api/experiments/events/route");
    f.db.rows("projects").push({ id: "other", user_id: "founder", name: "Fictional B" });
    expect((await POST(revise(liveId))).status).toBe(200);
    expect(f.db.rows("experiment_events").at(-1)).toMatchObject({ corrects_id: liveId, synthetic: false });
  });

  it("holds the write for a legacy experiment without a project", async () => {
    const { POST, DELETE } = await import("@/app/api/experiments/events/route");
    f.db.rows("customer_experiments")[0].project_id = null;
    expect((await POST(revise(liveId))).status).toBe(503);
    expect((await DELETE(request("DELETE", { id: liveId }))).status).toBe(503);
    expect(f.db.rows("experiment_events")).toHaveLength(2);
  });

  it("uses the exact project context when it is simulated", async () => {
    const { POST, DELETE } = await import("@/app/api/experiments/events/route");
    f.db.rows("projects")[0].name = "Fictional A";
    f.db.rows("projects").push({ id: "other", user_id: "founder", name: "Live B" });
    expect((await DELETE(request("DELETE", { id: liveId }))).status).toBe(409);
    expect((await POST(revise(testId))).status).toBe(200);
    expect(f.db.rows("experiment_events").at(-1)).toMatchObject({ corrects_id: testId, synthetic: true });
  });

  it("does not use a project belonging to someone else to authorize a write", async () => {
    const { POST } = await import("@/app/api/experiments/events/route");
    f.db.rows("projects")[0].user_id = "other founder";
    expect((await POST(revise(liveId))).status).toBe(503);
    expect(f.db.rows("experiment_events")).toHaveLength(2);
  });

  it("can safely withdraw a recorded synthetic event when current context is unavailable", async () => {
    const { DELETE } = await import("@/app/api/experiments/events/route");
    f.db.failTables.add("user_behavior_state");
    expect((await DELETE(request("DELETE", { id: testId }))).status).toBe(200);
    expect(f.db.rows("experiment_events").at(-1)).toMatchObject({ corrects_id: testId, synthetic: true });
  });
  it("creates with no project and captures a fresh unbound observation only when the account has no owned projects", async () => {
    const { POST: create } = await import("@/app/api/experiments/route");
    const { POST, DELETE } = await import("@/app/api/experiments/events/route");
    f.db.rows("projects")[0].user_id = "another founder";
    const created = await create(request("POST", { goal: "Observe responses from independent publishers" }));
    expect(created.status).toBe(200);
    const { experiment } = await created.json();
    expect(experiment.project_id).toBeNull();
    const body = { experimentId: experiment.id, who: "Shop A", kind: "declined" };
    const saved = await POST(request("POST", body));
    expect(saved.status).toBe(200);
    const { event } = await saved.json();
    expect(event).toMatchObject({ experiment_id: experiment.id, synthetic: false, corrects_id: null });
    expect(event.work_item_id).toBeUndefined();
    expect((await POST(request("POST", { ...body, correctsId: event.id }))).status).toBe(503);
    expect((await DELETE(request("DELETE", { id: event.id }))).status).toBe(503);
  });

  it("cannot create an unbound experiment by submitting an invalid or foreign project ID", async () => {
    const { POST } = await import("@/app/api/experiments/route");
    const goal = "Observe responses from independent publishers";
    expect((await POST(request("POST", { goal, projectId: "not a UUID" }))).status).toBe(400);
    f.db.rows("projects")[0].user_id = "another founder";
    expect((await POST(request("POST", { goal, projectId }))).status).toBe(404);
    expect(f.db.rows("customer_experiments")).toHaveLength(1);
  });

  it("does not guess projectless capture when the account owns a project or the ownership query fails", async () => {
    const { POST } = await import("@/app/api/experiments/events/route");
    f.db.rows("customer_experiments")[0].project_id = null;
    const root = { experimentId, who: "Shop A", kind: "declined" };
    expect((await POST(request("POST", root))).status).toBe(503);
    f.db.rows("projects").length = 0;
    f.db.failTables.add("projects");
    expect((await POST(request("POST", root))).status).toBe(503);
    expect(f.db.rows("experiment_events")).toHaveLength(2);
  });

  it("still records explicit Test Mode observations without requiring a project or inferring live context", async () => {
    const { POST } = await import("@/app/api/experiments/events/route");
    f.db.rows("customer_experiments")[0].project_id = null;
    f.db.rows("user_behavior_state").push({ user_id: "founder", key: "test_mode", value: { on: true } });
    f.db.failTables.add("projects");
    expect((await POST(request("POST", { experimentId, who: "Shop A", kind: "declined" }))).status).toBe(200);
    expect(f.db.rows("experiment_events").at(-1)).toMatchObject({ synthetic: true, corrects_id: null });
  });
  it("holds projectless capture on malformed mode state and preserves explicit-off retry idempotency", async () => {
    const { POST } = await import("@/app/api/experiments/events/route");
    f.db.rows("customer_experiments")[0].project_id = null;
    f.db.rows("projects").length = 0;
    const mode = { user_id: "founder", key: "test_mode", value: { on: "true" as string | boolean } };
    f.db.rows("user_behavior_state").push(mode);
    const payload = { experimentId, who: "Shop A", kind: "declined", clientKey: "unbound_123" };
    expect((await POST(request("POST", payload))).status).toBe(503);
    mode.value.on = false;
    expect((await POST(request("POST", payload))).status).toBe(200);
    f.db.failTables.add("user_behavior_state");
    const replay = await POST(request("POST", payload));
    expect(replay.status).toBe(200);
    expect(await replay.json()).toMatchObject({ duplicate: true });
    expect(f.db.rows("experiment_events")).toHaveLength(3);
  });
  it.each([null, { on: "true" }, {}])("holds every project-bound live write for malformed mode %j", async (mode) => {
    const { POST, DELETE } = await import("@/app/api/experiments/events/route");
    f.db.rows("user_behavior_state").push({ user_id: "founder", key: "test_mode", value: mode });
    const results = await Promise.all([
      POST(revise(liveId)),
      POST(request("POST", { experimentId, who: "Shop A", kind: "declined" })),
      DELETE(request("DELETE", { id: liveId })),
    ]);
    expect(results.map((r) => r.status)).toEqual([503, 503, 503]);
    expect(f.db.rows("experiment_events")).toHaveLength(2);
  });
});

describe("Experiment event retry identity", () => {
  const otherId = "10000000-0000-4000-8000-000000000005";
  const root = { experimentId, who: "Shop A", kind: "declined", detail: "First note", clientKey: "stable_123" };
  beforeEach(() => {
    f.db = new FakeDb({
      customer_experiments: [experimentId, otherId].map(id => ({ id, user_id: "founder", status: "running", project_id: projectId })),
      projects: [{ id: projectId, user_id: "founder", name: "Live A" }],
      experiment_events: [{ id: liveId, experiment_id: experimentId, user_id: "founder", who: "Shop A", kind: "replied", synthetic: false }],
    });
  });
  it.each([{ experimentId: otherId }, { correctsId: liveId }, { who: "Shop B" }, { kind: "sent" }, { detail: "Changed" }])("does not reuse a key for a different saved observation %j", async change => {
    const { POST } = await import("@/app/api/experiments/events/route");
    expect((await POST(request("POST", root))).status).toBe(200);
    const retry = await POST(request("POST", { ...root, ...change }));
    expect(retry.status).toBe(409);
    expect(await retry.json()).not.toHaveProperty("event");
    expect(f.db.rows("experiment_events")).toHaveLength(2);
  });
  it("distinguishes a competing correction from a genuine withdrawal replay", async () => {
    const { POST, DELETE } = await import("@/app/api/experiments/events/route");
    expect((await POST(request("POST", { ...root, correctsId: liveId }))).status).toBe(200);
    for (const clientKey of [root.clientKey, "another_123"]) {
      expect((await DELETE(request("DELETE", { id: liveId, clientKey }))).status).toBe(409);
    }
    expect(f.db.rows("experiment_events")).toHaveLength(2);
  });
  it("accepts an actual withdrawal replay before rechecking current mode", async () => {
    const { DELETE } = await import("@/app/api/experiments/events/route");
    const body = { id: liveId, clientKey: "withdraw_123" };
    expect((await DELETE(request("DELETE", body))).status).toBe(200);
    f.db.failTables.add("user_behavior_state");
    const retry = await DELETE(request("DELETE", body));
    expect(await retry.json()).toMatchObject({ ok: true, duplicate: true });
    expect(f.db.rows("experiment_events")).toHaveLength(2);
  });
  it.each([true, false])("post-conflict read accepts only the exact concurrent payload (same=%s)", async same => {
    const { POST } = await import("@/app/api/experiments/events/route");
    f.db.beforeInsert = { table: "experiment_events", run: (db, row) => db.rows("experiment_events").push({ ...row, detail: same ? row.detail : "Competing", id: testId }) };
    const res = await POST(request("POST", root));
    expect(res.status).toBe(same ? 200 : 409);
    expect(await res.json()).toMatchObject(same ? { ok: true, duplicate: true } : { ok: false });
    expect(f.db.rows("experiment_events")).toHaveLength(2);
  });
});
