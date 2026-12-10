/**
 * Discovery counts only pages that were actually opened. The search snippet of a page that failed to open (or was never opened) is
 * an unverified lead: not a source read, not support for a finding, and never the reason a recommendation moves to Explore.
 * Synthetic fixtures only: no provider, key or network. Drives the real runResearch -> buildCard -> recommend path.
 */
import { describe, it, expect, vi } from "vitest";
import { runResearch, verifyClaims, buildPrompt, type Source } from "@/lib/discovery/research";
import { inferMarkets } from "@/lib/discovery/markets";
import { buildCard } from "@/lib/discovery/card";
import { recommend } from "@/lib/discovery/recommend";
import type { MarketRoute } from "@/lib/discovery/types";

const NOW = new Date("2026-12-04T12:00:00Z");
const route = inferMarkets({ idea: "laundry service in Accra for office workers" })[0] as MarketRoute;

const OPENED: Source = {
  n: 1, opened: true, title: "Laundry habits report", url: "https://alpha.example.org/laundry", age: "2026-10-01",
  text: "In Accra, office workers lose hours each week on laundry. In Accra, they drop clothes at a dry cleaner on Saturdays instead. Interviews were held on 12 September 2026.",
};
// The search result for a page that failed to open: all we have is the snippet.
const FAILED: Source = {
  n: 2, opened: false, title: "Dry cleaner hours survey", url: "https://beta.example.net/hours", age: "2026-10-05",
  text: "In Accra, dry cleaners close before six in the evening on weekdays, say customers surveyed on 20 September 2026.",
};

const claim = (o: Record<string, unknown>) => ({ type: "current_demand", kind: "self_report", geography: "Accra", segment: "office workers", ...o });
// A model that cites BOTH sources, including the one it was never given.
const EXTRACT = {
  claims: [
    claim({ source: 1, section: "who", text: "Office workers lose hours to laundry.", quote: "office workers lose hours each week on laundry", observedAt: "2026-09-12" }),
    claim({ source: 1, section: "do_now", text: "They use a dry cleaner on Saturdays.", quote: "they drop clothes at a dry cleaner on Saturdays", observedAt: "2026-09-12" }),
    claim({ source: 2, section: "who", text: "Dry cleaners close early on weekdays.", quote: "dry cleaners close before six in the evening on weekdays", observedAt: "2026-09-20" }),
  ],
};
const run = (sources: Source[], extract: (p: string) => Promise<unknown> = async () => EXTRACT) => runResearch(route, { gather: async () => sources, extract, now: () => NOW });
const decide = (claims: Parameters<typeof buildCard>[1]) => recommend(buildCard(route, claims, NOW));

describe("1. one opened page plus one failed-page snippet", () => {
  it("counts one source read, keeps the snippet as an unverified lead, and holds", async () => {
    const r = await run([OPENED, FAILED]);
    expect(r.sourcesRead).toBe(1);
    expect(r.claims.length).toBeGreaterThan(0);
    expect(r.claims.every((c) => c.sourceUrl === OPENED.url)).toBe(true);
    expect(r.claims.some((c) => c.sourceUrl === FAILED.url)).toBe(false);
    expect(r.leads).toEqual([expect.objectContaining({ url: FAILED.url, host: "beta.example.net" })]);
    expect(decide(r.claims).action).toBe("hold");
  });

  it("the unopened page's text is never sent to the model, and a claim citing it anyway is dropped", async () => {
    let prompt = "";
    const r = await run([OPENED, FAILED], async (p) => { prompt = p; return EXTRACT; });
    expect(prompt).toContain("office workers lose hours each week on laundry");
    expect(prompt).not.toContain("dry cleaners close before six");
    expect(verifyClaims(EXTRACT, [OPENED, FAILED], route, NOW).some((c) => c.sourceUrl === FAILED.url)).toBe(false);
    expect(r.claims.some((c) => c.quote?.includes("close before six"))).toBe(false);
  });

  it("the old rules would have said Explore on the same input (the regression is real)", () => {
    // Old behaviour: the snippet was treated as a read source, so its claim stood.
    const asIfOpened = verifyClaims(EXTRACT, [OPENED, { ...FAILED, opened: true }], route, NOW);
    expect(decide(asIfOpened).action).toBe("explore");
  });

  it("no page opened at all: nothing is counted, nothing is verified, the extraction is not run, and a retry is offered", async () => {
    const extract = vi.fn(async () => EXTRACT);
    const r = await run([FAILED], extract);
    expect(extract).not.toHaveBeenCalled();
    expect(r).toMatchObject({ sourcesRead: 0, claims: [], partial: true });
    expect(r.leads).toHaveLength(1);
    expect(r.note).toMatch(/leads only/i);
    expect(decide(r.claims).action).toBe("hold");
  });

  it("a source with no 'opened' flag at all is treated as unopened", () => {
    const legacyShape = { n: 1, title: "x", url: OPENED.url, text: OPENED.text, age: OPENED.age } as unknown as Source;
    expect(verifyClaims(EXTRACT, [legacyShape], route, NOW)).toEqual([]);
  });

  it("the prompt only ever lists opened pages", () => {
    expect(buildPrompt(route, [OPENED])).not.toContain(FAILED.url);
  });
});

describe("2. two independent opened sources that directly support the finding", () => {
  it("counts both, has no leads, and Explore is possible", async () => {
    const r = await run([OPENED, { ...FAILED, opened: true }]);
    expect(r.sourcesRead).toBe(2);
    expect(r.leads).toEqual([]);
    expect(new Set(r.claims.map((c) => c.sourceUrl))).toEqual(new Set([OPENED.url, FAILED.url]));
    expect(decide(r.claims).action).toBe("explore");
  });

  it("two opened pages from the same publisher still are not independent", async () => {
    const sameHost = { ...FAILED, opened: true, url: "https://alpha.example.org/other" };
    expect(decide((await run([OPENED, sameHost])).claims).action).toBe("hold");
  });
});
