import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { FakeDb } from "../helpers/fakeAdmin";

const A = "0b328401-d620-482e-87b6-a2ad032cd683";
const B = "22222222-2222-4222-8222-222222222222";
const P1 = "aaaaaaaa-0000-4000-8000-000000000001";
const PB = "bbbbbbbb-0000-4000-8000-000000000002";
const EX = "eeeeeeee-0000-4000-8000-000000000001";
const TODAY = "2026-12-04";

const h = vi.hoisted(() => ({ db: null as unknown, uid: "0b328401-d620-482e-87b6-a2ad032cd683" as string | null }));
vi.mock("@/app/api/ai/_planCheck", () => ({ getRouteUser: async () => (h.uid ? { ok: true, userId: h.uid, plan: "free" } : null) }));
vi.mock("@/app/api/ai/_utils", () => ({ hasAdminEnv: () => true }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.db }));
vi.mock("@/app/api/ai/_usageGate", () => ({ gateAIUsage: async () => null }));
vi.mock("@/lib/discovery/deps", () => ({ realDeps: { gather: async () => [], extract: async () => ({ claims: [] }) } }));

import { POST as explore } from "@/app/api/discovery/explore/route";
import { POST as signal } from "@/app/api/discovery/signal/route";
import { POST as decide } from "@/app/api/discovery/decide/route";
import { POST as research } from "@/app/api/discovery/research/route";
import type { FakeDb as Db } from "../helpers/fakeAdmin";

const db = () => h.db as Db;
const call = async (fn: (r: Request) => Promise<Response>, body: unknown) => {
  const r = await fn(new Request("http://x/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
  return { status: r.status, body: await r.json() };
};

beforeEach(() => {
  process.env.NEXT_PUBLIC_DISCOVERY_ENABLED = "1";
  delete process.env.DISCOVERY_LIVE_RESEARCH;
  h.uid = A;
  h.db = new FakeDb({
    projects: [{ id: P1, user_id: A, startup_stage: "Idea" }, { id: PB, user_id: B, startup_stage: "Idea" }],
    discovery_explorations: [{ id: EX, user_id: A, input: {}, routes: [] }],
  });
});
afterEach(() => { delete process.env.NEXT_PUBLIC_DISCOVERY_ENABLED; delete process.env.DISCOVERY_LIVE_RESEARCH; });

describe("flag off", () => {
  it("every route answers 404 and writes nothing", async () => {
    delete process.env.NEXT_PUBLIC_DISCOVERY_ENABLED;
    expect((await call(explore, { idea: "x laundry in Accra" })).status).toBe(404);
    expect((await call(signal, { questionKey: "geography:x" })).status).toBe(404);
    expect((await call(decide, { explorationId: EX, decision: "hold" })).status).toBe(404);
    expect((await call(research, { explorationId: EX, routeId: "r" })).status).toBe(404);
    expect(db().rows("discovery_signals")).toHaveLength(0);
    expect(db().rows("discovery_explorations")).toHaveLength(1);
  });
  it("signed out is 401 when on", async () => {
    h.uid = null;
    expect((await call(explore, { idea: "laundry in Accra" })).status).toBe(401);
  });
});

describe("explore", () => {
  it("routes from the typed text, stores it for the caller, and creates no project", async () => {
    const r = await call(explore, { idea: "Laundry pickup for households", geography: "Accra" });
    expect(r.status).toBe(200);
    expect(r.body.routes[0].geography.place).toMatch(/Accra/i);
    const row = db().rows("discovery_explorations").find((x) => x.id === r.body.id)!;
    expect(row.user_id).toBe(A);
    expect(db().rows("projects")).toHaveLength(2);
  });
  it("rejects empty input", async () => {
    expect((await call(explore, {})).status).toBe(400);
  });
  it("a founder edit is kept and answers the open question", async () => {
    const first = await call(explore, { idea: "Shopify merchants shipping overseas with a 3PL" });
    const route = first.body.routes[0];
    const q = route.question?.key as string | undefined;
    const second = await call(explore, { id: first.body.id, idea: "Shopify merchants shipping overseas with a 3PL", edits: [{ routeId: route.id, key: "geography", value: "US to UK lane" }] });
    expect(second.status).toBe(200);
    const edited = second.body.routes.find((x: { id: string }) => x.id === route.id);
    expect(edited.assumptions.some((a: { key: string; source: string }) => a.key === "geography" && a.source === "founder")).toBe(true);
    if (q === "geography") expect(edited.question).toBeNull();
  });
  it("cannot update someone else's exploration", async () => {
    h.uid = B;
    expect((await call(explore, { id: EX, idea: "laundry in Accra" })).status).toBe(404);
  });
});

describe("signal", () => {
  it("counts once per person per question, and separately per person", async () => {
    expect((await call(signal, { questionKey: "geography:shopify" })).body.alreadyCounted).toBe(false);
    expect((await call(signal, { questionKey: "geography:shopify" })).body.alreadyCounted).toBe(true);
    h.uid = B;
    expect((await call(signal, { questionKey: "geography:shopify" })).body.alreadyCounted).toBe(false);
    expect(db().rows("discovery_signals")).toHaveLength(2);
  });
  it("rejects a malformed key", async () => {
    expect((await call(signal, { questionKey: "Has Spaces!" })).status).toBe(400);
  });
});

describe("decide", () => {
  const seedCache = (action: string) => db().rows("user_behavior_state").push({ user_id: A, key: "today_action_cache", value: { date: TODAY, projectId: P1, data: { action } } });
  const approve = (extra: Record<string, unknown> = {}) => ({ explorationId: EX, decision: "explore", approvedCheck: "Ask five hawkers how they get paid today.", projectId: P1, dayKey: TODAY, ...extra });
  const cached = () => (db().rows("user_behavior_state").find((r) => r.key === "today_action_cache")?.value as { data?: { action?: string } } | undefined)?.data?.action;

  it("hold, narrow and dismiss store the decision and touch no Today task", async () => {
    seedCache("Existing task");
    for (const d of ["hold", "narrow", "dismissed"]) expect((await call(decide, { explorationId: EX, decision: d })).status).toBe(200);
    expect(cached()).toBe("Existing task");
    expect(db().rows("discovery_explorations")[0].decision).toBe("dismissed");
  });
  it("an approved check becomes the Today task when nothing is there", async () => {
    const r = await call(decide, approve());
    expect(r.status).toBe(200);
    expect(cached()).toBe("Ask five hawkers how they get paid today.");
    expect(db().rows("discovery_explorations")[0].project_id).toBe(P1);
  });
  it("will not replace a different task without confirmation, and keeps it on 409", async () => {
    seedCache("Existing task");
    const r = await call(decide, approve());
    expect(r.status).toBe(409);
    expect(r.body.existingTask).toBe("Existing task");
    expect(cached()).toBe("Existing task");
    expect(db().rows("discovery_explorations")[0].decision ?? null).toBeNull();
    const ok = await call(decide, approve({ confirmReplace: true }));
    expect(ok.status).toBe(200);
    expect(ok.body.replacedTask).toBe("Existing task");
    expect(cached()).toBe("Ask five hawkers how they get paid today.");
  });
  it("another account's project or exploration is refused", async () => {
    expect((await call(decide, approve({ projectId: PB }))).status).toBe(404);
    h.uid = B;
    expect((await call(decide, { explorationId: EX, decision: "hold" })).status).toBe(404);
  });
  it("explore without an approved check stores the choice but creates no task", async () => {
    await call(decide, { explorationId: EX, decision: "explore" });
    expect(cached()).toBeUndefined();
  });
});

describe("research", () => {
  it("is off unless the separate live-research switch is on", async () => {
    expect((await call(research, { explorationId: EX, routeId: "r" })).status).toBe(503);
  });
  it("refuses a route that still has an open question", async () => {
    process.env.DISCOVERY_LIVE_RESEARCH = "1";
    db().rows("discovery_explorations")[0].routes = [{ id: "r1", label: "x", segment: "", user: "", payer: "", geography: { place: null }, assumptions: [], question: { key: "geography", text: "Which market?" } }];
    const r = await call(research, { explorationId: EX, routeId: "r1" });
    expect(r.status).toBe(422);
  });
  it("no sources found is an honest empty result, not cached as evidence", async () => {
    process.env.DISCOVERY_LIVE_RESEARCH = "1";
    db().rows("discovery_explorations")[0].routes = [{ id: "r1", label: "x", segment: "tutors", user: "tutors", payer: "tutors", geography: { place: "Accra" }, assumptions: [], question: null }];
    const r = await call(research, { explorationId: EX, routeId: "r1" });
    expect(r.status).toBe(200);
    expect(r.body.result.claims).toEqual([]);
    expect(r.body.result.note).toMatch(/No readable sources/);
  });
  it("another account cannot research my exploration", async () => {
    process.env.DISCOVERY_LIVE_RESEARCH = "1";
    h.uid = B;
    expect((await call(research, { explorationId: EX, routeId: "r1" })).status).toBe(404);
  });
});
