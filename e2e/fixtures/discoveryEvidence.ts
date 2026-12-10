/**
 * Synthetic evidence for the Discovery approval browser test (e2e/discovery-approval.spec.ts). It stands in for the paid research
 * response, so no provider is called. The sources are fictitious (example.org / example.net) and say so; this is test data, never shown to anyone.
 * The same fixture is checked against the real Discover screen in __tests__/components/discoveryE2eFixture.test.tsx, so the staging test
 * only has to prove the signed-in save.
 */
export const FIXTURE_BUYER = "market hawkers";
export const FIXTURE_PLACE = "Accra";
export const FIXTURE_CHECK = "Ask five market hawkers in Accra how they give change today. (browser test)";

const day = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
const claim = (o: Record<string, unknown>) => ({
  id: "c", section: "who", text: "Claim text", type: "current_demand", kind: "self_report", sourceUrl: "https://a.example.org/1",
  publishedAt: day(20), observedAt: day(30), geography: FIXTURE_PLACE, segment: "hawkers", quote: "quote", ...o,
});

export function fakeResearchResult() {
  return {
    claims: [
      claim({ id: "w", section: "who", text: "Who claim", sourceUrl: "https://alpha.example.org/1", quote: "hawkers lose sales when customers have no change at all" }),
      claim({ id: "d", section: "do_now", text: "Do now claim", sourceUrl: "https://beta.example.net/2", quote: "traders ask neighbours for change before opening each morning" }),
    ],
    sourcesRead: 2, partial: false, note: null, leads: [], rules: 7, /* must equal RESEARCH_RULES; __tests__/components/discoveryE2eFixture.test.tsx fails if it drifts */
  };
}
