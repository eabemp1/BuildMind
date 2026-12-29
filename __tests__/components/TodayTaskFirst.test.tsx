import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
const page = readFileSync(new URL("../../app/today/page.tsx", import.meta.url), "utf8");
const command = readFileSync(new URL("../../components/today/TodayCommandCenter.tsx", import.meta.url), "utf8");
describe("Today task hierarchy and scope invariants", () => {
  it("renders the real action before the stage/audience, check-in before daily context, and retains evening closeout", () => {
    const action = page.indexOf("<TodayCommandCenter");
    const checkin = page.indexOf('id="checkin"');
    expect(action).toBeGreaterThan(0);
    for (const part of ["<TaskAudience", "<EnergyCheck", "<PathCard", "<CompanionBrief", "<EveningCloseout", "<StatusTicker"]) expect(page.indexOf(part, action)).toBeGreaterThan(action);
    expect(checkin).toBeGreaterThan(action);
    expect(page.indexOf('aria-label="Daily context"')).toBeGreaterThan(checkin);
    expect(page).not.toContain("taskPillExpanded");
    expect(command).toContain('getElementById("checkin")');
    expect(command).toContain(">Check in</button>");
  });
  it("keys action state to project and stage, does not fall back before checking the saved action", () => {
    expect(page).toContain("key={JSON.stringify([project?.id, project?.startup_stage])}");
    expect(page).toContain("(actionLoading || !actionChecked) && !aiAction");
    expect(page).toContain("if (signal.aborted) return;");
    expect(page).toContain('const actionData = aiFetchFailed ? null');
    expect(page).toContain("recommendation_id: actionData?.intelligence?.recommendation_id");
  });
});
