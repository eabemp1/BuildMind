import { describe, it, expect } from "vitest";
import { referralAsk } from "@/lib/leads/referral";

describe("referralAsk", () => {
  const ask = referralAsk({ sourceName: "CIHRM Ghana", customers: "talent matchers and small agencies", place: "Accra, Ghana" });
  it("asks for an introduction and names the source", () => {
    expect(ask).toContain("CIHRM Ghana");
    expect(ask).toMatch(/point me to one member or organiser/);
  });
  it("never pitches: no pilot, no free trial, no product claim, no urgency", () => {
    expect(ask).not.toMatch(/pilot|free|trial|discount|our product|our app|limited|offer|buy|pay/i);
  });
  it("is bounded for long inputs", () => {
    expect(referralAsk({ sourceName: "x".repeat(500), customers: "y".repeat(500) }).length).toBeLessThan(420);
  });
});
