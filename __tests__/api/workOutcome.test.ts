import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/work/outcome/route";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), env: vi.fn(), admin: vi.fn() }));
vi.mock("@/app/api/ai/_planCheck", () => ({ getRouteUser: mocks.auth }));
vi.mock("@/app/api/ai/_utils", () => ({ hasAdminEnv: mocks.env }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.admin }));

const user = "11111111-1111-4111-8111-111111111111";
const project = "22222222-2222-4222-8222-222222222222";
const work = "33333333-3333-4333-8333-333333333333";
const operation = "44444444-4444-4444-8444-444444444444";
const active = "55555555-5555-4555-8555-555555555555";
const base = "http://localhost/api/work/outcome";
const values = { projectId: project, workId: work, operationId: operation, kind: "pilot_agreed", subject: "Shop A", confirmed: true };
const post = (o: unknown = values) => POST(new Request(base, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(o) }));
const get = () => GET(new Request(base + "?" + new URLSearchParams({ projectId: project, workId: work, operationId: operation })));
const mode = { data: { value: { on: false } }, error: null };
const scope = { data: { name: "Local startup", description: null, problem: "Unreliable deliveries" }, error: null };
const postResult = { data: "created", error: null };

function db(m = mode as unknown, p = scope as unknown, rpcResult: unknown = postResult) {
  const filters: unknown[][] = [];
  const client = {
    from: vi.fn((table: string) => {
      const builder = { select: vi.fn(() => builder), eq: vi.fn((...args: unknown[]) => { filters.push([table, ...args]); return builder; }),
        maybeSingle: vi.fn(async () => table === "user_behavior_state" ? m : p) };
      return builder;
    }),
    rpc: vi.fn(async () => rpcResult),
  };
  mocks.admin.mockReturnValue(client);
  return { client, filters };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("WORK_OUTCOME_LINEAGE", "1");
  vi.stubEnv("WORK_OUTCOME_PILOT_USERS", user);
  mocks.env.mockReturnValue(true);
  mocks.auth.mockResolvedValue({ userId: user });
});

afterEach(() => vi.unstubAllEnvs());

describe("Work outcome admission", () => {
  it.each(["", "not-a-uuid", active, user + ",bad-entry"])("denies an account outside a valid pilot without reading Work data (%s)", async (allowlist) => {
    vi.stubEnv("WORK_OUTCOME_PILOT_USERS", allowlist);
    const { client } = db();
    expect((await get()).status).toBe(404);
    expect((await post()).status).toBe(404);
    expect(mocks.admin).not.toHaveBeenCalled();
    expect(client.rpc).not.toHaveBeenCalled();
  });

  it("uses exact server account scope and classification; never accepts a client test bypass", async () => {
    const { client, filters } = db();
    expect((await post({ ...values, liveVerified: true })).status).toBe(400);
    expect(client.rpc).not.toHaveBeenCalled();
    const r = await post();
    expect(r.status).toBe(201);
    expect(r.headers.get("Cache-Control")).toBe("private, no-store");
    expect(filters).toEqual(expect.arrayContaining([
      ["user_behavior_state", "user_id", user], ["user_behavior_state", "key", "test_mode"], ["projects", "id", project], ["projects", "user_id", user],
    ]));
    expect(client.rpc).toHaveBeenCalledTimes(1);
    expect(client.rpc).toHaveBeenCalledWith("record_work_outcome", {
      p_user: user, p_project: project, p_work: work, p_operation: operation,
      p_kind: "pilot_agreed", p_subject: "Shop A", p_confirmed: true,
      p_snapshot: ["Local startup", null, "Unreliable deliveries"], p_corrects: null,
    });
    expect(await r.json()).toEqual({ ok: true, code: "recorded", workId: work, projectId: project, operationId: operation });
  });

  it.each([null, { value: {} }, { value: { on: "false" } }, { value: { on: true } }])("fails closed on unverified or test mode %j", async (m) => {
    const { client } = db({ data: m, error: null });
    expect((await post()).status).toBe(403);
    expect((await get()).status).toBe(403);
    expect(client.rpc).not.toHaveBeenCalled();
  });

  it("fails closed on query errors, a synthetic project, or a different owner/project", async () => {
    let { client } = db({ data: null, error: { message: "lookup down" } });
    expect((await post()).status).toBe(503);
    expect(client.rpc).not.toHaveBeenCalled();
    ({ client } = db(mode, { data: { ...scope.data, description: "A fictional company" }, error: null }));
    expect((await post()).status).toBe(403);
    expect(client.rpc).not.toHaveBeenCalled();
    ({ client } = db(mode, { data: null, error: null }));
    expect((await post()).status).toBe(404);
    expect(client.rpc).not.toHaveBeenCalled();
  });

  it("requires explicit approval of a typed result, not a note or send status", async () => {
    const { client } = db();
    for (const patch of [{ confirmed: false }, { kind: "note" }, { kind: "sent" }, { kind: "prepared" }, { subject: "" }])
      expect((await post({ ...values, ...patch })).status).toBe(400);
    expect(client.rpc).not.toHaveBeenCalled();
  });

  it("rejects non-JSON or oversized bodies and duplicate receipt parameters before any database reads", async () => {
    const { client } = db();
    const plain = new Request(base, { method: "POST", headers: { "Content-Type": "text/plain" }, body: JSON.stringify(values) });
    expect((await POST(plain)).status).toBe(400);
    expect((await post({ ...values, subject: "a".repeat(2049) })).status).toBe(400);
    const duplicate = new Request(base + "?" + new URLSearchParams({ projectId: project, workId: work }) + "&workId=" + work);
    expect((await GET(duplicate)).status).toBe(400);
    expect(client.from).not.toHaveBeenCalled();
    expect(client.rpc).not.toHaveBeenCalled();
  });

  it("does nothing with feature off or if unauthenticated, including the receipt check", async () => {
    const { client } = db();
    process.env.WORK_OUTCOME_LINEAGE = "true";
    expect((await get()).status).toBe(404);
    expect((await post()).status).toBe(404);
    expect(mocks.auth).not.toHaveBeenCalled();
    process.env.WORK_OUTCOME_LINEAGE = "1";
    mocks.auth.mockResolvedValue(null);
    expect((await get()).status).toBe(401);
    expect((await post()).status).toBe(401);
    expect(client.rpc).not.toHaveBeenCalled();
  });

  it("replays the identical receipt, refuses conflicts, and does not silently succeed on unknown replies", async () => {
    db(mode, scope, { data: "replayed", error: null });
    expect((await post()).status).toBe(200);
    db(mode, scope, { data: "conflict", error: null });
    expect((await post()).status).toBe(409);
    db(mode, scope, { data: "unknown", error: null });
    expect((await post()).status).toBe(503);
  });

  it("GET only reads scoped receipt and active outcome; never returns a subject, note, or internal error", async () => {
    const { client } = db(mode, scope, { data: { code: "ok", operationState: "superseded", hasHistory: true,
      current: { id: active, kind: "declined" }, rawNote: "PRIVATE", subject: "PRIVATE" }, error: null });
    const r = await get();
    expect(client.rpc).toHaveBeenCalledTimes(1);
    expect(client.rpc).toHaveBeenCalledWith("read_work_outcome_receipt", {
      p_user: user, p_project: project, p_work: work, p_operation: operation,
      p_snapshot: ["Local startup", null, "Unreliable deliveries"],
    });
    expect(await r.json()).toEqual({ ok: true, workId: work, projectId: project, operationId: operation,
      operationState: "superseded", hasHistory: true, current: { id: active, kind: "declined" } });
    expect(r.headers.get("Cache-Control")).toBe("private, no-store");
  });
});
