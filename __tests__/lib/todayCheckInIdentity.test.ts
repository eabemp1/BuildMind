import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { matchesDisplayedRecommendationReceipt, todayCheckInActionIdentity } from "@/lib/today/checkInIdentity";

const id = "8fe60b9d-1191-4aa8-8c6c-024b9feecdd1";
const previous = "ec331770-373d-4702-8fe4-bb5a55556783";
const action = "Ask a pilot customer what happened after signup";
const stage = "MVP";
const hash = (rowId: string | null, recommendation: string | null) =>
  createHash("sha256").update(JSON.stringify([action, stage, rowId, recommendation])).digest("hex");

describe("Today check-in identity", () => {
  it("preserves the existing signature for older receipt confirmation clients", () => {
    expect(todayCheckInActionIdentity(action, stage, id, previous)).toBe(hash(id, previous));
  });

  it("can verify the exact displayed row pinned to a committed check-in", () => {
    expect(matchesDisplayedRecommendationReceipt(hash(id, id), action, stage, id)).toBe(true);
  });

  it("does not train the previous action after a switch to indistinguishable wording", () => {
    expect(matchesDisplayedRecommendationReceipt(hash(id, id), action, stage, previous)).toBe(false);
  });

  it("does not reinterpret an older receipt whose displayed and prediction IDs disagreed", () => {
    expect(matchesDisplayedRecommendationReceipt(hash(id, previous), action, stage, previous)).toBe(false);
  });

  it("does not guess a row when the receipt was committed without a learning ID", () => {
    expect(matchesDisplayedRecommendationReceipt(hash(null, null), action, stage, id)).toBe(false);
    expect(matchesDisplayedRecommendationReceipt(null, action, stage, id)).toBe(false);
  });
});
