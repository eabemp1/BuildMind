import { describe, it, expect } from "vitest";
import { pickBriefingForProject, briefingProjectId, todayActionForProject } from "@/lib/briefingScope";
import { currentTodayTask, workItemLabel } from "@/lib/work/todayMatch";

const rows = [
  { id: 1, raw_context: { projectId: "bike" } },
  { id: 2, raw_context: { projectId: "tutor" } },
  { id: 3, raw_context: { gaps: [] } },
];

describe("briefing scope", () => {
  it("picks only the briefing written for that project", () => {
    expect(pickBriefingForProject(rows, "tutor")?.id).toBe(2);
    expect(pickBriefingForProject(rows, "bike")?.id).toBe(1);
  });
  it("a missing, unknown or unrecorded project matches nothing", () => {
    expect(pickBriefingForProject(rows, "other")).toBeNull();
    expect(pickBriefingForProject(rows, null)).toBeNull();
    expect(pickBriefingForProject([rows[2]], "tutor")).toBeNull();
    expect(pickBriefingForProject(undefined, "tutor")).toBeNull();
    expect(briefingProjectId({ raw_context: null })).toBeNull();
  });
  it("Today's cached task belongs to one project", () => {
    const cache = { projectId: "bike", data: { action: "Interview three people" } };
    expect(todayActionForProject(cache, "bike")).toBe("Interview three people");
    expect(todayActionForProject(cache, "tutor")).toBeNull();
    expect(todayActionForProject({ data: { action: "x" } }, "bike")).toBeNull();
  });
});

describe("Work item label", () => {
  const cache = { date: "2026-12-03", projectId: "bike", data: { action: "Interview three people about their current workarounds" } };
  it("calls the current task Today's task", () => {
    const t = currentTodayTask(cache, "bike", "2026-12-03");
    expect(workItemLabel("Interview three people about their current workarounds", t)).toBe("Today's task");
  });
  it("an older saved plan is a saved plan, even from the same project", () => {
    const t = currentTodayTask(cache, "bike", "2026-12-03");
    expect(workItemLabel("Find and Call a Bike Shop", t)).toBe("Saved plan");
  });
  it("cannot be verified when the cache is another project's, another day's, or missing", () => {
    expect(currentTodayTask(cache, "tutor", "2026-12-03")).toBeNull();
    expect(currentTodayTask(cache, "bike", "2026-12-04")).toBeNull();
    expect(currentTodayTask(null, "bike", "2026-12-03")).toBeNull();
    expect(workItemLabel("Interview three people about their current workarounds", null)).toBe("Saved plan");
  });
});
