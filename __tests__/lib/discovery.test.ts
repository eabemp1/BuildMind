import { describe, it, expect } from "vitest";
import { inferMarkets } from "@/lib/discovery/markets";
import { judgeClaim, WINDOW_DAYS } from "@/lib/discovery/freshness";
import { buildCard } from "@/lib/discovery/card";
import { recommend } from "@/lib/discovery/recommend";
import { EXAMPLES } from "@/lib/discovery/examples";
import { OUTCOMES } from "@/lib/discovery/outcomes";
import { discoveryEnabled } from "@/lib/discovery/flag";
import type { Claim } from "@/lib/discovery/types";

const NOW = new Date("2026-12-04T10:00:00Z");
const base = (o: Partial<Claim>): Claim => ({ id: "c", section: "who", text: "t", type: "current_demand", kind: "self_report", sourceUrl: "https://example.org/a", publishedAt: "2026-11-01", observedAt: "2026-11-01", geography: "Accra", segment: "hawkers", ...o });

describe("market routing", () => {
  it("a Ghana-based founder selling software to overseas merchants gets international buyers, not Ghana", () => {
    const r = inferMarkets({ idea: "I'm based in Ghana. I'm building B2B software for Shopify merchants overseas who use third-party fulfillment." });
    expect(r).toHaveLength(1);
    expect(r[0].geography.kind).toBe("international");
    expect(r[0].geography.place).toBeNull();
    expect(r[0].segment).toMatch(/Shopify merchants/);
    // The founder's own country is not the buyer's market, and the missing lane is asked, not guessed.
    expect(r[0].question?.key).toBe("geography");
  });
  it("an Accra service business gets local buyers", () => {
    const r = inferMarkets({ idea: "I run a laundry service in Accra for busy office workers." });
    expect(r).toHaveLength(1);
    expect(r[0].geography).toEqual({ kind: "local", place: "Accra" });
  });
  it("a founder who names both markets gets two routes with separate ids", () => {
    const r = inferMarkets({ idea: "I'm in Accra. A Shopify app for US merchants, and also a bookkeeping service for local street hawkers." });
    expect(r.map((x) => x.geography.kind).sort()).toEqual(["international", "local"]);
    expect(new Set(r.map((x) => x.id)).size).toBe(2);
    expect(r.find((x) => x.geography.kind === "international")?.geography.place).toBe("United States");
  });
  it("never calls anything global", () => {
    for (const idea of ["a thing for small businesses", "overseas shopify merchants", "salon in Accra"]) {
      expect(JSON.stringify(inferMarkets({ idea }))).not.toMatch(/global|worldwide/i);
    }
  });
  it("asks where the buyers are when nothing says, and does not fall back to the founder's location", () => {
    const r = inferMarkets({ idea: "something for small businesses" });
    expect(r[0].geography.kind).toBe("unspecified");
    expect(r[0].question?.key).toBe("geography");
  });
  it("every inferred field is an editable assumption and founder-supplied fields say so", () => {
    const r = inferMarkets({ idea: "tool for tutors", buyer: "independent maths tutors", geography: "Nairobi", businessType: "software" })[0];
    expect(r.assumptions.every((a) => a.editable)).toBe(true);
    expect(r.assumptions.find((a) => a.key === "buyer")?.source).toBe("founder");
    expect(r.assumptions.find((a) => a.key === "geography")?.source).toBe("founder");
    expect(r.geography.place).toBe("Nairobi");
  });
  it("separates the user from the payer when the founder says someone else pays", () => {
    const r = inferMarkets({ idea: "An app for teachers in Accra. Schools pay for it." })[0];
    expect(r.payer.toLowerCase()).toContain("schools");
    expect(r.user.toLowerCase()).toContain("teachers");
    const same = inferMarkets({ idea: "An app for salons in Accra" })[0];
    expect(same.assumptions.find((a) => a.key === "payer")?.value).toMatch(/assumed to be the same/);
  });
  it("ignores IP and timezone: extra location-like input changes nothing", () => {
    const a = inferMarkets({ idea: "software for overseas Shopify merchants" });
    const b = inferMarkets({ idea: "software for overseas Shopify merchants", ip: "41.66.0.1", timezone: "Africa/Accra" } as never);
    expect(b).toEqual(a);
  });
});

describe("freshness by claim type", () => {
  it("current demand needs an observation inside 365 days: a fresh publication is not enough", () => {
    expect(judgeClaim(base({ publishedAt: "2026-11-30", observedAt: null }), NOW).verdict).toBe("background");
    expect(judgeClaim(base({ observedAt: "2025-06-01" }), NOW).verdict).toBe("background");
    expect(judgeClaim(base({ observedAt: "2026-06-01" }), NOW).verdict).toBe("current");
    const edge = new Date(NOW.getTime() - WINDOW_DAYS.current_demand * 86400000).toISOString().slice(0, 10);
    expect(judgeClaim(base({ observedAt: edge }), NOW).verdict).toBe("current");
  });
  it("inference and vendor claims are never current demand, at any age", () => {
    expect(judgeClaim(base({ kind: "inference" }), NOW).verdict).toBe("background");
    expect(judgeClaim(base({ kind: "vendor_claim" }), NOW).verdict).toBe("background");
  });
  it("a price with no date stays unknown; an old one is background", () => {
    expect(judgeClaim(base({ type: "price_or_cost", publishedAt: null, observedAt: null }), NOW).verdict).toBe("unknown_date");
    expect(judgeClaim(base({ type: "price_or_cost", publishedAt: "2026-02-01", observedAt: null }), NOW).verdict).toBe("background");
    expect(judgeClaim(base({ type: "price_or_cost", publishedAt: "2026-10-01", observedAt: null }), NOW).verdict).toBe("current");
  });
  it("a future or malformed date is not trusted", () => {
    expect(judgeClaim(base({ observedAt: "2027-05-01" }), NOW).verdict).toBe("unknown_date");
    expect(judgeClaim(base({ type: "alternative_exists", publishedAt: "soon", observedAt: null }), NOW).verdict).toBe("unknown_date");
  });
  it("background claims never support a current claim", () => {
    expect(judgeClaim(base({ type: "background" }), NOW).verdict).toBe("background");
  });
});

describe("evidence card", () => {
  const route = inferMarkets({ idea: "laundry service in Accra for office workers" })[0];
  it("with no claims it says exactly what is missing and offers one unknown, with no score", () => {
    const c = buildCard(route, [], NOW);
    expect(c.missing.length).toBeGreaterThanOrEqual(4);
    expect(c.unknown).toMatch(/Accra/);
    expect(JSON.stringify(c)).not.toMatch(/score|market size|willingness/i);
    expect(recommend(c).action).toBe("hold");
    expect(recommend(c).proposedCheck).toBeNull();
  });
  it("drops a claim with no real source URL, geography or segment instead of repairing it", () => {
    const c = buildCard(route, [base({ sourceUrl: "not a url" }), base({ geography: "" }), base({ segment: "" }), base({ text: " " })], NOW);
    expect(c.who).toHaveLength(0);
  });
  it("does not use evidence about another place for this route", () => {
    const c = buildCard(route, [base({ geography: "Lagos" }), base({ geography: "global" })], NOW);
    expect(c.who).toHaveLength(0);
  });
  it("keeps undated prices unknown in the missing list", () => {
    const c = buildCard(route, [base({ section: "alternatives", type: "price_or_cost", publishedAt: null, observedAt: null })], NOW);
    expect(c.missing.join(" ")).toMatch(/costs are unknown/);
  });
  it("conflicting evidence is kept on both sides, not averaged", () => {
    const c = buildCard(route, [base({ id: "for", section: "who" }), base({ id: "against", section: "against", text: "People already manage fine." })], NOW);
    expect(c.who.map((x) => x.id)).toEqual(["for"]);
    expect(c.against.map((x) => x.id)).toEqual(["against"]);
  });
});

describe("recommendations", () => {
  const route = inferMarkets({ idea: "laundry service in Accra for office workers" })[0];
  const twoSources = [
    base({ id: "a", section: "who", sourceUrl: "https://alpha-news.example.org/1", text: "Office workers lose hours each week on laundry." }),
    base({ id: "b", section: "do_now", sourceUrl: "https://beta-survey.example.com/2", text: "Waiting at the laundromat costs office workers time every weekend." }),
    base({ id: "c", section: "against", sourceUrl: "https://gamma-forum.example.net/3", text: "Some already use a free option." }),
  ];
  it("explores only with recent evidence from two sources, and then proposes a check, not a task", () => {
    const r = recommend(buildCard(route, twoSources, NOW));
    expect(r.action).toBe("explore");
    expect(r.proposedCheck).toBeTruthy();
    expect(r.wouldChange.length).toBeGreaterThan(0);
  });
  it("holds when only one recent source supports it", () => {
    const r = recommend(buildCard(route, [base({ id: "a", section: "who" }), base({ id: "b", section: "do_now" })], NOW));
    expect(r.action).toBe("hold");
  });
  it("narrows when two markets are in play", () => {
    expect(recommend(buildCard(route, twoSources, NOW), { mixedMarkets: true }).action).toBe("narrow");
  });
  it("every recommendation says why and what would change it", () => {
    for (const r of [recommend(buildCard(route, [], NOW)), recommend(buildCard(route, twoSources, NOW))]) {
      expect(r.reason.length).toBeGreaterThan(10);
      expect(Array.isArray(r.wouldChange)).toBe(true);
    }
  });
});

describe("seeded examples", () => {
  const ex = Object.fromEntries(EXAMPLES.map((e) => [e.id, e]));
  const card = (id: string) => buildCard(ex[id].route, ex[id].claims, NOW);
  it("both are labelled as examples, not findings, and every claim has a real source, geography and segment", () => {
    for (const e of EXAMPLES) {
      expect(e.label).toMatch(/Not a live finding/);
      for (const c of e.claims) { expect(() => new URL(c.sourceUrl)).not.toThrow(); expect(c.geography && c.segment && c.text).toBeTruthy(); }
    }
  });
  it("Accra hawkers: survey self-reports with no fieldwork date are background, so no current demand, and the recommendation is to narrow", () => {
    const c = card("accra-hawker-payments");
    expect(c.hasCurrentDemand).toBe(false);
    expect(c.alternatives).toHaveLength(1);
    expect(c.missing.join(" ")).toMatch(/costs are unknown/);
    expect(recommend(c).action).toBe("narrow");
    expect(ex["accra-hawker-payments"].caveats.join(" ")).toMatch(/unmet market for another payment app/);
  });
  it("Shopify duties: one forum question is a lead, the vendor page is dated background, so hold", () => {
    const c = card("shopify-3pl-duties");
    expect(c.who[0].freshness.verdict).toBe("current");
    expect(recommend(c).action).toBe("hold");
    expect(ex["shopify-3pl-duties"].route.geography.place).toBeNull();
    expect(ex["shopify-3pl-duties"].route.question?.key).toBe("geography");
    expect(ex["shopify-3pl-duties"].caveats.join(" ")).toMatch(/question, not a verified loss/);
  });
  it("neither example invents a number the sources do not give", () => {
    expect(JSON.stringify(EXAMPLES)).not.toMatch(/market size|willingness to pay|validation score|TAM/i);
  });
});

describe("outcomes and the flag", () => {
  it("interest, a pilot and money are three separate outcomes", () => {
    expect(new Set(OUTCOMES).size).toBe(3);
    expect(OUTCOMES).toEqual(["interest_expressed", "pilot_agreed", "money_paid"]);
  });
  it("discovery is off unless the flag is exactly 1", () => {
    expect(discoveryEnabled({})).toBe(false);
    expect(discoveryEnabled({ NEXT_PUBLIC_DISCOVERY_ENABLED: "true" })).toBe(false);
    expect(discoveryEnabled({ NEXT_PUBLIC_DISCOVERY_ENABLED: "1" })).toBe(true);
  });
});
