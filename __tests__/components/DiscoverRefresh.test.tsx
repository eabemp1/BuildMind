// @vitest-environment jsdom
/**
 * Signed in, a saved Discovery evidence card reopens after a page refresh, and the refresh costs nothing.
 * The real Discover screen is mounted twice (the second mount is the refresh, reading ?e= from the address), and its fetches go to the
 * real GET /api/discovery/explore and POST /api/discovery/research handlers over a seeded in-memory database. Fixtures only:
 * every outside call (Tavily, page fetches, the model) throws, so any provider call fails the test.
 */
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { FakeDb } from "../helpers/fakeAdmin";

const A = "0b328401-d620-482e-87b6-a2ad032cd683";
const EX = "eeeeeeee-0000-4000-8000-000000000001";
const h = vi.hoisted(() => ({ db: null as unknown, modelCalls: 0, providerCalls: 0, signedIn: true }));
vi.mock("@/app/api/ai/_planCheck", () => ({ getRouteUser: async () => (h.signedIn ? { ok: true, userId: "0b328401-d620-482e-87b6-a2ad032cd683", plan: "free" } : null) }));
vi.mock("@/app/api/ai/_utils", () => ({ hasAdminEnv: () => true }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.db }));
vi.mock("@/app/api/ai/_usageGate", () => ({ gateAIUsage: async () => null, peekAIUsage: async () => null, chargeAIUsageGate: async () => ({ receipt: { charged: false, month: "2026-12", today: "2026-12-09" } }) }));
vi.mock("@/lib/ai-providers", () => ({ callModelJSON: async () => { h.modelCalls++; throw new Error("model must not be called"); } }));
vi.mock("@/lib/webResearch", () => ({ fetchReadable: async () => { h.providerCalls++; throw new Error("page fetch must not happen"); } }));
vi.mock("@/lib/queries", () => ({ useProjectsQuery: () => ({ data: [] }) }));
vi.mock("next/link", () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));

import DiscoverApp from "@/components/discover/DiscoverApp";
import { GET as reopen } from "@/app/api/discovery/explore/route";
import { POST as research } from "@/app/api/discovery/research/route";
import { inferMarkets } from "@/lib/discovery/markets";
import { routeFingerprint } from "@/lib/discovery/edits";
import { researchKey } from "@/lib/discovery/server";
import { RESEARCH_RULES } from "@/lib/discovery/research";
import type { MarketRoute } from "@/lib/discovery/types";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as unknown as { React: typeof React }).React = React;

const route = inferMarkets({ idea: "payment app for market hawkers", geography: "Accra" })[0] as MarketRoute;
const day = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
const CLAIM_TEXT = "Hawkers in Accra settle their takings by mobile money transfer at the end of each day.";
const SAVED = {
  claims: [{ id: "r1-0", section: "who", text: CLAIM_TEXT, type: "current_demand", kind: "self_report", sourceUrl: "https://alpha.example.org/a", publishedAt: day(20), observedAt: day(30), geography: "Accra", segment: "hawkers", quote: "hawkers take mobile money transfers at the end of the day" }],
  hypotheses: [], sourcesRead: 2, partial: false, note: null, queries: [], leads: [], rules: RESEARCH_RULES,
};
const seed = (over: Record<string, unknown> = {}) => new FakeDb({
  discovery_explorations: [{ id: EX, user_id: A, input: { idea: "payment app for market hawkers", geography: "Accra" }, routes: [route], updated_at: new Date().toISOString(), research: { [route.id]: { key: researchKey(routeFingerprint(route)), at: new Date(Date.now() - 3 * 86400000).toISOString(), result: SAVED } }, ...over }],
  discovery_search_usage: [{ day: new Date().toISOString().slice(0, 10), attempts: 3 }],
});
const db = () => h.db as FakeDb;
const counter = () => JSON.stringify(db().rows("discovery_search_usage"));

let calls: Array<{ method: string; url: string }>;
let root: Root; let host: HTMLDivElement;
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async () => { host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host); await act(async () => root.render(<DiscoverApp />)); await flush(); await flush(); };
const unmount = async () => { await act(async () => root.unmount()); host.remove(); };

beforeEach(() => {
  process.env.NEXT_PUBLIC_DISCOVERY_ENABLED = "1"; process.env.DISCOVERY_LIVE_RESEARCH = "1"; process.env.TAVILY_API_KEY = "tvly-fixture"; process.env.DISCOVERY_SEARCH_DAILY_CAP = "3";
  h.db = seed(); h.modelCalls = 0; h.providerCalls = 0; h.signedIn = true; calls = [];
  window.history.replaceState(null, "", `/discover?e=${EX}`);
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    const method = init?.method ?? "GET"; calls.push({ method, url });
    if (url.startsWith("/api/discovery/explore") && method === "GET") return reopen(new Request(`http://x${url}`));
    if (url === "/api/discovery/research") return research(new Request("http://x/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: init!.body }));
    h.providerCalls++; throw new Error(`unexpected outside call: ${url}`); // Tavily or anything else
  }));
});
afterEach(async () => { await unmount(); vi.unstubAllGlobals(); for (const k of ["NEXT_PUBLIC_DISCOVERY_ENABLED", "DISCOVERY_LIVE_RESEARCH", "TAVILY_API_KEY", "DISCOVERY_SEARCH_DAILY_CAP"]) delete process.env[k]; });

describe("refreshing a signed-in Discover page", () => {
  it("reopens the same saved evidence card and the search counter does not move", async () => {
    const before = counter();
    await mount(); // the refresh
    expect(host.textContent).toContain(CLAIM_TEXT);
    expect(host.textContent).toContain(route.label);
    expect(calls).toEqual([{ method: "GET", url: `/api/discovery/explore?id=${EX}` }]); // a read, never a search
    expect(counter()).toBe(before);
    expect(h.providerCalls).toBe(0); expect(h.modelCalls).toBe(0);
    // refresh again: still the same card, still nothing spent
    await unmount(); await mount();
    expect(host.textContent).toContain(CLAIM_TEXT);
    expect(counter()).toBe(before);
    expect(calls.every((c) => c.method === "GET")).toBe(true);
  });

  it("reopening a day-old result through the research route is also free: no slot, no call", async () => {
    h.db = seed({ research: { [route.id]: { key: researchKey(routeFingerprint(route)), at: new Date(Date.now() - 3600000).toISOString(), result: SAVED } } }); // saved within the 24h cache window
    const before = counter();
    const r = await research(new Request("http://x/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ explorationId: EX, routeId: route.id }) }));
    const b = await r.json();
    expect(b.cached).toBe(true);
    expect(b.result.claims[0].text).toBe(CLAIM_TEXT);
    expect(counter()).toBe(before);
    expect(h.providerCalls).toBe(0);
  });

  it("evidence from older rules, or for edited assumptions, is not shown after a refresh", async () => {
    h.db = seed({ research: { [route.id]: { key: researchKey(routeFingerprint(route)), at: new Date().toISOString(), result: { ...SAVED, rules: RESEARCH_RULES - 1 } } } });
    await mount();
    expect(host.textContent).not.toContain(CLAIM_TEXT);
    expect(host.textContent).toContain(route.label); // the exploration itself still reopens
    await unmount();
    h.db = seed({ research: { [route.id]: { key: "stale-key-0000", at: new Date().toISOString(), result: SAVED } } });
    await mount();
    expect(host.textContent).not.toContain(CLAIM_TEXT);
  });

  it("another person's exploration, a signed-out visitor and a bad id reopen nothing", async () => {
    h.db = seed({ user_id: "99999999-0000-4000-8000-000000000009" });
    await mount(); expect(host.textContent).not.toContain(CLAIM_TEXT); await unmount();
    h.db = seed(); h.signedIn = false;
    await mount(); expect(host.textContent).not.toContain(CLAIM_TEXT); await unmount();
    h.signedIn = true; window.history.replaceState(null, "", "/discover?e=not-a-uuid");
    await mount(); expect(host.textContent).not.toContain(CLAIM_TEXT);
    expect(h.providerCalls).toBe(0);
  });

  it("with no ?e= in the address the page opens empty and makes no request", async () => {
    window.history.replaceState(null, "", "/discover");
    await mount();
    expect(calls).toEqual([]);
    expect(host.textContent).toContain("I have an idea");
  });
});
