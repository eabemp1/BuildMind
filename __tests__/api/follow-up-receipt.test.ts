import { beforeEach, expect, it, vi } from "vitest";
import { FakeDb } from "../helpers/fakeAdmin";
const U = "11111111-0000-4000-8000-000000000001";
const P = "11111111-0000-4000-8000-000000000002";
const OTHER = "11111111-0000-4000-8000-000000000003";
const SECOND = "11111111-0000-4000-8000-000000000004";
const h = vi.hoisted(() => ({ db: null as unknown, authorized: true }));
vi.mock("@/app/api/ai/_planCheck", () => ({ getRouteUser: async () => h.authorized ? { userId: U } : null }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.db }));
vi.mock("@/lib/server/rateLimit", () => ({ getClientIp: () => "127.0.0.1", rateLimitAsync: async () => ({ ok: true }) }));
import { POST } from "@/app/api/today/loops/route";
const db = () => h.db as FakeDb;
const send = (overrides = {}) => POST(new Request("https://example.invalid/api/today/loops", {
  method: "POST", body: JSON.stringify({ projectId: P, task_text: "Interview owners", measure: "what they said", choice: "1d", ...overrides }),
}));
const existing = { id: "existing", user_id: U, project_id: P, task_text: "Interview owners", measure: "what they said", status: "open", due_at: "2027-01-03T12:00:00Z" };
beforeEach(() => {
  h.authorized = true;
  h.db = new FakeDb({
    projects: [{ id: P, user_id: U }, { id: SECOND, user_id: U }, { id: OTHER, user_id: "other" }],
    today_loops: [existing],
  });
});
it("acknowledges an already scheduled exact project and measure, including its actual date", async () => {
  const res = await send({ choice: "4h" });
  expect(await res.json()).toEqual({ ok: true, id: existing.id, due_at: existing.due_at, duplicate: true });
  expect(db().rows("today_loops")).toHaveLength(1);
});
it.each([{ projectId: SECOND }, { measure: "number of bookings" }, { projectId: null }])("does not confuse a different project/measure with an existing follow-up (%j)", async overrides => {
  const res = await send(overrides);
  const result = await res.json();
  expect(result.ok).toBe(true);
  expect(result.duplicate).toBeUndefined();
  expect(result.id).not.toBe(existing.id);
  expect(result.due_at).toBeTruthy();
  expect(db().rows("today_loops")).toHaveLength(2);
});
it("rejects a foreign project before any insert", async () => {
  expect((await send({ projectId: OTHER })).status).toBe(404);
  expect(db().rows("today_loops")).toHaveLength(1);
});
it("rejects unauthenticated creation", async () => {
  h.authorized = false;
  expect((await send()).status).toBe(401);
  expect(db().rows("today_loops")).toHaveLength(1);
});
it("does not pretend a failed dedup read is a new or confirmed follow-up", async () => {
  db().failTables.add("today_loops");
  expect((await send()).status).toBe(503);
  expect(db().rows("today_loops")).toHaveLength(1);
});
it("does not acknowledge a failed insert", async () => {
  db().failWrites = { table: "today_loops", times: 1 };
  const res = await send({ projectId: SECOND });
  expect(res.status).toBe(500);
  expect((await res.json()).ok).toBe(false);
  expect(db().rows("today_loops")).toHaveLength(1);
});
