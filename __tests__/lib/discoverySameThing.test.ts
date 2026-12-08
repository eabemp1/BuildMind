/**
 * A real quote can still be about another buyer group, product, place or year, or be one survey reported twice.
 * Only a passage that supports the same buyer group, product or behavior, conclusion, place and date counts toward Explore.
 * Synthetic fixtures only: no provider, key or network.
 */
import { describe, it, expect } from "vitest";
import { runResearch, checkClaims, type Source } from "@/lib/discovery/research";
import { independentSources } from "@/lib/discovery/independence";
import { inferMarkets } from "@/lib/discovery/markets";
import { buildCard } from "@/lib/discovery/card";
import { recommend } from "@/lib/discovery/recommend";
import type { Claim, MarketRoute } from "@/lib/discovery/types";

const NOW = new Date("2026-12-04T12:00:00Z");
const route = inferMarkets({ idea: "payment app for market hawkers", geography: "Accra" })[0] as MarketRoute;
const src = (n: number, host: string, text: string, age = "2026-10-08"): Source => ({ n, opened: true, title: `Page ${n}`, url: `https://${host}/p${n}`, age, text });
const c = (o: Record<string, unknown>) => ({ type: "current_demand", kind: "self_report", geography: "Accra", segment: "hawkers", ...o });
const verdict = (claims: Claim[]) => recommend(buildCard(route, claims, NOW)).action;
const counts = (claims: Claim[]) => claims.filter((x) => x.type === "current_demand");

describe("same buyer group, product or behavior, conclusion, place and date", () => {
  it("1. willingness to buy maize sacks is not willingness to pay for a payment app", () => {
    const S = src(1, "alpha.example.org", "In Accra, hawkers said they were willing to buy maize sacks in bulk, a market survey on 3 October 2026 found.");
    const { claims, hypotheses } = checkClaims({ claims: [c({ source: 1, section: "do_now", text: "Hawkers were willing to pay for a payment app.", quote: "hawkers said they were willing to buy maize sacks in bulk", observedAt: "2026-10-03" })] }, [S], route, NOW);
    expect(hypotheses).toHaveLength(1);
    expect(hypotheses[0].reason).toBe("product_or_behavior_differs");
    expect(counts(claims)).toHaveLength(0);
    expect(claims[0]).toMatchObject({ type: "background" });
    expect(claims[0].text).toMatch(/willing to buy maize sacks/);
    expect(verdict(claims)).toBe("hold");
  });

  it("2. a digital-finance statistic for Greater Accra establishments is not a statistic about hawkers using an app", () => {
    const S = src(1, "alpha.example.org", "In Greater Accra, 41% of establishments used digital finance services in 2025, the Ghana Business Survey reported.");
    const { claims, hypotheses } = checkClaims({ claims: [c({ source: 1, section: "who", text: "41% of hawkers use an app.", quote: "41% of establishments used digital finance services" })] }, [S], route, NOW);
    expect(hypotheses).toHaveLength(1);
    expect(hypotheses[0].reason).toBe("buyer_group_differs");
    expect(counts(claims)).toHaveLength(0);
    expect(claims[0].text).toMatch(/41% of establishments used digital finance services/);
    // Even worded without naming hawkers, the product differs: the page says digital finance, not an app.
    const b = checkClaims({ claims: [c({ source: 1, section: "who", text: "41% use an app.", quote: "41% of establishments used digital finance services" })] }, [S], route, NOW);
    expect(counts(b.claims)).toHaveLength(0);
    expect(b.hypotheses[0].reason).toBe("product_or_behavior_differs");
  });

  it("3. a 2019 Lagos observation does not inherit the 2026 Accra date and place from the next sentence", async () => {
    const S = src(1, "alpha.example.org", "In Lagos, hawkers ran out of change in 2019. In Accra, a street survey on 3 October 2026 found hawkers take mobile money transfers at the end of the day.");
    const bad = c({ source: 1, section: "who", text: "Hawkers in Accra ran out of change.", quote: "hawkers ran out of change", observedAt: "2026-10-03" });
    const { claims, hypotheses } = checkClaims({ claims: [bad] }, [S], route, NOW);
    expect(hypotheses).toHaveLength(1);
    expect(hypotheses[0].reason).toBe("place_not_supported");
    expect(counts(claims)).toHaveLength(0);
    expect(claims[0]).toMatchObject({ type: "background", geography: "Lagos", observedAt: null });
    // The model leaves the place out of its sentence: the claim is still the page's place (Lagos) and carries no 2026 date.
    const quiet = checkClaims({ claims: [{ ...bad, text: "Hawkers ran out of change.", geography: "" }] }, [S], route, NOW).claims[0];
    expect(quiet).toMatchObject({ geography: "Lagos", observedAt: null });
    expect(verdict([quiet])).toBe("hold");
    // The Accra sentence keeps its own date and place.
    const good = checkClaims({ claims: [c({ source: 1, section: "who", text: "Hawkers take mobile money transfers at the end of the day.", quote: "hawkers take mobile money transfers at the end of the day", observedAt: "2026-10-03" })] }, [S], route, NOW);
    expect(good.hypotheses).toHaveLength(0);
    expect(good.claims[0]).toMatchObject({ geography: "Accra", observedAt: "2026-10-03", type: "current_demand" });
  });

  it("4. two publications of one survey are one source", async () => {
    const A = src(1, "alpha.example.org", "In Accra, hawkers take mobile money transfers at the end of the day, according to Kofi Research, in a survey on 3 October 2026.");
    const B = src(2, "beta.example.net", "In Accra, hawkers take mobile money transfers at the end of the day, Kofi Research said on 6 October 2026.");
    const who = (n: number, quote: string, d: string) => c({ source: n, section: "who", text: "Hawkers take mobile money transfers at the end of the day.", quote, observedAt: d });
    const doNow = c({ source: 1, section: "do_now", text: "Hawkers take mobile money transfers.", quote: "hawkers take mobile money transfers at the end of the day", observedAt: "2026-10-03" });
    const r = await runResearch(route, { gather: async () => [A, B], extract: async () => ({ claims: [who(1, "hawkers take mobile money transfers at the end of the day", "2026-10-03"), doNow, who(2, "hawkers take mobile money transfers at the end of the day", "2026-10-06")] }), now: () => NOW });
    expect(r.sourcesRead).toBe(2);
    expect(r.claims.every((x) => x.origin?.includes("kofi research"))).toBe(true);
    expect(independentSources(counts(r.claims))).toBe(1);
    expect(verdict(r.claims)).toBe("hold");
  });

  it("4b. the same figures in different words, with no organisation named, are also one source", () => {
    const mk = (url: string, quote: string): Claim => ({ id: url, section: "who", text: quote, type: "current_demand", kind: "self_report", sourceUrl: url, publishedAt: null, observedAt: "2026-10-03", geography: "Accra", segment: "hawkers", quote, figures: ["62%"] });
    expect(independentSources([mk("https://a.example.org/1", "62% of Accra hawkers lose sales when they run out of change"), mk("https://b.example.net/2", "Run out of change and 62% of hawkers in Accra lose sales")])).toBe(1);
    expect(independentSources([mk("https://a.example.org/1", "62% of Accra hawkers lose sales when they run out of change"), { ...mk("https://b.example.net/2", "Rainy season cuts footfall at Makola stalls for most traders"), figures: ["30%"] }])).toBe(2);
  });

  it("positive control: two independent, relevant observations still allow Explore", async () => {
    const A = src(1, "alpha.example.org", "In Accra, hawkers take mobile money transfers at the end of the day, according to Kofi Research, in a survey on 3 October 2026.");
    const B = src(2, "beta.example.net", "In Accra, hawkers say customers often ask to pay by phone, the Ghana Statistical Service reported on 6 October 2026.");
    const claims = [
      c({ source: 1, section: "who", text: "Hawkers take mobile money transfers at the end of the day.", quote: "hawkers take mobile money transfers at the end of the day", observedAt: "2026-10-03" }),
      c({ source: 1, section: "do_now", text: "Hawkers take mobile money transfers.", quote: "hawkers take mobile money transfers at the end of the day", observedAt: "2026-10-03" }),
      c({ source: 2, section: "who", text: "Customers often ask hawkers to be paid by phone.", quote: "customers often ask to pay by phone", observedAt: "2026-10-06" }),
    ];
    const r = await runResearch(route, { gather: async () => [A, B], extract: async () => ({ claims }), now: () => NOW });
    expect(r.hypotheses).toHaveLength(0);
    expect(independentSources(counts(r.claims))).toBe(2);
    expect(verdict(r.claims)).toBe("explore");
  });
});
