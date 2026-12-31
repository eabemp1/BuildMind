import {readFileSync} from "node:fs";
import {describe,it,expect} from "vitest";
describe("shared Polar cancellation preserves signed projector authority",()=>{
 it("verified provider changes are pending unless already projected; never direct writes",()=>{
  const route=readFileSync("app/api/billing/cancel/route.ts","utf8");
  expect(route).toContain("await assertUnchanged()");expect(route).toContain("projectionPending:true");expect(route).toContain("},202)");
  expect(route).not.toMatch(/\.from\("subscriptions"\)\.update|persistUserPlan|billing_subscription_id|scheduleCancellation|modifiedAt\)/);
 });
});
