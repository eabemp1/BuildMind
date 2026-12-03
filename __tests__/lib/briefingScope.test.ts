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

describe("Work label for a plan opened by id", () => {
  const task = "Interview three people about their current workarounds";
  it("today's task only when it was prepared today (a day either side allows for UTC vs local day)", () => {
    expect(workItemLabel(task, task, { opensSavedPlan: true, preparedDay: "2026-12-03", today: "2026-12-03" })).toBe("Today's task");
    expect(workItemLabel(task, task, { opensSavedPlan: true, preparedDay: "2026-12-02", today: "2026-12-03" })).toBe("Today's task");
  });
  it("the same words on an older plan, or an unknown day, are a saved plan", () => {
    expect(workItemLabel(task, task, { opensSavedPlan: true, preparedDay: "2026-11-20", today: "2026-12-03" })).toBe("Saved plan");
    expect(workItemLabel(task, task, { opensSavedPlan: true, preparedDay: null, today: "2026-12-03" })).toBe("Saved plan");
    expect(workItemLabel(task, task, { opensSavedPlan: true, preparedDay: "garbage", today: "2026-12-03" })).toBe("Saved plan");
  });
  it("a task in the URL alone proves nothing", () => {
    expect(workItemLabel("Find and Call a Bike Shop", task, { opensSavedPlan: true, preparedDay: "2026-12-03", today: "2026-12-03" })).toBe("Saved plan");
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
