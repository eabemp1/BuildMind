import { describe, expect, it } from "vitest";
import { visibleTodayLink } from "@/components/layout/TodayFocus";
import { firstWin } from "@/lib/today/firstWin";

describe("First dashboard", () => {
  it("keeps discovery scoped and makes the full navigation reachable", () => {
    const links = ["/today","/projects","/work","/progress","/customers","/ai-coach"];
    expect(links.filter(h => visibleTodayLink(h, "pending"))).toEqual(["/today","/projects"]);
    expect(links.filter(h => visibleTodayLink(h, "project"))).toEqual(["/today","/projects"]);
    expect(links.filter(h => visibleTodayLink(h, "task"))).toEqual(["/today","/projects","/work"]);
    expect(links.filter(h => visibleTodayLink(h, "complete"))).toEqual(["/today","/projects","/progress"]);
    expect(links.filter(h => visibleTodayLink(h, "full"))).toEqual(links);
  });
  it("uses the current task and honors an existing draft", () => {
    expect(firstWin("validation_kit", false).interview).toBe(true);
    expect(firstWin("validation_kit", true)).toMatchObject({interview:false, label:"Open saved work"});
    expect(firstWin("outreach", false).label).toBe("Prepare my message");
    expect(firstWin("pricing_test", false).evidence).toContain("committed");
    expect(firstWin("launch_plan", false).label).toContain("launch");
    expect(firstWin("build_plan", false).label).toContain("build");
    expect(firstWin("action_plan", false, "Ask 3 founders what they tried").interview).toBe(true);
    expect(firstWin("action_plan", true, "Ask 3 founders what they tried").interview).toBe(false);
    expect(firstWin(null, false).interview).toBe(false);
  });
});
