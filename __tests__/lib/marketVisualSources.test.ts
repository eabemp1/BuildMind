import { describe, it, expect } from "vitest";
import { buildMarketVisual } from "@/lib/marketWatch/visual";

describe("Market Watch shows where each line came from", () => {
  const now = new Date("2026-11-26T13:00:00Z");
  const watch = {
    weekStart: "2026-11-23", scannedAt: "2026-11-25", baseline: false,
    changes: [{ kind: "price" as const, text: "Acme now shows $20/mo.", checkedAt: "2026-11-25", url: "https://acme.com/pricing" }],
    competitors: [{ name: "Acme", url: "https://acme.com", ok: true, title: "Acme", price: "$20/mo" }],
    threads: [{ url: "https://reddit.com/r/x/1", title: "Acme alternatives?", about: "Acme", status: "this_week" as const, publisher: "reddit.com", publishedAt: "2026-11-24", checkedAt: "2026-11-25" }],
  };
  it("gives every change, competitor and thread a source url", () => {
    const { visual } = buildMarketVisual(watch, now);
    const trees = visual.panels.filter((p) => p.type === "tree") as Array<{ title: string; branches: Array<{ url?: string }> }>;
    expect(trees.map((t) => t.title)).toEqual(["What changed", "Prices printed on their pages", "Published this week"]);
    for (const t of trees) expect(t.branches.every((b) => !!b.url)).toBe(true);
    const week = trees.find((t) => t.title === "Published this week") as unknown as { branches: Array<{ note?: string }> };
    expect(week.branches[0].note).toContain("reddit.com");
    expect(week.branches[0].note).toContain("published 2026-11-24");
    expect(week.branches[0].note).toContain("checked 2026-11-25");
  });
  it("lists no threads panel when none were found", () => {
    const { visual } = buildMarketVisual({ ...watch, threads: [] }, now);
    expect(visual.panels.some((p) => p.type === "tree" && p.title === "Published this week")).toBe(false);
  });
  it("shows observed dates on competitor branches and price changes, but not fabricated publication dates", () => {
    const { visual } = buildMarketVisual(watch, now);
    const trees = visual.panels.filter(p => p.type === "tree");
    expect(trees[0].branches[0].note).toBe("checked 2026-11-25");
    expect(trees[1].branches[0].note).toBe("$20/mo · checked 2026-11-25");
  });
  it("preserves sources from older scans without presenting them as current evidence", () => {
    const { visual, summary, changeCount } = buildMarketVisual(watch, new Date("2026-12-11T13:00:00Z"));
    expect(summary).toContain("No scan for the current week");
    expect(summary).toContain("2026-11-23");
    expect(changeCount).toBe(1);
    expect(visual.subtitle).toContain("2026-11-23");
    expect(visual.panels.some(p => p.title === "Published this week")).toBe(false);
    const panel = visual.panels.find(p => p.type === "tree" && p.title === "Published during the saved scan week");
    expect(panel).toMatchObject({ branches: [{ url: watch.threads[0].url, note: expect.stringContaining("published 2026-11-24") }] });
  });
  it("does not call a stale empty scan a quiet current week or make up checked dates", () => {
    const { visual, summary } = buildMarketVisual({ ...watch, scannedAt: undefined, changes: [], threads: [] }, new Date("2026-12-11T13:00:00Z"));
    expect(summary).not.toMatch(/quiet week|nothing changed/i);
    expect(visual.panels.some(p => p.title === "Quiet week")).toBe(false);
    expect(JSON.stringify(visual.panels)).not.toMatch(/checked 2026-12-11/);
  });
});
