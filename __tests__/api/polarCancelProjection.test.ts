import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("reconciled Polar cancellation follows strict canonical projection boundaries", () => {
  it("only updates the cancellation marker, never reconstructs paid status from provider or editable metadata", () => {
    const route = readFileSync("app/api/billing/cancel/route.ts", "utf8");
    expect(route).toContain('update({ canceled_at: canceledAt })');
    expect(route).toContain('.eq("provider_customer_id", cid).eq("updated_at", row.updated_at)');
    expect(route).toContain("await assertUnchanged()");
    expect(route).not.toContain("persistUserPlan");
    expect(route).not.toContain("billing_subscription_id");
    expect(route).not.toContain("scheduleCancellation");
  });
});
