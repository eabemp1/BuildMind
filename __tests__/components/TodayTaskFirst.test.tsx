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
    expect(page).toContain("key={JSON.stringify([owner.id, project?.id, project?.startup_stage, dayKey])}");
    expect(page).toContain("(actionLoading || !actionChecked) && !aiAction");
    expect(page).toContain("if (signal.aborted) return;");
    expect(page).toContain('const actionData = aiFetchFailed ? null');
    expect(page).toContain("recommendation_id: actionData?.intelligence?.recommendation_id");
  });
});
describe("confirmed action and check-in scope", () => {
  it("does not adopt a late confirmed swap after the keyed Today view unmounts", () => {
    expect(page).toContain("return () => { scopeMounted.current = false; }");
    expect(page).toContain("return scopeMounted.current && current.aiAction === aiAction");
    expect(page).toContain("commitAlternativeSwap(");
  });
  it("blocks check-in while the alternative is unconfirmed, and drops late acknowledgement UI writes after scope switch", () => {
    expect(page).toContain("checkInFired.current || swapInFlight.current || swapStatus !== null");
    expect(page).toContain("disabled={submitting || swapStatus !== null || !actionData?.action");
    expect(page.indexOf("if (!scopeMounted.current) return;")).toBeLessThan(page.indexOf('storage.setJSON("bm_today_action", todayActionState)'));
  });
});

it("keeps a saved preview read-only until owner-scoped state/pin confirmation and checks completion before AI", () => {
  expect(page.indexOf('setSavedPreview(preview?.data ?? null)')).toBeLessThan(page.indexOf('readTodayBehavior<Behavior>(signal, userId)'));
  expect(page.indexOf('state.checkin_done_date === today')).toBeLessThan(page.indexOf('const requestBody = JSON.stringify'));
  expect(page).toContain('setOwner(null); setAuthChecked(!next)');
  expect(page).toContain('useProjectSummariesQuery(owner.id)');
  expect(page).toContain('const presentationData = actionData ? cohereTodayPresentation(actionData) : null');
  expect(page).toContain('const draftTask = actionData?.action ?? null');
});

it("explicit replacement sends the current rejected raw action rather than a mount-time closure", () => {
  const handler = page.slice(page.indexOf("const handlePreTaskReplace"), page.indexOf("async function handleAcknowledgeDebt"));
  expect(handler).toContain("lastRejectedActionRef.current = aiAction?.action ?? null");
  expect(handler).toContain("[userId, aiAction, markUndone]");
  expect(page).toContain("excludeAction: lastRejectedActionRef.current ?? undefined");
});
