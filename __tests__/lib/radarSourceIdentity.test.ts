import { describe, expect, it } from "vitest";
import { canonicalRadarLink, discoveryRadarLink, isSameOpportunityEdition, trustedRadarSource } from "@/lib/radar/sourceIdentity";

describe("Radar source identity", () => {
  it("removes only known trackers without erasing cycle or offer parameters", () => {
    expect(canonicalRadarLink("https://solve.mit.edu/challenges/climate?cycle=2027&utm_source=x#apply"))
      .toBe("https://solve.mit.edu/challenges/climate?cycle=2027");
    expect(canonicalRadarLink("https://solve.mit.edu/challenges/climate?cycle=2026"))
      .not.toBe(canonicalRadarLink("https://solve.mit.edu/challenges/climate?cycle=2027"));
  });
  it("preserves path case and normalizes query order", () => {
    expect(canonicalRadarLink("https://organizer.example/Apply?z=2&a=1"))
      .toBe("https://organizer.example/Apply?a=1&z=2");
    expect(canonicalRadarLink("https://organizer.example/Apply"))
      .not.toBe(canonicalRadarLink("https://organizer.example/apply"));
  });
  it("does not accept a non-web or credential-bearing source link", () => {
    expect(canonicalRadarLink("javascript:alert(1)")).toBeNull();
    expect(canonicalRadarLink("https://user:password@organizer.example/program")).toBeNull();
  });
  it("trusts only matched organizer paths on the observed final page", () => {
    expect(trustedRadarSource("https://solve.mit.edu/challenges/2027-global-climate-challenge")?.publisher).toBe("MIT Solve");
    expect(trustedRadarSource("https://aws.amazon.com/startups/credits/")?.publisher).toBe("AWS");
    expect(trustedRadarSource("https://solve.mit.edu/solutions/example")).toBeNull();
    expect(trustedRadarSource("https://www.producthunt.com/posts/example")).toBeNull();
    expect(trustedRadarSource("https://evil.example/challenges/2027-global-climate-challenge")).toBeNull();
    expect(trustedRadarSource("http://aws.amazon.com/startups/credits/")).toBeNull();
  });
  it("does not merge editions of the same opportunity", () => {
    const base = { url: "https://organizer.example/program", title: "Climate Pilot", organizer: "City Lab", edition: "2027" };
    expect(isSameOpportunityEdition(base, { ...base, edition: "2028" })).toBe(false);
    expect(isSameOpportunityEdition(base, { ...base, edition: null })).toBe(false);
  });
  it("merges cross-publisher copies only when title, organizer and edition match", () => {
    const base = { url: "https://organizer.example/program", title: "Climate Pilot", organizer: "City Lab", edition: "2027" };
    expect(isSameOpportunityEdition(base, { ...base, url: "https://directory.example/x", title: "Climate Pilot!" })).toBe(true);
    expect(isSameOpportunityEdition(base, { ...base, url: "https://directory.example/x", organizer: null })).toBe(false);
  });
});

describe("redirects preserve Radar edition paths", () => {
  const publisher = "https://organizer.example/grants";
  it.each(["/2026", "/2027", "/round/2", "/cohort-14", "/edition_03", "/%32%30%32%37"])(
    "does not collapse dated or numbered path selector %s onto a generic landing page",
    suffix => expect(discoveryRadarLink(publisher + suffix, publisher)).toBe(publisher + suffix),
  );

  it("preserves a changed round even if the year matches", () => {
    const input = publisher + "/2027/round-2";
    expect(discoveryRadarLink(input, publisher + "/2027/round-3")).toBe(input);
  });

  it("still deduplicates ordinary aliases and aliases whose edition is retained", () => {
    expect(discoveryRadarLink("https://index.example/program/solar", publisher)).toBe(publisher);
    expect(discoveryRadarLink("https://index.example/solar-2027/round-2", publisher + "/2027/round/2"))
      .toBe(publisher + "/2027/round/2");
  });
});
