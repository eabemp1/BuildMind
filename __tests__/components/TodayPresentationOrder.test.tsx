import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const page = readFileSync("app/today/page.tsx", "utf8");
describe("presentation-only Today order", () => {
  it("prioritizes the actual task and check-in while retaining daily context", () => {
    const action = page.indexOf("<TodayCommandCenter");
    const checkin = page.indexOf('id="checkin"');
    const context = page.indexOf('aria-label="Daily context"');
    expect(action).toBeGreaterThan(0);
    expect(page.indexOf("<TaskAudience")).toBeGreaterThan(action);
    expect(checkin).toBeGreaterThan(action);
    expect(context).toBeGreaterThan(checkin);
    for (const element of ["<EnergyCheck", "<StatusTicker", "<CompanionBrief", "<RadarBar", "<PathCard"]) {
      expect(page.indexOf(element, context)).toBeGreaterThan(context);
    }
  });
  it("keeps the full task visible in evening mode, debt/risk gates and receipt identity", () => {
    expect(page).toContain('aria-label="Today\'s recommendation"');
    expect(page.indexOf("<EveningCloseout")).toBeGreaterThan(page.indexOf('id="checkin"'));
    expect(page).not.toContain("(!isEveningSurfaced || taskPillExpanded)");
    expect(page).toContain("debtSuppression && !aiAction");
    expect(page).toContain("criticalSignal ? <RiskInterrupt signal={criticalSignal} /> : null");
    expect(page.indexOf("<RiskInterrupt signal")).toBeGreaterThan(page.indexOf('id="checkin"'));
    expect(page.indexOf("<FounderBrief summary={founderBrief}")).toBeLessThan(page.indexOf("<TodayCommandCenter"));
    expect(page).toContain("action={linkifyChannels(sanitizeOutput(presentationData!.action))}");
    expect(page).toContain("actionTitle={presentationData?.action ? sanitizeOutput(presentationData.action) : null}");
    expect(page).toContain("const draftTask = actionData?.action ?? null");
    expect(page).toContain("onReplace={handlePreTaskReplace}");
    expect(page).toContain("<PendingCheckInReceipt");
    expect(page).toContain("void handleCheckIn(chip.id");
    expect(page).toContain("operationId: pending?.operationId");
    expect(page).toContain('onClick={() => checkinEl?.scrollIntoView');
  });
});
