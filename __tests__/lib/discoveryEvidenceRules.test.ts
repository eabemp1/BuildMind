/** D03: claim, geography and date are checked IN CONTEXT; independence counts publishers and passages, not URLs. Synthetic sources only. */
import { describe, it, expect } from "vitest";
import { verifyClaims, type Source } from "@/lib/discovery/research";
import { inferMarkets } from "@/lib/discovery/markets";
import { buildCard } from "@/lib/discovery/card";
import { recommend } from "@/lib/discovery/recommend";
import { independentSources, publisherKey } from "@/lib/discovery/independence";
import type { Claim, MarketRoute } from "@/lib/discovery/types";

const NOW = new Date("2026-12-04T12:00:00Z");
const accra = inferMarkets({ idea: "laundry service in Accra for office workers" })[0] as MarketRoute;
const claim = (o: Record<string, unknown> = {}) => ({ source: 1, section: "who", type: "current_demand", kind: "self_report", text: "Office workers lose time on laundry.", quote: "office workers lose hours each week on laundry", geography: "Accra", segment: "office workers", observedAt: null, ...o });
const src = (o: Partial<Source> = {}): Source => ({ n: 1, opened: true, title: "Report", url: "https://alpha.example.org/a", age: "2026-10-01", text: "In Accra, office workers lose hours each week on laundry. Interviews were held on 12 September 2026.", ...o });
const verify = (c: unknown, s: Source[]) => verifyClaims({ claims: [c] }, s, accra, NOW);

describe("geography is judged from the passage, not from what the model says", () => {
  it("a passage about the route's market is that market's", () => {
    expect(verify(claim(), [src()])[0].geography).toBe("Accra");
  });
  it("an off-market passage cannot be passed off as the route's market, even if the model says it is", () => {
    const lagos = src({ text: "In Lagos, office workers lose hours each week on laundry. Interviews were held on 12 September 2026." });
    const [c] = verify(claim({ geography: "Accra" }), [lagos]);
    expect(c.geography).toBe("Lagos");
    expect(buildCard(accra, [c], NOW).who).toHaveLength(0); // not evidence for the Accra route
  });
  it("a passage that names no place leaves geography unknown, and an unknown-geography claim is not used", () => {
    const [c] = verify(claim(), [src({ text: "Office workers lose hours each week on laundry." })]);
    expect(c.geography).toBe("");
    expect(buildCard(accra, [c], NOW).who).toHaveLength(0);
  });
  it("the place counts when it is near the quote, not just somewhere on the page", () => {
    const far = src({ text: `Report about Accra. ${"Filler sentence about something else. ".repeat(60)} Office workers lose hours each week on laundry.` });
    expect(verify(claim(), [far])[0].geography).toBe("");
  });
});

describe("dates are checked in context", () => {
  it("an observation date counts only when written next to the quote", () => {
    expect(verify(claim({ observedAt: "2026-09-12" }), [src()])[0].observedAt).toBe("2026-09-12");
    const farDate = src({ text: `Interviews were held on 12 September 2026. ${"Filler sentence about something else. ".repeat(60)} In Accra, office workers lose hours each week on laundry.` });
    expect(verify(claim({ observedAt: "2026-09-12" }), [farDate])[0].observedAt).toBeNull();
  });
  it("an event dated after the report's publication date is rejected, and a future date is not trusted", () => {
    const early = src({ age: "2026-09-01" });
    expect(verify(claim({ observedAt: "2026-09-12" }), [early])[0].observedAt).toBeNull();
    const future = src({ age: "2027-01-01", text: "In Accra, office workers lose hours each week on laundry. Planned for 01 February 2027." });
    expect(verify(claim({ observedAt: "2027-02-01" }), [future])[0].observedAt).toBeNull();
  });
  it("a recent publication with no stated observation date is not current demand", () => {
    const undated = src({ text: "In Accra, office workers lose hours each week on laundry." });
    const [c] = verify(claim(), [undated]);
    expect(c.observedAt).toBeNull();
    const card = buildCard(accra, [c], NOW);
    expect(card.hasCurrentDemand).toBe(false);
  });
  it("a stale observation is background, not current", () => {
    const stale = src({ age: "2026-10-01", text: "In Accra, office workers lose hours each week on laundry. Interviews were held on 12 March 2024." });
    const [c] = verify(claim({ observedAt: "2024-03-12" }), [stale]);
    expect(buildCard(accra, [c], NOW).hasCurrentDemand).toBe(false);
  });
});

describe("independent sources", () => {
  const mk = (url: string, quote: string, id: string): Claim => ({ id, section: "who", text: "t", type: "current_demand", kind: "self_report", sourceUrl: url, publishedAt: "2026-11-01", observedAt: "2026-11-01", geography: "Accra", segment: "office workers", quote });
  it("finds the publisher behind a URL", () => {
    expect(publisherKey("https://www.news.example.com/a")).toBe("example.com");
    expect(publisherKey("https://m.example.co.uk/x")).toBe("example.co.uk");
    expect(publisherKey("https://blog.example.com/y")).toBe("example.com");
  });
  it("two pages from one publisher are one source", () => {
    expect(independentSources([mk("https://example.com/a", "workers lose hours on laundry every single week", "1"), mk("https://www.example.com/b", "queues at the dry cleaner take an entire lunch hour", "2")])).toBe(1);
  });
  it("one passage syndicated on two sites is one source", () => {
    const q = "office workers lose hours each week on laundry because the shops close before they finish work";
    expect(independentSources([mk("https://alpha.example.org/a", q, "1"), mk("https://beta.example.net/copy", q + ".", "2")])).toBe(1);
  });
  it("two publishers saying different things are two", () => {
    expect(independentSources([mk("https://alpha.example.org/a", "office workers lose hours each week on laundry", "1"), mk("https://beta.example.net/b", "dry cleaners in the district close before six in the evening", "2")])).toBe(2);
  });
  it("same-publisher and syndicated evidence cannot reach 'explore'; independent evidence can", () => {
    const rec = (claims: Claim[]) => recommend(buildCard(accra, claims, NOW)).action;
    const q = "office workers lose hours each week on laundry because the shops close before they finish work";
    const doNow = { ...mk("https://gamma.example.org/p", "workers drop off bags on saturday morning and queue for forty minutes", "3"), section: "do_now" as const };
    expect(rec([mk("https://alpha.example.org/a", q, "1"), mk("https://alpha.example.org/b", "dry cleaners close before six in the evening on weekdays", "2"), doNow])).toBe("hold");
    expect(rec([mk("https://alpha.example.org/a", q, "1"), mk("https://beta.example.net/copy", q, "2"), doNow])).toBe("hold");
    expect(rec([mk("https://alpha.example.org/a", q, "1"), mk("https://beta.example.net/b", "dry cleaners close before six in the evening on weekdays", "2"), doNow])).toBe("explore");
  });
  it("recent contradicting evidence holds the recommendation instead of being averaged away", () => {
    const q = "office workers lose hours each week on laundry because the shops close before they finish work";
    const against = { ...mk("https://delta.example.com/c", "most office workers already use a pickup app and report no problem at all", "4"), section: "against" as const };
    const doNow = { ...mk("https://gamma.example.org/p", "workers drop off bags on saturday morning and queue for forty minutes", "3"), section: "do_now" as const };
    const against2 = { ...mk("https://epsilon.example.org/d", "a neighbourhood survey found laundry was not a concern for most office staff", "5"), section: "against" as const };
    const support = [mk("https://alpha.example.org/a", q, "1"), mk("https://beta.example.net/b", "dry cleaners close before six in the evening on weekdays", "2"), doNow];
    expect(recommend(buildCard(accra, [...support, against], NOW)).action).toBe("explore"); // one counter-source does not silence two supporting ones; it stays on the card
    const r = recommend(buildCard(accra, [...support, against, against2], NOW));
    expect(r.action).toBe("hold");
    expect(r.reason).toMatch(/both ways/);
  });
});
