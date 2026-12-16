import { describe, expect, it } from "vitest";
import { pickCandidates } from "@/lib/radar/discover";

const grant = (url: string) => ({ title: "Solar startup grant", snippet: "Grants for solar startups.", url });
const competition = (url: string) => ({ title: "Startup pitch competition", snippet: "Enter the pitch competition.", url });

describe("bounded Radar discovery candidate selection", () => {
  it("keeps different cohort parameters while dropping duplicate tracker URLs", () => {
    const hits = [
      grant("https://publisher.example/grant?cycle=2027&utm_source=publisher"),
      grant("https://publisher.example/grant?cycle=2027&utm_source=registry"),
      grant("https://publisher.example/grant?cycle=2028"),
    ];
    const result = pickCandidates([{ wanted: "grant", hits }], new Set(), 6);
    expect(result.picked.map(h => new URL(h.url).searchParams.get("cycle"))).toEqual(["2027", "2028"]);
    expect(result.dropped.seen).toBe(1);
  });

  it("reserves space for another stage-relevant type when the first provider group fills the budget", () => {
    const many = [1, 2, 3, 4, 5].map(i => grant("https://publisher.example/grant/" + i));
    const result = pickCandidates([
      { wanted: "grant", hits: many },
      { wanted: "competition", hits: [competition("https://elsewhere.example/pitch")] },
    ], new Set(), 3);
    expect(result.picked.map(h => h.wanted)).toEqual(["grant", "competition", "grant"]);
  });
});
