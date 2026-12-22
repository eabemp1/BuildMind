import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { BLOCKER_ROUTES, CONCERN_TOOL, routeForConcerns } from "@/lib/onboarding/blockerRoute";
import { strikeFirstTask } from "@/lib/todayFirstRun";

const now = Date.parse("2026-12-22T10:00:00Z");

describe("onboarding concern to first action", () => {
  it.each([
    ["I need my first customers", "find_customers"],
    ["Avoiding talking to customers", "find_customers"],
    ["I want to test my idea", "experiment"],
    ["Don't know if people want this", "experiment"],
    ["A competitor is ahead of me", "break_my_startup"],
  ])("routes %s to %s", (concern, tool) => {
    expect(routeForConcerns([concern])?.tool).toBe(tool);
  });

  it("uses the first tapped concern that has a tool", () => {
    expect(routeForConcerns(["Feeling exhausted", "A competitor is ahead of me", "I need my first customers"])?.tool).toBe("break_my_startup");
  });

  it("leaves other concerns to the existing first task", () => {
    expect(routeForConcerns(["Feeling exhausted", "constructor"])).toBeNull();
    expect(routeForConcerns([])).toBeNull();
  });

  it.each(Object.values(BLOCKER_ROUTES))("$tool task passes Today's first-task checks", (route) => {
    const saved = { task: route.task, why: route.why, tool: route.tool, at: new Date(now).toISOString() };
    expect(strikeFirstTask(saved, undefined, undefined, now)).toMatchObject({ action: route.task, why: route.why, first_step: route.firstStep });
    // A replaced task is not shown again.
    expect(strikeFirstTask(saved, undefined, route.task, now)).toBeNull();
  });

  it("only offers concerns that the onboarding screen shows", () => {
    const page = readFileSync(new URL("../../app/onboarding/page.tsx", import.meta.url), "utf8");
    const chips = page.slice(page.indexOf("const WORRY_CHIPS"), page.indexOf("];", page.indexOf("const WORRY_CHIPS")));
    const goals = page.slice(page.indexOf("const GOAL_CHIPS"), page.indexOf("const WORRY_CHIPS"));
    for (const concern of Object.keys(CONCERN_TOOL)) expect(goals + chips).toContain(concern);
    expect(page).toContain("routeForConcerns(resolvedWorries)");
  });

  it("does not save a goal as avoidance, and previews the routed task", () => {
    const page = readFileSync(new URL("../../app/onboarding/page.tsx", import.meta.url), "utf8");
    expect(page).toContain("body: JSON.stringify({ worries: avoided })");
    expect(page).toContain("result={withRoute(strikeResult, founderWorries)}");
  });
});
