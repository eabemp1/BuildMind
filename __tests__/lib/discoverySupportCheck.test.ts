/**
 * An opened page must SUPPORT the finding, not just contain the quote. "Hawkers sometimes ran out of change" is not evidence that
 * "most hawkers would pay for an app". Overreaching claims become hypotheses to test: shown as such, never counted toward Explore.
 * Synthetic fixtures only: no provider, key or network.
 */
import { describe, it, expect } from "vitest";
import { runResearch, checkClaims, overreach, type Source } from "@/lib/discovery/research";
import { inferMarkets } from "@/lib/discovery/markets";
import { buildCard } from "@/lib/discovery/card";
import { recommend } from "@/lib/discovery/recommend";
import type { MarketRoute } from "@/lib/discovery/types";

const NOW = new Date("2026-12-04T12:00:00Z");
const route = inferMarkets({ idea: "payment app for market hawkers in Accra" })[0] as MarketRoute;

const CHANGE: Source = {
  n: 1, opened: true, title: "Street survey notes", url: "https://alpha.example.org/hawkers", age: "2026-10-05",
  text: "In Accra, hawkers sometimes ran out of change when customers paid with large notes, a street survey on 3 October 2026 found. In Accra, hawkers take mobile money transfers at the end of the day, said the same survey on 3 October 2026.",
};
const SECOND: Source = {
  n: 2, opened: true, title: "Market traders interview", url: "https://beta.example.net/traders", age: "2026-10-08",
  text: "In Accra, hawkers say customers often ask to pay by phone, an interview on 6 October 2026 reported.",
};
const c = (o: Record<string, unknown>) => ({ type: "current_demand", kind: "self_report", geography: "Accra", segment: "hawkers", ...o });
const FALSE_WTP = c({ source: 1, section: "do_now", text: "Most hawkers would pay for an app.", quote: "hawkers sometimes ran out of change", observedAt: "2026-10-03" });
const FAITHFUL = c({ source: 1, section: "who", text: "Some hawkers ran short of change at times.", quote: "hawkers sometimes ran out of change", observedAt: "2026-10-03" });
const verdict = (claims: ReturnType<typeof checkClaims>["claims"]) => recommend(buildCard(route, claims, NOW)).action;

describe("supported by the page, not just quoted from it", () => {
  it("the false willingness-to-pay claim is a hypothesis, never evidence; the real observation is kept", () => {
    const { claims, hypotheses } = checkClaims({ claims: [FALSE_WTP] }, [CHANGE], route, NOW);
    expect(claims.some((x) => /would pay/i.test(x.text))).toBe(false);
    expect(hypotheses).toHaveLength(1);
    expect(hypotheses[0]).toMatchObject({ text: "Most hawkers would pay for an app.", sourceUrl: CHANGE.url, reason: "wider_population" });
    // What the page does say stays, in the page's own words, as background (an observation, not demand).
    expect(claims).toHaveLength(1);
    expect(claims[0].text).toMatch(/hawkers sometimes ran out of change/i);
    expect(claims[0].type).toBe("background");
  });

  it("a conclusion the page never states is rejected even without a quantifier", () => {
    expect(overreach("Hawkers would pay for an app.", "In Accra, hawkers sometimes ran out of change when customers paid with large notes.")).toBe("conclusion_not_in_source");
    expect(overreach("Hawkers lose 40% of sales.", "Hawkers sometimes ran out of change.")).toBe("wider_population");
    expect(overreach("Hawkers lose 40 sales a week.", "Hawkers sometimes ran out of change.")).toBe("number_not_in_source");
  });

  it("through runResearch: the hypothesis is returned apart from claims and the recommendation stays Hold", async () => {
    const r = await runResearch(route, { gather: async () => [CHANGE, SECOND], extract: async () => ({ claims: [FALSE_WTP, c({ source: 2, section: "do_now", text: "Most hawkers would switch to paying by phone.", quote: "customers often ask to pay by phone", observedAt: "2026-10-06" })] }), now: () => NOW });
    expect(r.sourcesRead).toBe(2);
    expect(r.hypotheses.map((h) => h.sourceUrl).sort()).toEqual([CHANGE.url, SECOND.url]);
    expect(r.claims.every((x) => x.type === "background")).toBe(true);
    expect(verdict(r.claims)).toBe("hold");
  });

  it("a faithful paraphrase of the original observation is kept as a normal claim", () => {
    const { claims, hypotheses } = checkClaims({ claims: [FAITHFUL] }, [CHANGE], route, NOW);
    expect(hypotheses).toHaveLength(0);
    expect(claims).toHaveLength(1);
    expect(claims[0]).toMatchObject({ text: "Some hawkers ran short of change at times.", type: "current_demand", section: "who", sourceUrl: CHANGE.url });
  });

  it("an overreaching claim and its faithful twin on the same quote do not double-count", () => {
    const { claims, hypotheses } = checkClaims({ claims: [FALSE_WTP, FAITHFUL] }, [CHANGE], route, NOW);
    expect(hypotheses).toHaveLength(1);
    expect(claims.filter((x) => x.type === "current_demand")).toHaveLength(1);
  });

  it("a hypothesis cannot supply the second source Explore needs", async () => {
    const who = c({ source: 1, section: "who", text: "Hawkers take mobile money at the end of the day.", quote: "hawkers take mobile money transfers at the end of the day", observedAt: "2026-10-03" });
    const doNow = c({ source: 1, section: "do_now", text: "Hawkers take mobile money transfers.", quote: "hawkers take mobile money transfers at the end of the day", observedAt: "2026-10-03" });
    const faithful2 = c({ source: 2, section: "who", text: "Customers ask hawkers to be paid by phone.", quote: "customers often ask to pay by phone", observedAt: "2026-10-06" });
    const overreach2 = { ...faithful2, text: "Most hawkers would pay for an app." };
    const run = (second: unknown) => runResearch(route, { gather: async () => [CHANGE, SECOND], extract: async () => ({ claims: [who, doNow, second] }), now: () => NOW });
    expect(verdict((await run(faithful2)).claims)).toBe("explore");
    const bad = await run(overreach2);
    expect(bad.hypotheses).toHaveLength(1);
    expect(verdict(bad.claims)).toBe("hold");
  });
});
