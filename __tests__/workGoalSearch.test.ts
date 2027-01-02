import { describe, expect, it } from "vitest";
import { catalog, searchCatalog } from "@/lib/work/registry";
import { firstWin, searchByGoal, toolGoals } from "@/components/work/searchByGoal";

const entries = catalog();
const ids = (goal: string) => searchByGoal(entries, goal).map(e => e.id);

describe("Find Work by goal", () => {
  it("covers the whole live catalogue and only the available entries", () => {
    expect(Object.keys(toolGoals).sort()).toEqual(entries.map(e => e.id).sort());
    expect(Object.keys(firstWin).sort()).toEqual(Object.keys(toolGoals).sort());
    for (const pair of Object.values(firstWin)) expect(pair.every(text => text.length > 20)).toBe(true);
    for (const [id, goals] of Object.entries(toolGoals)) {
      for (const goal of goals) expect(ids(goal)).toContain(id);
    }
    expect(searchByGoal(entries.filter(e => e.group === "build"), "find my first customer")).toEqual([]);
  });
  it("handles word order, punctuation and plurals without inventing results", () => {
    expect(ids("How do I find my 1st customers?")).toContain("existing:prospects");
    expect(ids("PRODUCT–market fit")).toContain("visual:pmf");
    expect(ids("charge what should I?")).toContain("existing:pricing_test");
    expect(ids("MVP investor screenshot")).toEqual([]);
    expect(ids("no such goal")).toEqual([]);
  });
  it("keeps label and description results first, blank filters and unique IDs", () => {
    for (const query of ["", "  ", "WhatsApp", "pricing", "a", "email", "feedback", "PMF"]) {
      const direct = searchCatalog(entries, query);
      expect(searchByGoal(entries, query).slice(0,direct.length)).toEqual(direct);
      expect(new Set(ids(query)).size).toEqual(ids(query).length);
    }
  });
});
