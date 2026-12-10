/**
 * Opt-in (PG_URL, scratch database only): the real research route against real Postgres for the daily search slot.
 * Proves, without touching staging's one daily slot and with no provider key: a fresh search after the cap makes no provider call,
 * and reopening a saved result uses no slot and no call. Tavily, page fetches and the model are mocked; the allowance gate is stubbed (covered elsewhere).
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll, afterEach } from "vitest";
import { makePgAdmin } from "../helpers/pgAdmin";

const A = "0b328401-d620-482e-87b6-a2ad032cd683";
const EX = "eeeeeeee-0000-4000-8000-000000000001";
const URL_ = process.env.PG_URL;
const SAFE = /(verify|scratch|test|tmp)/i;
const suite = URL_ ? describe : describe.skip;
const h = vi.hoisted(() => ({ db: null as unknown, modelCalls: 0 }));
vi.mock("@/app/api/ai/_planCheck", () => ({ getRouteUser: async () => ({ ok: true, userId: "0b328401-d620-482e-87b6-a2ad032cd683", plan: "free" }) }));
vi.mock("@/app/api/ai/_utils", () => ({ hasAdminEnv: () => true }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.db }));
vi.mock("@/app/api/ai/_usageGate", () => ({ gateAIUsage: async () => null, peekAIUsage: async () => null, chargeAIUsageGate: async () => ({ receipt: { charged: false, month: "2026-12", today: "2026-12-09" } }) }));
vi.mock("@/lib/ai-providers", () => ({ callModelJSON: async () => { h.modelCalls++; return { claims: [] }; } }));
vi.mock("@/lib/webResearch", () => ({ fetchReadable: async (u: string) => ({ title: "page", text: "In Accra, hawkers take mobile money at the end of the day, according to Kofi Research, in a survey on 3 October 2026.", url: u }) }));

import { POST as research } from "@/app/api/discovery/research/route";
import { inferMarkets } from "@/lib/discovery/markets";
import type { MarketRoute } from "@/lib/discovery/types";

const route = inferMarkets({ idea: "payment app for market hawkers", geography: "Accra" })[0] as MarketRoute;
const URLS = ["https://alpha.example.org/a", "https://beta.example.net/b"];
const TAVILY = { request_id: "req-pg-1", usage: { credits: 1 }, results: URLS.map((u, i) => ({ title: `Result ${i}`, url: u, content: "snippet", published_date: "2026-10-05" })) };
let admin: ReturnType<typeof makePgAdmin>;
let provider: ReturnType<typeof vi.fn>;
const q = (sql: string, p: unknown[] = []) => admin.pool.query(sql, p).then((r: { rows: Record<string, unknown>[] }) => r.rows);
const call = async () => { const r = await research(new Request("http://x/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ explorationId: EX, routeId: route.id }) })); return { status: r.status, body: await r.json() }; };
const attempts = async () => Number((await q("select coalesce(sum(attempts),0) as n from discovery_search_usage"))[0].n);
const tavilyCalls = () => provider.mock.calls.filter((c) => String(c[0]).includes("api.tavily.com"));
const reset = async () => {
  await q("truncate discovery_explorations, discovery_search_usage cascade");
  await q("insert into auth.users (id) values ($1) on conflict do nothing", [A]);
  await q("insert into discovery_explorations (id, user_id, input, routes, updated_at) values ($1,$2,'{}'::jsonb,$3::jsonb, now() - interval '1 minute')", [EX, A, JSON.stringify([route])]);
};

suite("discovery search slot on real Postgres (route level, scratch database)", () => {
  beforeAll(async () => {
    admin = makePgAdmin(URL_!); h.db = admin;
    const [r] = await q("select current_database() as d"); if (!SAFE.test(String(r.d))) throw new Error(`Refusing to truncate tables in "${r.d}"`);
  });
  afterAll(async () => { await admin.end(); });
  beforeEach(async () => {
    process.env.NEXT_PUBLIC_DISCOVERY_ENABLED = "1"; process.env.DISCOVERY_LIVE_RESEARCH = "1"; process.env.TAVILY_API_KEY = "tvly-fixture";
    process.env.DISCOVERY_SEARCH_DAILY_CAP = "1"; process.env.DISCOVERY_EXTRACTION_FIXTURE = "1"; h.modelCalls = 0;
    provider = vi.fn(async () => new Response(JSON.stringify(TAVILY), { status: 200 })); vi.stubGlobal("fetch", provider);
    await reset();
  });
  afterEach(() => { vi.unstubAllGlobals(); for (const k of ["NEXT_PUBLIC_DISCOVERY_ENABLED", "DISCOVERY_LIVE_RESEARCH", "TAVILY_API_KEY", "DISCOVERY_SEARCH_DAILY_CAP", "DISCOVERY_EXTRACTION_FIXTURE"]) delete process.env[k]; });

  it("one slot, one Tavily call, the receipt saved; the fixture means no model call", async () => {
    const r = await call();
    expect(r.body.cached).toBe(false);
    expect(r.body.search).toEqual({ requestId: "req-pg-1", credits: 1, usage: "reported", extraction: "fixture" });
    expect(tavilyCalls()).toHaveLength(1);
    expect(await attempts()).toBe(1);
    expect(h.modelCalls).toBe(0);
  });

  it("reopening a saved result uses no slot and makes no provider call (5 reopens)", async () => {
    await call();
    provider.mockClear();
    for (let i = 0; i < 5; i++) expect((await call()).body.cached).toBe(true);
    expect(provider).not.toHaveBeenCalled();
    expect(await attempts()).toBe(1);
  });

  it("a fresh search after the cap makes no provider call and takes no further slot", async () => {
    await call();
    await q("update discovery_explorations set research = null where id = $1", [EX]); // nothing saved: a genuinely fresh search
    provider.mockClear();
    const r = await call();
    expect(r.body.failure).toBe("limit");
    expect(r.body.note).toBe("Daily search limit reached");
    expect(provider).not.toHaveBeenCalled(); // neither Tavily nor a page fetch
    expect(await attempts()).toBe(1);
  });

  it("simultaneous fresh searches on a cap of 1: exactly one Tavily call", async () => {
    const rs = await Promise.all(Array.from({ length: 6 }, () => call()));
    expect(tavilyCalls()).toHaveLength(1);
    const kinds = rs.map((r) => r.body.failure ?? (r.body.cached ? "cached" : "ran"));
    expect(kinds.filter((k) => k === "ran")).toHaveLength(1); // the rest hit the cap or arrived after the save and were served from it
    expect(kinds.every((k) => ["ran", "limit", "cached"].includes(k))).toBe(true);
    expect(await attempts()).toBe(1);
  });
});
