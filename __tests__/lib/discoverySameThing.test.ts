/**
 * A real quote can still be about another buyer group, product, place or year, or be one survey reported twice.
 * Only a passage that supports the same buyer group, product or behavior, conclusion, place and date counts toward Explore.
 * Synthetic fixtures only: no provider, key or network.
 */
import { describe, it, expect } from "vitest";
import { runResearch, checkClaims, type Source } from "@/lib/discovery/research";
import { independentSources, independentSupport } from "@/lib/discovery/independence";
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

describe("one statement: the same buyer, action and product", () => {
  const MIXED = src(1, "alpha.example.org", "In Accra, hawkers use a free payment app and would pay for maize sacks, a street survey on 3 October 2026 found.");
  const Q = "hawkers use a free payment app and would pay for maize sacks";
  const mk = (text: string, section = "do_now") => c({ source: 1, section, text, quote: Q, observedAt: "2026-10-03" });
  const run = (text: string, section?: string) => checkClaims({ claims: [mk(text, section)] }, [MIXED], route, NOW);

  it("the app is what they use and the sacks are what they would pay for: 'would pay for a payment app' is a hypothesis", () => {
    const { claims, hypotheses } = run("Hawkers would pay for a payment app.");
    expect(hypotheses).toHaveLength(1);
    expect(hypotheses[0].reason).toBe("action_product_not_linked");
    expect(counts(claims)).toHaveLength(0);
    // The source's own words stay as background.
    expect(claims[0]).toMatchObject({ type: "background" });
    expect(claims[0].text).toMatch(/use a free payment app and would pay for maize sacks/);
    expect(verdict(claims)).toBe("hold");
  });

  it("the other crossed pairing is a hypothesis too", () => {
    expect(run("Hawkers use maize sacks.").hypotheses[0]?.reason).toBe("action_product_not_linked");
  });

  it("each pair the passage really connects still counts", () => {
    const use = run("Hawkers use a free payment app.");
    expect(use.hypotheses).toHaveLength(0);
    expect(counts(use.claims)).toHaveLength(1);
    const pay = run("Hawkers would pay for maize sacks.");
    expect(pay.hypotheses).toHaveLength(0);
    expect(counts(pay.claims)).toHaveLength(1);
  });

  it("a different group in the same sentence is not the buyer", () => {
    const S = src(1, "alpha.example.org", "In Accra, hawkers use a free payment app and farmers would pay for maize sacks, a street survey on 3 October 2026 found.");
    const r = checkClaims({ claims: [c({ source: 1, section: "do_now", text: "Hawkers would pay for maize sacks.", quote: "hawkers use a free payment app and farmers would pay for maize sacks", observedAt: "2026-10-03" })] }, [S], route, NOW);
    expect(r.hypotheses).toHaveLength(1);
    expect(counts(r.claims)).toHaveLength(0);
  });
});

describe("Explore needs independent sources for the SAME finding", () => {
  const O1 = "according to Kofi Research, in a survey on 3 October 2026";
  const O2 = "the Ghana Statistical Service reported on 6 October 2026";
  const claimsFor = (q1: string, q2: string, t1: string, t2: string) => [
    c({ source: 1, section: "who", text: t1, quote: q1, observedAt: "2026-10-03" }),
    c({ source: 1, section: "do_now", text: t1, quote: q1, observedAt: "2026-10-03" }),
    c({ source: 2, section: "who", text: t2, quote: q2, observedAt: "2026-10-06" }),
  ];
  const decide = (a: Source, b: Source, claims: unknown[]) => runResearch(route, { gather: async () => [a, b], extract: async () => ({ claims }), now: () => NOW });

  it("two independent sources about unrelated needs stay on Hold", async () => {
    const A = src(1, "alpha.example.org", `In Accra, hawkers take mobile money transfers at the end of the day, ${O1}.`);
    const B = src(2, "beta.example.net", `In Accra, hawkers say stall rent rose sharply last quarter, ${O2}.`);
    const r = await decide(A, B, claimsFor("hawkers take mobile money transfers at the end of the day", "hawkers say stall rent rose sharply last quarter", "Hawkers take mobile money transfers.", "Stall rent rose sharply."));
    expect(r.hypotheses).toHaveLength(0);
    const current = counts(r.claims);
    expect(independentSources(current)).toBe(2); // two real, independent sources...
    expect(independentSupport(current)).toBe(1); // ...but not behind one finding
    const rec = recommend(buildCard(route, r.claims, NOW));
    expect(rec.action).toBe("hold");
    expect(rec.reason).toMatch(/different needs/);
  });

  it("two independent sources that both mention an app but describe different needs stay on Hold", async () => {
    const A = src(1, "alpha.example.org", `In Accra, hawkers keep their daily sales records in a phone app, ${O1}.`);
    const B = src(2, "beta.example.net", `In Accra, hawkers book their stall space through a phone app, ${O2}.`);
    const r = await decide(A, B, claimsFor("hawkers keep their daily sales records in a phone app", "hawkers book their stall space through a phone app", "Hawkers keep their daily sales records in a phone app.", "Hawkers book their stall space through a phone app."));
    expect(r.hypotheses).toHaveLength(0);
    const current = counts(r.claims);
    expect(independentSources(current)).toBe(2);
    expect(independentSupport(current)).toBe(1); // "app" alone is not a shared need
    const rec = recommend(buildCard(route, r.claims, NOW));
    expect(rec.action).toBe("hold");
    expect(rec.reason).toMatch(/different needs/);
  });

  it("two independent sources describing the same need in different words, one naming an app and one not, reach Explore", async () => {
    const A = src(1, "alpha.example.org", `In Accra, hawkers accept customer payments through a payment app at the stall, ${O1}.`);
    const B = src(2, "beta.example.net", `In Accra, hawkers say customers keep asking to pay with mobile money at the stall, ${O2}.`);
    const r = await decide(A, B, claimsFor("hawkers accept customer payments through a payment app at the stall", "customers keep asking to pay with mobile money at the stall", "Hawkers accept customer payments through a payment app at the stall.", "Hawkers say customers keep asking to pay with mobile money at the stall."));
    expect(r.hypotheses).toHaveLength(0);
    expect(independentSupport(counts(r.claims))).toBe(2);
    expect(verdict(r.claims)).toBe("explore");
  });

  it("two sources about different mobile-money workflows (verifying receipts vs cashing out a wallet) stay on Hold", async () => {
    const A = src(1, "alpha.example.org", `In Accra, hawkers verify mobile money payment receipts before handing over goods, ${O1}.`);
    const B = src(2, "beta.example.net", `In Accra, hawkers cash out their mobile money wallet balance at an agent each evening, ${O2}.`);
    const r = await decide(A, B, claimsFor("hawkers verify mobile money payment receipts before handing over goods", "hawkers cash out their mobile money wallet balance at an agent each evening", "Hawkers verify mobile money payment receipts before handing over goods.", "Hawkers cash out their mobile money wallet balance at an agent each evening."));
    expect(r.hypotheses).toHaveLength(0);
    const current = counts(r.claims);
    expect(independentSources(current)).toBe(2);
    expect(independentSupport(current)).toBe(1); // same market, same medium, different workflows
    const rec = recommend(buildCard(route, r.claims, NOW));
    expect(rec.action).toBe("hold");
    expect(rec.reason).toMatch(/different needs/);
  });

  it("the same mobile-money need in different words from two independent sources still reaches Explore", async () => {
    const A = src(1, "alpha.example.org", `In Accra, hawkers verify mobile money payment receipts before handing over goods, ${O1}.`);
    const B = src(2, "beta.example.net", `In Accra, hawkers confirm that a payment alert is genuine before giving customers their goods, ${O2}.`);
    const r = await decide(A, B, claimsFor("hawkers verify mobile money payment receipts before handing over goods", "hawkers confirm that a payment alert is genuine before giving customers their goods", "Hawkers verify mobile money payment receipts before handing over goods.", "Hawkers confirm that a payment alert is genuine before giving customers their goods."));
    expect(r.hypotheses).toHaveLength(0);
    expect(independentSupport(counts(r.claims))).toBe(2);
    expect(verdict(r.claims)).toBe("explore");
  });

  it("two independent sources supporting the same finding for the selected market qualify for Explore", async () => {
    const A = src(1, "alpha.example.org", `In Accra, hawkers lose sales when they run out of change, ${O1}.`);
    const B = src(2, "beta.example.net", `In Accra, hawkers turn customers away when they have no change, ${O2}.`);
    const r = await decide(A, B, claimsFor("hawkers lose sales when they run out of change", "hawkers turn customers away when they have no change", "Hawkers lose sales when they run out of change.", "Hawkers turn customers away when they have no change."));
    expect(r.hypotheses).toHaveLength(0);
    expect(independentSupport(counts(r.claims))).toBe(2);
    expect(verdict(r.claims)).toBe("explore");
  });

  it("the same finding from two pages of one survey is still one source", async () => {
    const A = src(1, "alpha.example.org", `In Accra, hawkers lose sales when they run out of change, ${O1}.`);
    const B = src(2, "beta.example.net", "In Accra, hawkers turn customers away when they have no change, Kofi Research said on 6 October 2026.");
    const r = await decide(A, B, claimsFor("hawkers lose sales when they run out of change", "hawkers turn customers away when they have no change", "Hawkers lose sales when they run out of change.", "Hawkers turn customers away when they have no change."));
    expect(independentSupport(counts(r.claims))).toBe(1);
    expect(verdict(r.claims)).toBe("hold");
  });
});

describe("the recommendation only says what people do today when a current workaround for the same need is shown", () => {
  const O1 = "according to Kofi Research, in a survey on 3 October 2026";
  const O2 = "the Ghana Statistical Service reported on 6 October 2026";
  const WHO1 = "hawkers verify mobile money payment receipts before handing over goods";
  const WHO2 = "hawkers confirm that a payment alert is genuine before giving customers their goods";
  const T = (q: string) => q[0].toUpperCase() + q.slice(1) + ".";
  const demand = [
    c({ source: 1, section: "who", text: T(WHO1), quote: WHO1, observedAt: "2026-10-03" }),
    c({ source: 2, section: "who", text: T(WHO2), quote: WHO2, observedAt: "2026-10-06" }),
  ];
  const run = (extra: Array<{ quote: string; observedAt: string; section?: string }>, extraText: string) => {
    const A = src(1, "alpha.example.org", `In Accra, ${WHO1}, ${O1}. ${extraText}`);
    const B = src(2, "beta.example.net", `In Accra, ${WHO2}, ${O2}.`);
    const more = extra.map((e) => c({ source: 1, section: e.section ?? "do_now", text: T(e.quote), quote: e.quote, observedAt: e.observedAt }));
    return runResearch(route, { gather: async () => [A, B], extract: async () => ({ claims: [...demand, ...more] }), now: () => NOW });
  };
  const rec = (claims: Claim[]) => recommend(buildCard(route, claims, NOW));
  const TODAY = /what people do about it today\./;
  const UNSHOWN = /not yet shown by a recent source for the same need/;

  it("an old workaround for the same need does not let the recommendation claim today's behaviour", async () => {
    const q = "hawkers verified payment receipts by phoning the buyer";
    const r = await run([{ quote: q, observedAt: "2022-05-05" }], `${q}, a street survey on 5 May 2022 found.`);
    expect(r.hypotheses).toHaveLength(0);
    const card = buildCard(route, r.claims, NOW);
    expect(card.hasCurrentDemand).toBe(true);
    expect(card.hasCurrentWorkaround).toBe(false);
    expect(card.missing.join(" ")).toMatch(/No recent source shows what .* do about this need today/);
    const x = rec(r.claims);
    expect(x.action).toBe("explore"); // two independent current sources still justify a check
    expect(x.reason).toMatch(UNSHOWN);
    expect(x.reason).not.toMatch(TODAY);
    expect(x.proposedCheck).toMatch(/do about this need today/);
  });

  it("a current workaround for a different need does not either", async () => {
    const q = "hawkers restock vegetables from the wholesale market every Monday";
    const r = await run([{ quote: q, observedAt: "2026-10-04" }], `${q}, according to Kofi Research, in a survey on 4 October 2026.`);
    const card = buildCard(route, r.claims, NOW);
    expect(card.doNow.length).toBeGreaterThan(0);
    expect(card.hasCurrentWorkaround).toBe(false);
    const x = rec(r.claims);
    expect(x.reason).toMatch(UNSHOWN);
    expect(x.reason).not.toMatch(TODAY);
  });

  it("a current workaround for the same need does support the claim", async () => {
    const q = "hawkers check each payment alert against the account balance before handing over goods";
    const r = await run([{ quote: q, observedAt: "2026-10-04" }], `${q}, according to Kofi Research, in a survey on 4 October 2026.`);
    const card = buildCard(route, r.claims, NOW);
    expect(card.hasCurrentWorkaround).toBe(true);
    const x = rec(r.claims);
    expect(x.action).toBe("explore");
    expect(x.reason).toMatch(TODAY);
    expect(x.reason).not.toMatch(UNSHOWN);
  });
});
