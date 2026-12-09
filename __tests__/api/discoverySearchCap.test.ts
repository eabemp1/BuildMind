/**
 * Discovery's live search: one Tavily Basic query per new run, a shared daily cap reserved atomically before the provider is called,
 * and a failure that is never mistaken for "no results". The provider, the page fetches and the model are mocked: no key, no network.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { FakeDb } from "../helpers/fakeAdmin";

const A = "0b328401-d620-482e-87b6-a2ad032cd683";
const EX = "eeeeeeee-0000-4000-8000-000000000001";
const h = vi.hoisted(() => ({ modelCalls: 0, db: null as unknown, pages: new Map<string, string | null>(), extract: (async () => ({ claims: [] })) as (p: string) => Promise<unknown> }));
vi.mock("@/app/api/ai/_planCheck", () => ({ getRouteUser: async () => ({ ok: true, userId: "0b328401-d620-482e-87b6-a2ad032cd683", plan: "free" }) }));
vi.mock("@/app/api/ai/_utils", () => ({ hasAdminEnv: () => true }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.db }));
vi.mock("@/app/api/ai/_usageGate", () => ({ gateAIUsage: async () => null, peekAIUsage: async () => null, chargeAIUsageGate: async () => ({ receipt: { charged: false, month: "2026-12", today: "2026-12-08" } }) }));
vi.mock("@/lib/ai-providers", () => ({ callModelJSON: (m: Array<{ content: string }>) => { h.modelCalls++; return h.extract(m[0].content); } }));
vi.mock("@/lib/webResearch", () => ({ fetchReadable: async (u: string) => { const t = h.pages.get(u); return t ? { title: "page", text: t, url: u } : null; } }));

import { POST as research } from "@/app/api/discovery/research/route";
import { inferMarkets } from "@/lib/discovery/markets";
import { routeFingerprint } from "@/lib/discovery/edits";
import { RESEARCH_RULES } from "@/lib/discovery/research";
import { dailyCap, reserveSearchSlot } from "@/lib/discovery/searchCap";
import type { MarketRoute } from "@/lib/discovery/types";
import { createHash } from "crypto";

const db = () => h.db as FakeDb;
const call = async (body: unknown = { explorationId: EX, routeId: route.id }) => {
  const r = await research(new Request("http://x/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
  return { status: r.status, body: await r.json() };
};
const route = inferMarkets({ idea: "payment app for market hawkers", geography: "Accra" })[0] as MarketRoute;
const PAGE = "In Accra, hawkers take mobile money transfers at the end of the day, according to Kofi Research, in a survey on 3 October 2026.";
const URLS = ["https://alpha.example.org/a", "https://beta.example.net/b"];
const TAVILY = { request_id: "req-fixture-1", usage: { credits: 1 }, results: URLS.map((u, i) => ({ title: `Result ${i}`, url: u, content: "snippet text", published_date: "2026-10-05" })) };
const key = () => createHash("sha1").update(`${routeFingerprint(route)}|rules${RESEARCH_RULES}`).digest("hex").slice(0, 12);
const usage = () => (db().rows("discovery_search_usage")[0]?.attempts ?? 0) as number;

let provider: ReturnType<typeof vi.fn>;
const ok = (body: unknown = TAVILY) => new Response(JSON.stringify(body), { status: 200 });
const tavilyCalls = () => provider.mock.calls.filter((c) => String(c[0]).includes("api.tavily.com"));

beforeEach(() => {
  process.env.NEXT_PUBLIC_DISCOVERY_ENABLED = "1"; process.env.DISCOVERY_LIVE_RESEARCH = "1"; process.env.TAVILY_API_KEY = "tvly-fixture";
  delete process.env.DISCOVERY_SEARCH_DAILY_CAP; delete process.env.DISCOVERY_EXTRACTION_FIXTURE; h.modelCalls = 0;
  provider = vi.fn(async () => ok()); vi.stubGlobal("fetch", provider);
  h.pages = new Map(URLS.map((u) => [u, PAGE])); h.extract = async () => ({ claims: [] });
  h.db = new FakeDb({ discovery_explorations: [{ id: EX, user_id: A, input: {}, routes: [route], updated_at: new Date(Date.now() - 1000).toISOString() }] });
});
afterEach(() => { vi.unstubAllGlobals(); for (const k of ["NEXT_PUBLIC_DISCOVERY_ENABLED", "DISCOVERY_LIVE_RESEARCH", "TAVILY_API_KEY", "DISCOVERY_SEARCH_DAILY_CAP", "DISCOVERY_EXTRACTION_FIXTURE"]) delete process.env[k]; });

describe("the daily cap", () => {
  it("is 10 by default and configurable; a bad value falls back to 10", () => {
    expect(dailyCap(undefined)).toBe(10);
    expect(dailyCap("3")).toBe(3);
    expect(dailyCap("0")).toBe(0);
    for (const bad of ["abc", "-1", "2.5", "100000", " "]) expect(dailyCap(bad)).toBe(10);
  });

  it("two simultaneous requests cannot both take the last slot", async () => {
    process.env.DISCOVERY_SEARCH_DAILY_CAP = "1";
    const [a, b] = await Promise.all([call(), call()]);
    expect(tavilyCalls()).toHaveLength(1);
    expect(usage()).toBe(1);
    const limited = [a, b].filter((r) => r.body.failure === "limit");
    expect(limited).toHaveLength(1);
    expect(limited[0].body.note).toBe("Daily search limit reached");
  });

  it("many concurrent requests never exceed the cap", async () => {
    process.env.DISCOVERY_SEARCH_DAILY_CAP = "3";
    await Promise.all(Array.from({ length: 12 }, () => call()));
    expect(tavilyCalls()).toHaveLength(3);
    expect(usage()).toBe(3);
  });

  it("the next request after the cap makes zero provider calls", async () => {
    process.env.DISCOVERY_SEARCH_DAILY_CAP = "1";
    await call();
    db().rows("discovery_explorations")[0].research = {}; // nothing saved: force a new run
    provider.mockClear();
    const r = await call();
    expect(r.body.failure).toBe("limit");
    expect(provider).not.toHaveBeenCalled(); // neither Tavily nor a page fetch
    expect(usage()).toBe(1);
  });

  it("a cap of 0 turns live search off", async () => {
    process.env.DISCOVERY_SEARCH_DAILY_CAP = "0";
    const r = await call();
    expect(r.body.failure).toBe("limit");
    expect(provider).not.toHaveBeenCalled();
  });

  it("when the counter is unavailable Tavily is not called", async () => {
    db().failReserve = true;
    const r = await call();
    expect(r.body.failure).toBe("unavailable");
    expect(r.body.note).toBe("Search unavailable");
    expect(provider).not.toHaveBeenCalled();
    expect(await reserveSearchSlot({ rpc: async () => { throw new Error("down"); } })).toBe("unavailable");
    expect(await reserveSearchSlot({ rpc: async () => ({ data: "x", error: null }) })).toBe("unavailable");
  });
});

describe("one query, no retry, no fallback", () => {
  it("a new run sends exactly one Tavily Basic query", async () => {
    await call();
    expect(tavilyCalls()).toHaveLength(1);
    const sent = JSON.parse(String(tavilyCalls()[0][1].body));
    expect(sent.search_depth).toBe("basic");
    expect(sent.query).toEqual(expect.any(String));
    expect(usage()).toBe(1);
  });

  it("a provider error is not retried and no other provider is tried", async () => {
    provider.mockImplementation(async () => new Response("boom", { status: 500 }));
    await call();
    expect(provider).toHaveBeenCalledTimes(1);
    expect(String(provider.mock.calls[0][0])).toContain("api.tavily.com");
  });
});

describe("reopening a saved result", () => {
  it("uses no slot and makes no provider call", async () => {
    process.env.DISCOVERY_SEARCH_DAILY_CAP = "1";
    const first = await call();
    expect(first.body.cached).toBe(false);
    expect(first.body.result.sourcesRead).toBe(2);
    expect(usage()).toBe(1);
    provider.mockClear();
    for (let i = 0; i < 3; i++) { const again = await call(); expect(again.body.cached).toBe(true); }
    expect(provider).not.toHaveBeenCalled();
    expect(usage()).toBe(1);
  });
});

describe("a failed search is not an empty search", () => {
  const SAVED = { claims: [{ id: "r1-0", section: "who", text: "kept", type: "current_demand", kind: "self_report", sourceUrl: URLS[0], publishedAt: null, observedAt: null, geography: "Accra", segment: "hawkers" }], hypotheses: [], sourcesRead: 2, partial: false, note: null, queries: [], leads: [], rules: RESEARCH_RULES };
  const saveOld = () => { db().rows("discovery_explorations")[0].research = { [route.id]: { key: key(), at: new Date(Date.now() - 3 * 24 * 3600 * 1000).toISOString(), result: SAVED } }; };

  it("a search that ran and found nothing says 'No readable sources'", async () => {
    provider.mockImplementation(async () => ok({ results: [] }));
    const r = await call();
    expect(r.body.failure).toBeUndefined();
    expect(r.body.result.note).toMatch(/No readable sources/);
    expect(r.body.result.sourcesRead).toBe(0);
  });

  it.each([
    ["a provider error (500)", async () => new Response("boom", { status: 500 })],
    ["a rate limit (429)", async () => new Response("slow down", { status: 429 })],
    ["an unreadable reply", async () => new Response("<html>", { status: 200 })],
    ["a network failure", async () => { throw new TypeError("fetch failed"); }],
    ["a timeout", async () => { const e = new Error("t"); e.name = "TimeoutError"; throw e; }],
  ])("%s says 'Search unavailable', never 'No readable sources', and is not saved", async (_n, impl) => {
    provider.mockImplementation(impl as never);
    const r = await call();
    expect(r.body.failure).toBe("unavailable");
    expect(r.body.note).toBe("Search unavailable");
    expect(JSON.stringify(r.body)).not.toMatch(/No readable sources/);
    expect(db().rows("discovery_explorations")[0].research ?? {}).toEqual({});
    expect(usage()).toBe(1); // the attempt is counted
  });

  it("no key is a failure too, and still not saved", async () => {
    delete process.env.TAVILY_API_KEY;
    const r = await call();
    expect(r.body.failure).toBe("unavailable");
  });

  it("existing evidence is kept, and returned, when the cap is reached", async () => {
    process.env.DISCOVERY_SEARCH_DAILY_CAP = "0";
    saveOld(); // three days old, so it is not served as a fresh cached result
    const r = await call();
    expect(r.body.failure).toBe("limit");
    expect(r.body.result.claims).toHaveLength(1);
    expect(provider).not.toHaveBeenCalled();
    expect((db().rows("discovery_explorations")[0].research as Record<string, { result: unknown }>)[route.id].result).toEqual(SAVED);
  });

  it("existing evidence is kept, and returned, when Tavily fails; the failure is not cached over it", async () => {
    saveOld();
    provider.mockImplementation(async () => new Response("boom", { status: 500 }));
    const r = await call();
    expect(r.body.failure).toBe("unavailable");
    expect(r.body.result.claims).toHaveLength(1);
    expect((db().rows("discovery_explorations")[0].research as Record<string, { result: unknown }>)[route.id].result).toEqual(SAVED);
  });

  it("a saved result from older evidence rules is not returned as existing evidence", async () => {
    process.env.DISCOVERY_SEARCH_DAILY_CAP = "0";
    db().rows("discovery_explorations")[0].research = { [route.id]: { key: key(), at: new Date().toISOString(), result: { ...SAVED, rules: RESEARCH_RULES - 1 } } };
    const r = await call();
    expect(r.body.failure).toBe("limit");
    expect(r.body.result).toBeNull();
  });

  it("a deadline timeout counts as unavailable too", async () => {
    vi.useFakeTimers();
    provider.mockImplementation(() => new Promise(() => {})); // never answers
    const p = call();
    await vi.advanceTimersByTimeAsync(26000);
    const r = await p;
    vi.useRealTimers();
    expect(r.body.failure).toBe("unavailable");
    expect(usage()).toBe(1);
  });
});


describe("one Basic search, auto-parameters off, with Tavily's own receipt", () => {
  const sent = () => JSON.parse(String(tavilyCalls()[0][1].body));

  it("the request is one Basic search with auto_parameters off and usage requested", async () => {
    await call();
    expect(tavilyCalls()).toHaveLength(1);
    expect(sent()).toMatchObject({ search_depth: "basic", auto_parameters: false, include_usage: true, include_answer: false, include_raw_content: false, max_results: 6 });
    expect(tavilyCalls()[0][1].headers.Authorization).toBe("Bearer tvly-fixture");
  });

  it("Tavily's request_id and usage.credits are captured, returned and saved with the result", async () => {
    const r = await call();
    expect(r.body.search).toEqual({ requestId: "req-fixture-1", credits: 1, usage: "reported", extraction: "model" });
    const saved = (db().rows("discovery_explorations")[0].research as Record<string, { result: { search: unknown } }>)[route.id].result;
    expect(saved.search).toEqual(r.body.search);
    const again = await call(); // reopening shows the same receipt and makes no call
    expect(again.body.cached).toBe(true);
    expect(again.body.result.search).toEqual(r.body.search);
    expect(tavilyCalls()).toHaveLength(1);
  });

  it.each([
    ["no usage and no id", { results: TAVILY.results }, { requestId: null, credits: null }],
    ["an id but no usage", { request_id: "req-9", results: TAVILY.results }, { requestId: "req-9", credits: null }],
    ["usage but no id", { usage: { credits: 1 }, results: TAVILY.results }, { requestId: null, credits: 1 }],
    ["usage without credits", { request_id: "req-9", usage: {}, results: TAVILY.results }, { requestId: "req-9", credits: null }],
    ["credits that are not a number", { request_id: "req-9", usage: { credits: "1" }, results: TAVILY.results }, { requestId: "req-9", credits: null }],
    ["negative credits", { request_id: "req-9", usage: { credits: -1 }, results: TAVILY.results }, { requestId: "req-9", credits: null }],
  ])("%s: usage is reported as unknown unless credits came back, the search still counts, and nothing is retried", async (_n, body, expected) => {
    provider.mockImplementation(async () => ok(body));
    const r = await call();
    expect(r.body.failure).toBeUndefined();
    expect(r.body.result.sourcesRead).toBe(2);
    expect(r.body.search).toMatchObject({ ...expected, usage: expected.credits === null ? "unknown" : "reported" });
    expect(tavilyCalls()).toHaveLength(1); // a missing receipt is not a reason to ask again
    expect(usage()).toBe(1);
  });

  it("a failed search reports usage as unknown (no receipt), makes one call and is not retried", async () => {
    provider.mockImplementation(async () => new Response("boom", { status: 500 }));
    const r = await call();
    expect(r.body.failure).toBe("unavailable");
    expect(r.body.search).toEqual({ requestId: null, credits: null, usage: "unknown", extraction: "model" });
    expect(tavilyCalls()).toHaveLength(1);
  });
});

describe("the staging probe's fixed extraction", () => {
  it("with the fixture on, a successful search never calls the model", async () => {
    process.env.DISCOVERY_EXTRACTION_FIXTURE = "1";
    const r = await call();
    expect(r.body.result.sourcesRead).toBe(2);
    expect(r.body.result.claims).toEqual([]);
    expect(r.body.search.extraction).toBe("fixture");
    expect(h.modelCalls).toBe(0);
    expect(tavilyCalls()).toHaveLength(1);
  });

  it("with it off (the default), the model is used as before", async () => {
    await call();
    expect(h.modelCalls).toBe(1);
  });
});
