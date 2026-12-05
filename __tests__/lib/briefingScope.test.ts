import { describe, it, expect } from "vitest";
import { pickBriefingForProject, briefingProjectId, todayActionForProject } from "@/lib/briefingScope";
import { currentTodayTask, workItemLabel } from "@/lib/work/todayMatch";
import { acceptBriefingReply } from "@/lib/briefingReply";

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

describe("Work item label (decided by the server, never by wording)", () => {
  it("is Today's task only when the server verified it", () => {
    expect(workItemLabel(true)).toBe("Today's task");
    for (const v of [false, null, undefined] as const) expect(workItemLabel(v)).toBe("Saved plan");
  });
  it("the Today cache is only a candidate for the project and day it was written for", () => {
    const cache = { date: "2026-12-03", projectId: "bike", data: { action: "Interview three people" } };
    expect(currentTodayTask(cache, "bike", "2026-12-03")).toBe("Interview three people");
    expect(currentTodayTask(cache, "tutor", "2026-12-03")).toBeNull();
    expect(currentTodayTask(cache, "bike", "2026-12-04")).toBeNull();
    expect(currentTodayTask(null, "bike", "2026-12-03")).toBeNull();
  });
});

describe("a slow briefing reply", () => {
  it("is dropped when another project is open now", () => {
    expect(acceptBriefingReply("bike", "tutor", { projectId: "tutor" })).toBe(false);
  });
  it("is dropped when it was written for a different project than the one requested", () => {
    expect(acceptBriefingReply("tutor", "tutor", { projectId: "bike" })).toBe(false);
    expect(acceptBriefingReply("tutor", "tutor", { projectId: null })).toBe(false);
  });
  it("is shown when it is for the open project", () => {
    expect(acceptBriefingReply("tutor", "tutor", { projectId: "tutor" })).toBe(true);
  });
});
