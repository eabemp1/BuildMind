import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "../helpers/fakeAdmin";
import { evidenceRevision } from "@/lib/work/evidenceRevision";

const OWNER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const P1 = "33333333-3333-4333-8333-333333333333";
const P2 = "44444444-4444-4444-8444-444444444444";
const X = "55555555-5555-4555-8555-555555555555";
const E = "66666666-6666-4666-8666-666666666666";
const W = "77777777-7777-4777-8777-777777777777";
const h = vi.hoisted(() => ({ db: null as unknown, owner: null as string | null, provider: vi.fn(), gate: vi.fn(), rpc: vi.fn() }));
vi.mock("@/app/api/ai/_planCheck", () => ({ getRouteUser: async () => h.owner && ({ userId: h.owner, plan: "free" }) }));
vi.mock("@/app/api/ai/_utils", () => ({ hasAdminEnv: () => true }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.db }));
vi.mock("@/app/api/ai/_usageGate", () => ({ gateAIUsage: h.gate }));
vi.mock("@/lib/ai-providers", () => ({ callModelJSON: h.provider }));
import { GET, POST } from "@/app/api/work/from-evidence/route";

const evidence = { id: E, user_id: OWNER, experiment_id: X, kind: "conversation", status: "observed", synthetic: false, source_date: "2026-12-02", note: "private-notes", source: "private-origin" };
const req = { evidenceRevision: await evidenceRevision(evidence), workId: W, projectId: P1, experimentId: X, evidenceId: E, approved: true, action: "Ask one shop to try a manual queue.", measure: "Record whether they agree to try." };
const call = (payload: unknown) => POST(new Request("http://localhost/api/work/from-evidence", { method: "POST", body: JSON.stringify(payload) }));

beforeEach(() => {
  h.owner = OWNER;
  const db = new FakeDb({
    projects: [{ id: P1, user_id: OWNER }, { id: P2, user_id: OWNER }],
    customer_experiments: [{ id: X, user_id: OWNER, project_id: P1 }],
    experiment_evidence: [evidence],
  });
  h.rpc.mockReset();
  db.rpc = h.rpc;
  h.db = db;
  h.rpc.mockImplementation(async (_fn, args) => {
    const exp = db.rows("customer_experiments").find((r) => r.id === args.p_experiment && r.user_id === args.p_user && r.project_id === args.p_project);
    const exists = db.rows("work_items").find((r) => r.id === args.p_work && r.user_id === args.p_user);
    if (!exp) return { data:"not_found", error:null };
    if (exists) return { data:"replayed", error:null };
    db.rows("work_items").push({ id:args.p_work,user_id:args.p_user,project_id:args.p_project,kind:"evidence_test",status:"draft",inputs:{experimentId:args.p_experiment,evidenceId:args.p_evidence} });
    return { data:"created", error:null };
  });
  h.provider.mockClear(); h.gate.mockClear();
});

describe("evidence → Work route", () => {
  it("refuses signed-out requests and a stale project selection", async () => {
    h.owner = null;
    expect((await call(req)).status).toBe(401);
    h.owner = OTHER;
    expect((await call(req)).status).toBe(404);
    h.owner = OWNER;
    expect((await call({ ...req, projectId: P2 })).status).toBe(404);
    expect((h.db as FakeDb).rows("work_items")).toHaveLength(0);
  });
  it("creates exactly one bound Work draft with no private notes or calls or Today/experiment mutations", async () => {
    const db = h.db as FakeDb;
    expect((await call({ ...req, approved: false })).status).toBe(400);
    const first = await call(req);
    expect(first.status).toBe(201);
    expect(await first.json()).toEqual({ ok: true, id: W, workHref: "/work?item=" + W });
    expect(h.rpc).toHaveBeenLastCalledWith("save_work_from_evidence_atomic", {
      p_user:OWNER,p_project:P1,p_experiment:X,p_evidence:E,p_work:W,p_approved:true,
      p_revision:req.evidenceRevision,p_action:req.action,p_measure:req.measure,
      p_reviewed:{ kind:"conversation",status:"observed",note:"private-notes",source:"private-origin",source_date:"2026-12-02" },
    });
    expect((await call(req)).status).toBe(200);
    expect(db.rows("work_items")).toHaveLength(1);
    expect(db.rows("work_items")[0]).toMatchObject({ id: W, user_id: OWNER, project_id: P1, kind: "evidence_test", status: "draft" });
    expect(JSON.stringify(db.rows("work_items"))).not.toMatch(/private-notes|private-origin/);
    expect(db.rows("user_behavior_state")).toHaveLength(0);
    expect(db.rows("experiment_events")).toHaveLength(0);
    expect(h.provider).not.toHaveBeenCalled();
    expect(h.gate).not.toHaveBeenCalled();
  });
});

it("has no direct-write fallback when the migration is unavailable", async () => {
  h.rpc.mockResolvedValueOnce({ data:null,error:{message:"function absent"} });
  expect((await call(req)).status).toBe(503);
  expect((h.db as FakeDb).rows("work_items")).toHaveLength(0);
});


it("recovers only the signed-in owner's exact project, experiment and evidence receipt without writing", async () => {
  const read = (projectId = P1, evidenceId = E) => GET(new Request("http://localhost/api/work/from-evidence?" +
    new URLSearchParams({ workId: W, projectId, experimentId: X, evidenceId })));
  expect((await read()).status).toBe(404);
  expect((await call(req)).status).toBe(201);
  const receipt = await read();
  expect(receipt.status).toBe(200);
  expect(receipt.headers.get("cache-control")).toBe("private, no-store");
  expect(await receipt.json()).toEqual({ ok: true, workHref: "/work?item=" + W });
  expect((await read(P2)).status).toBe(404);
  expect((await read(P1, P2)).status).toBe(404);
  h.owner = OTHER;
  expect((await read()).status).toBe(404);
  h.owner = null;
  expect((await read()).status).toBe(401);
  expect(h.rpc).toHaveBeenCalledTimes(1);
});
