/**
 * What a Discovery research request spends, and in what order. Two different things are spent: the founder's AI allowance
 * (ai_usage_by_day / ai_usage_by_month) and a slot from the shared daily search cap (discovery_search_usage). This file asserts the
 * COUNTERS, not the messages: the real route, the real allowance check and charge (only the atomic counter function is a stand-in),
 * the real Tavily client, with a mocked provider, page fetches and model. No key, no network.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { FakeDb } from "../helpers/fakeAdmin";

const A = "0b328401-d620-482e-87b6-a2ad032cd683";
const EX = "eeeeeeee-0000-4000-8000-000000000001";
const h = vi.hoisted(() => ({ db: null as unknown, order: [] as string[], refuseSpend: false, spendThrows: false, v2Missing: false, legacyCharges: 0, plan: "free", pages: new Map<string, string | null>() }));
vi.mock("@/app/api/ai/_planCheck", () => ({ getRouteUser: async () => ({ ok: true, userId: "0b328401-d620-482e-87b6-a2ad032cd683", plan: "free" }) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.db }));
vi.mock("@/lib/server/plan", () => ({ getPlanContext: async () => ({ plan: h.plan, trial: false }), getEffectivePlan: async () => h.plan }));
vi.mock("@/lib/server/aiBudget", () => ({ checkBudget: async () => ({ allowed: true }), recordCall: async () => {} }));
vi.mock("@/lib/ai-providers", () => ({ callModel: async () => "", callModelJSON: async () => ({ claims: [] }), hasAIProvider: () => true }));
vi.mock("@/lib/webResearch", () => ({ fetchReadable: async (u: string) => { const t = h.pages.get(u); return t ? { title: "page", text: t, url: u } : null; } }));
// bm_ai_usage_spend as the app sees it: one atomic step that checks both limits and counts. Its SQL is not part of this PR.
vi.mock("@/lib/server/aiUsageStore", async () => {
  const actual = await vi.importActual<typeof import("@/lib/server/aiUsageStore")>("@/lib/server/aiUsageStore");
  return {
    ...actual,
    spendAIUsage: async (a: { userId: string; feature: string; month: string; today: string; monthlyLimit: number; dailyLimit: number }) => {
      h.order.push("spend");
      const db = h.db as FakeDb;
      if (h.spendThrows) throw new Error("counter down");
      if (h.v2Missing) {
        // bm_ai_usage_spend not deployed: exactly what the real spendAIUsage does (see aiUsageStore.test.ts).
        if ((a as { v2Only?: boolean }).v2Only) throw new actual.AIUsageUnavailableError();
        h.legacyCharges++; return { ok: true, monthly: 1, mode: "legacy" };
      }
      if (h.refuseSpend) { h.refuseSpend = false; return { ok: false, blocked: "daily" }; }
      const get = (t: string, k: string, v: string) => db.rows(t).find((r) => r.user_id === a.userId && r[k] === v && r.feature === a.feature) ?? (db.rows(t).push({ user_id: a.userId, [k]: v, feature: a.feature, count: 0 }), db.rows(t)[db.rows(t).length - 1]);
      const d = get("ai_usage_by_day", "date", a.today), m = get("ai_usage_by_month", "month", a.month);
      if (a.dailyLimit !== -1 && (d.count as number) >= a.dailyLimit) return { ok: false, blocked: "daily" };
      if (a.monthlyLimit !== -1 && (m.count as number) >= a.monthlyLimit) return { ok: false, blocked: "monthly" };
      d.count = (d.count as number) + 1; m.count = (m.count as number) + 1;
      return { ok: true, monthly: m.count, mode: "v2" };
    },
  };
});

import { POST as research } from "@/app/api/discovery/research/route";
import { inferMarkets } from "@/lib/discovery/markets";
import { routeFingerprint } from "@/lib/discovery/edits";
import { RESEARCH_RULES } from "@/lib/discovery/research";
import type { MarketRoute } from "@/lib/discovery/types";
import { createHash } from "crypto";

const route = inferMarkets({ idea: "payment app for market hawkers", geography: "Accra" })[0] as MarketRoute;
const URLS = ["https://alpha.example.org/a", "https://beta.example.net/b"];
const PAGE = "In Accra, hawkers take mobile money transfers at the end of the day, according to Kofi Research, in a survey on 3 October 2026.";
const db = () => h.db as FakeDb;
const NOW = new Date();
const TODAY = NOW.toISOString().slice(0, 10), MONTH = TODAY.slice(0, 7);
const call = async () => { const r = await research(new Request("http://x/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ explorationId: EX, routeId: route.id }) })); return { status: r.status, body: await r.json() }; };
const key = () => createHash("sha1").update(`${routeFingerprint(route)}|rules${RESEARCH_RULES}`).digest("hex").slice(0, 12);

let provider: ReturnType<typeof vi.fn>;
const okBody = (results: unknown[] = URLS.map((u, i) => ({ title: `R${i}`, url: u, content: "snippet" }))) => new Response(JSON.stringify({ results }), { status: 200 });
const tavily = () => provider.mock.calls.filter((c) => String(c[0]).includes("api.tavily.com")).length;
/** Everything a request can spend, read from the stores. */
const spent = () => ({
  slots: Number(db().rows("discovery_search_usage")[0]?.attempts ?? 0),
  day: Number(db().rows("ai_usage_by_day").find((r) => r.user_id === A && r.date === TODAY)?.count ?? 0),
  month: Number(db().rows("ai_usage_by_month").find((r) => r.user_id === A && r.month === MONTH)?.count ?? 0),
  tavily: tavily(),
});
const setAllowance = (day: number, month = day) => {
  db().rows("ai_usage_by_day").splice(0); db().rows("ai_usage_by_month").splice(0);
  db().rows("ai_usage_by_day").push({ user_id: A, date: TODAY, feature: "general", count: day });
  db().rows("ai_usage_by_month").push({ user_id: A, month: MONTH, feature: "general", count: month });
};

beforeEach(() => {
  process.env.NEXT_PUBLIC_DISCOVERY_ENABLED = "1"; process.env.DISCOVERY_LIVE_RESEARCH = "1"; process.env.TAVILY_API_KEY = "tvly-fixture";
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://localhost"; process.env.SUPABASE_SERVICE_ROLE_KEY = "test";
  delete process.env.DISCOVERY_SEARCH_DAILY_CAP;
  h.order = []; h.refuseSpend = false; h.spendThrows = false; h.v2Missing = false; h.legacyCharges = 0; h.plan = "free"; h.pages = new Map(URLS.map((u) => [u, PAGE]));
  provider = vi.fn(async (u: unknown) => { h.order.push("tavily"); void u; return okBody(); }); vi.stubGlobal("fetch", provider);
  h.db = new FakeDb({ discovery_explorations: [{ id: EX, user_id: A, input: {}, routes: [route], updated_at: new Date(Date.now() - 1000).toISOString() }] });
  const reserve = db().rpc.bind(db());
  db().rpc = (async (fn: string, a: Record<string, unknown>) => { if (fn === "reserve_discovery_search") h.order.push("reserve"); return reserve(fn, a); }) as never;
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); for (const k of ["NEXT_PUBLIC_DISCOVERY_ENABLED", "DISCOVERY_LIVE_RESEARCH", "TAVILY_API_KEY", "DISCOVERY_SEARCH_DAILY_CAP", "NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]) delete process.env[k]; });

describe("a new run spends one slot, one allowance unit and one provider call, in that order", () => {
  it("counters and order", async () => {
    const r = await call();
    expect(r.body.cached).toBe(false);
    expect(spent()).toEqual({ slots: 1, day: 1, month: 1, tavily: 1 });
    expect(h.order).toEqual(["reserve", "spend", "tavily"]); // the slot is taken before the charge, and both before the provider
  });

  it("a successful search that found nothing still counts: it ran", async () => {
    provider.mockImplementation(async () => okBody([]));
    const r = await call();
    expect(r.body.result.note).toMatch(/No readable sources/);
    expect(spent()).toEqual({ slots: 1, day: 1, month: 1, tavily: 1 });
  });
});

describe("a request that cannot search spends nothing", () => {
  it("a fresh cached result: no slot, no allowance, no provider call (three reopenings)", async () => {
    await call();
    const before = spent();
    h.order = [];
    for (let i = 0; i < 3; i++) expect((await call()).body.cached).toBe(true);
    expect(spent()).toEqual(before);
    expect(h.order).toEqual([]);
  });

  it("the daily cap is reached: the founder's allowance is NOT charged, no further slot is taken, no provider call", async () => {
    process.env.DISCOVERY_SEARCH_DAILY_CAP = "1";
    await call(); // takes the only slot
    db().rows("discovery_explorations")[0].research = {};
    const before = spent();
    h.order = [];
    const r = await call();
    expect(r.body.failure).toBe("limit");
    expect(spent()).toEqual(before); // allowance and slots unchanged, tavily still 1
    expect(h.order).toEqual(["reserve"]); // the cap was asked; the charge and the provider never happened
  });

  it("the counter is unavailable: no allowance charged, no provider call", async () => {
    db().failReserve = true;
    const r = await call();
    expect(r.body.failure).toBe("unavailable");
    expect(spent()).toEqual({ slots: 0, day: 0, month: 0, tavily: 0 });
    expect(h.order).toEqual(["reserve"]);
  });

  it("a cap of 0 charges nothing", async () => {
    process.env.DISCOVERY_SEARCH_DAILY_CAP = "0";
    await call();
    expect(spent()).toEqual({ slots: 0, day: 0, month: 0, tavily: 0 });
  });

  it("no Tavily key: no slot, no allowance, no provider call", async () => {
    delete process.env.TAVILY_API_KEY;
    const r = await call();
    expect(r.body.failure).toBe("unavailable");
    expect(spent()).toEqual({ slots: 0, day: 0, month: 0, tavily: 0 });
    expect(h.order).toEqual([]);
  });
});

describe("an ineligible founder never takes a search slot", () => {
  it("daily allowance used up: refused (429), no slot, no further charge, no provider call", async () => {
    setAllowance(3, 3); // free: 3 a day
    const r = await call();
    expect(r.status).toBe(429);
    expect(spent()).toEqual({ slots: 0, day: 3, month: 3, tavily: 0 });
    expect(h.order).toEqual([]); // not even the cap was asked, let alone the charge
  });

  it("monthly allowance used up: the same", async () => {
    setAllowance(0, 30);
    const r = await call();
    expect(r.status).toBe(429);
    expect(spent()).toEqual({ slots: 0, day: 0, month: 30, tavily: 0 });
    expect(h.order).toEqual([]);
  });

  it("allowance counters unreadable for a free account: refused (503) before any slot is taken", async () => {
    const from = db().from.bind(db());
    db().from = ((t: string) => (t === "ai_usage_by_day" ? { select: () => ({ eq: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: { message: "down" } }) }) }) }) }) } : from(t))) as never;
    const r = await call();
    expect(r.status).toBe(503);
    expect(spent().slots).toBe(0);
    expect(spent().tavily).toBe(0);
    expect(h.order).toEqual([]);
  });

  it("when the plan has room, the last unit is usable: 2 of 3 today still searches", async () => {
    setAllowance(2, 2);
    expect((await call()).body.cached).toBe(false);
    expect(spent()).toEqual({ slots: 1, day: 3, month: 3, tavily: 1 });
  });

  it("allowance refused at the charge although the check passed (a race): the slot is used, nothing is charged, no provider call", async () => {
    h.refuseSpend = true;
    const r = await call();
    expect(r.status).toBe(429);
    expect(spent()).toEqual({ slots: 1, day: 0, month: 0, tavily: 0 });
    expect(h.order).toEqual(["reserve", "spend"]);
  });
});

describe("a failed search", () => {
  it("counts the attempt (the slot) but gives the founder's allowance back, and is not retried", async () => {
    setAllowance(1, 1);
    provider.mockImplementation(async () => { h.order.push("tavily"); return new Response("boom", { status: 500 }); });
    const r = await call();
    expect(r.body.failure).toBe("unavailable");
    expect(spent()).toEqual({ slots: 1, day: 1, month: 1, tavily: 1 }); // allowance back to where it was; one attempt, one slot
    expect(h.order.filter((x) => x === "tavily")).toHaveLength(1);
    expect(db().rows("discovery_explorations")[0].research ?? {}).toEqual({});
  });

  it("a timeout is the same", async () => {
    provider.mockImplementation(async () => { const e = new Error("t"); e.name = "TimeoutError"; throw e; });
    const r = await call();
    expect(r.body.failure).toBe("unavailable");
    expect(spent()).toEqual({ slots: 1, day: 0, month: 0, tavily: 1 });
  });
});

describe("simultaneous requests", () => {
  it("two at once for the last slot: one searches and is charged once; the other spends nothing", async () => {
    process.env.DISCOVERY_SEARCH_DAILY_CAP = "1";
    const [a, b] = await Promise.all([call(), call()]);
    expect([a, b].filter((r) => r.body.failure === "limit")).toHaveLength(1);
    expect(spent()).toEqual({ slots: 1, day: 1, month: 1, tavily: 1 });
  });

  it("many at once with room for 3 slots: exactly 3 searches, 3 allowance units, never more", async () => {
    process.env.DISCOVERY_SEARCH_DAILY_CAP = "3";
    await Promise.all(Array.from({ length: 9 }, () => call()));
    const s = spent();
    expect(s.slots).toBe(3);
    expect(s.tavily).toBe(3);
    expect(s.day).toBe(3); // free allowance is 3 a day: the charge and the cap agree
  });
});

describe("the refund is bound to the confirmed charge and the UTC day and month it was counted in", () => {
  const rowAt = (table: "ai_usage_by_day" | "ai_usage_by_month", k: string) => Number(db().rows(table).find((r) => r.user_id === A && (r.date === k || r.month === k))?.count ?? 0);
  const seed = (rows: Array<["ai_usage_by_day" | "ai_usage_by_month", string, number]>) => {
    db().rows("ai_usage_by_day").splice(0); db().rows("ai_usage_by_month").splice(0);
    for (const [t, k, n] of rows) db().rows(t).push({ user_id: A, [t === "ai_usage_by_day" ? "date" : "month"]: k, feature: "general", count: n });
  };
  /** The provider fails, but only after the clock has moved to `after`. */
  const failAfter = (after: string) => provider.mockImplementation(async () => { h.order.push("tavily"); vi.setSystemTime(new Date(after)); return new Response("boom", { status: 500 }); });

  it("a search that straddles midnight refunds the day it was charged, not the new day", async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-12-08T23:59:58Z"));
    seed([["ai_usage_by_day", "2026-12-08", 1], ["ai_usage_by_day", "2026-12-09", 2], ["ai_usage_by_month", "2026-12", 7]]);
    failAfter("2026-12-09T00:00:03Z");
    const r = await call();
    expect(r.body.failure).toBe("unavailable");
    expect(rowAt("ai_usage_by_day", "2026-12-08")).toBe(1); // charged to 2, refunded to 1
    expect(rowAt("ai_usage_by_day", "2026-12-09")).toBe(2); // the new day was never touched
    expect(rowAt("ai_usage_by_month", "2026-12")).toBe(7);
  });

  it("a search that straddles the end of the month refunds the month it was charged", async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-12-31T23:59:58Z"));
    seed([["ai_usage_by_day", "2026-12-31", 0], ["ai_usage_by_month", "2026-12", 4], ["ai_usage_by_month", "2027-01", 9], ["ai_usage_by_day", "2027-01-01", 9]]);
    failAfter("2027-01-01T00:00:03Z");
    await call();
    expect(rowAt("ai_usage_by_month", "2026-12")).toBe(4); // 4 -> 5 -> 4
    expect(rowAt("ai_usage_by_month", "2027-01")).toBe(9);
    expect(rowAt("ai_usage_by_day", "2026-12-31")).toBe(0);
    expect(rowAt("ai_usage_by_day", "2027-01-01")).toBe(9);
  });

  it("without crossing midnight it refunds exactly one unit", async () => {
    seed([["ai_usage_by_day", TODAY, 2], ["ai_usage_by_month", MONTH, 6]]);
    provider.mockImplementation(async () => new Response("boom", { status: 500 }));
    await call();
    expect(rowAt("ai_usage_by_day", TODAY)).toBe(2);
    expect(rowAt("ai_usage_by_month", MONTH)).toBe(6);
  });

  it("a request where no charge succeeded is not searched at all, whatever the plan: a paid account is NOT let through uncounted", async () => {
    h.plan = "builder"; h.spendThrows = true;
    seed([["ai_usage_by_day", TODAY, 5], ["ai_usage_by_month", MONTH, 5]]);
    const r = await call();
    expect(r.status).toBe(503);
    expect(r.body.error).toMatch(/usage tracking is temporarily unavailable/i);
    expect(spent().tavily).toBe(0);
    expect(rowAt("ai_usage_by_day", TODAY)).toBe(5); // nothing charged, nothing refunded
    expect(rowAt("ai_usage_by_month", MONTH)).toBe(5);
  });

  it("legacy fallback: if only the legacy shared counters exist, Discovery stops before Tavily and charges neither counter", async () => {
    h.v2Missing = true;
    seed([["ai_usage_by_day", TODAY, 1], ["ai_usage_by_month", MONTH, 1]]);
    const r = await call();
    expect(r.status).toBe(503);
    expect(r.body.error).toMatch(/usage tracking is temporarily unavailable/i);
    expect(spent().tavily).toBe(0);
    expect(h.legacyCharges).toBe(0); // the legacy counter was never charged, so there is nothing a refund could miss
    expect(rowAt("ai_usage_by_day", TODAY)).toBe(1);
    expect(h.order).toEqual(["reserve", "spend"]);
  });

  it("legacy fallback with the per-bucket tables unreadable (a real legacy database): refused before even a slot is taken", async () => {
    h.v2Missing = true; h.plan = "builder";
    const from = db().from.bind(db());
    db().from = ((t: string) => (t.startsWith("ai_usage_by") ? { select: () => ({ eq: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: { message: "relation does not exist" } }) }) }) }) }) } : from(t))) as never;
    const r = await call();
    expect(r.status).toBe(503);
    expect(spent().slots).toBe(0);
    expect(spent().tavily).toBe(0);
    expect(h.order).toEqual([]);
    expect(h.legacyCharges).toBe(0);
  });

  it("a charge refused at the last moment refunds nothing either", async () => {
    seed([["ai_usage_by_day", TODAY, 2], ["ai_usage_by_month", MONTH, 2]]);
    h.refuseSpend = true;
    await call();
    expect(rowAt("ai_usage_by_day", TODAY)).toBe(2);
    expect(rowAt("ai_usage_by_month", MONTH)).toBe(2);
  });

  it("a free account whose counter is down is refused before any search, so there is nothing to refund", async () => {
    h.spendThrows = true;
    seed([["ai_usage_by_day", TODAY, 1], ["ai_usage_by_month", MONTH, 1]]);
    const r = await call();
    expect(r.status).toBe(503);
    expect(spent().tavily).toBe(0);
    expect(rowAt("ai_usage_by_day", TODAY)).toBe(1);
  });

  it("a successful search is not refunded", async () => {
    seed([["ai_usage_by_day", TODAY, 1], ["ai_usage_by_month", MONTH, 1]]);
    await call();
    expect(rowAt("ai_usage_by_day", TODAY)).toBe(2);
    expect(rowAt("ai_usage_by_month", MONTH)).toBe(2);
  });
});
