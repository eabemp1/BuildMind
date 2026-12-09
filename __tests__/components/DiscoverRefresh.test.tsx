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
import { GET as reopen, POST as explore } from "@/app/api/discovery/explore/route";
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
let gate: Promise<void> | null = null; // holds the reopen reply back (a slow network)
let reopenFails: Array<"network" | 500> = []; // consumed one per reopen attempt
let root: Root; let host: HTMLDivElement;
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async () => { host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host); await act(async () => root.render(<DiscoverApp />)); await flush(); await flush(); };
const unmount = async () => { await act(async () => root.unmount()); host.remove(); };

beforeEach(() => {
  process.env.NEXT_PUBLIC_DISCOVERY_ENABLED = "1"; process.env.DISCOVERY_LIVE_RESEARCH = "1"; process.env.TAVILY_API_KEY = "tvly-fixture"; process.env.DISCOVERY_SEARCH_DAILY_CAP = "3";
  h.db = seed(); h.modelCalls = 0; h.providerCalls = 0; h.signedIn = true; calls = []; gate = null; reopenFails = [];
  window.history.replaceState(null, "", `/discover?e=${EX}`);
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    const method = init?.method ?? "GET"; calls.push({ method, url });
    if (url.startsWith("/api/discovery/explore") && method === "GET") {
      if (gate) await gate;
      const fail = reopenFails.shift();
      if (fail === "network") throw new TypeError("Failed to fetch");
      if (fail === 500) return new Response(JSON.stringify({ ok: false, error: "Could not load. Try again." }), { status: 500 });
      return reopen(new Request(`http://x${url}`));
    }
    if (url === "/api/discovery/explore" && method === "POST") return explore(new Request("http://x/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: init!.body }));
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

// ── A slow or failed restore ──────────────────────────────────────────────────────────────────────────────────────
const setValue = (el: HTMLInputElement | HTMLTextAreaElement, v: string) => {
  Object.getOwnPropertyDescriptor(el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, "value")!.set!.call(el, v);
  el.dispatchEvent(new Event("input", { bubbles: true }));
};
const buttons = (re: RegExp) => Array.from(host.querySelectorAll("button")).filter((b) => re.test(b.textContent ?? ""));
const click = async (re: RegExp) => { await act(async () => { buttons(re)[0].click(); }); await flush(); };
const hold = () => { let release!: () => void; gate = new Promise<void>((r) => { release = r; }); return async () => { await act(async () => { release(); }); await flush(); await flush(); }; };
const typeIdea = async (text: string) => { await click(/I have an idea/); await act(async () => setValue(host.querySelector("textarea")!, text)); };

describe("a slow restore never overwrites newer work", () => {
  it("what the founder has already typed is kept when the saved search arrives late", async () => {
    const release = hold();
    await mount();
    expect(host.textContent).toContain("Reopening your saved search");
    await typeIdea("a tailoring marketplace for Kumasi");
    await release();
    expect(host.querySelector("textarea")!.value).toBe("a tailoring marketplace for Kumasi");
    expect(host.textContent).not.toContain(CLAIM_TEXT);
    expect(host.textContent).not.toContain("Reopening your saved search");
    expect(h.providerCalls).toBe(0);
  });

  it("a new exploration started while the restore was in flight stays; the old card never replaces it", async () => {
    const release = hold();
    await mount();
    await typeIdea("a tailoring marketplace");
    await act(async () => setValue(host.querySelectorAll("input")[1], "Kumasi")); // where are those buyers
    await click(/Find evidence/);
    const newId = new URL(window.location.href).searchParams.get("e");
    expect(newId).toBeTruthy(); expect(newId).not.toBe(EX);
    const shown = host.querySelectorAll("section h2")[0]?.textContent;
    expect(shown).toContain("Kumasi");
    await release(); // the old reply arrives last
    expect(host.querySelectorAll("section h2")[0]?.textContent).toBe(shown);
    expect(host.textContent).not.toContain(CLAIM_TEXT);
    expect(new URL(window.location.href).searchParams.get("e")).toBe(newId);
    expect(host.querySelector("textarea")!.value).toBe("a tailoring marketplace");
  });

  it("pressing Back while it loads is not undone by the late reply", async () => {
    const release = hold();
    await mount();
    await click(/I have an idea/); await click(/Back/);
    await release();
    expect(host.textContent).not.toContain(CLAIM_TEXT);
    expect(host.textContent).toContain("I have an idea"); // the start screen, as chosen
    expect(window.location.search).toBe("");
  });
});

describe("a failed restore says so and offers a retry", () => {
  it.each([["the network drops", "network" as const], ["the server errors", 500 as const]])("%s: the message and Try again show, nothing is lost, and Try again brings the card back", async (_n, how) => {
    reopenFails = [how];
    const before = counter();
    await mount();
    expect(host.querySelector('[role="alert"]')!.textContent).toContain("We could not reopen your saved search");
    expect(host.textContent).not.toContain(CLAIM_TEXT);
    expect(window.location.search).toBe(`?e=${EX}`); // the saved search is still addressed, so a refresh or retry can find it
    await click(/Try again/);
    expect(host.textContent).toContain(CLAIM_TEXT);
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(counter()).toBe(before); expect(h.providerCalls).toBe(0); expect(h.modelCalls).toBe(0);
    expect(calls.map((c) => c.method)).toEqual(["GET", "GET"]);
  });

  it("it can fail more than once and still be retried", async () => {
    reopenFails = ["network", 500];
    await mount();
    await click(/Try again/);
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
    await click(/Try again/);
    expect(host.textContent).toContain(CLAIM_TEXT);
  });

  it("if the founder starts typing after a failure, the notice goes and a retry can no longer replace their work", async () => {
    reopenFails = [500];
    await mount();
    await typeIdea("my own new idea");
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.querySelector("textarea")!.value).toBe("my own new idea");
    expect(calls).toHaveLength(1); // no automatic second attempt
  });

  it("a saved search that no longer exists says so instead of silently showing the start", async () => {
    h.db = seed({ user_id: "99999999-0000-4000-8000-000000000009" });
    await mount();
    expect(host.textContent).toContain("That saved search was not found");
    expect(window.location.search).toBe("");
  });
});
