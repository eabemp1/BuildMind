import { createHash } from "node:crypto";

/** Existing check-in receipt hash. Do not change its wire format or older retries break. */
export function todayCheckInActionIdentity(
  taskTitle: string,
  stage: string,
  logRowId: unknown,
  recommendationId: unknown,
): string {
  return createHash("sha256").update(JSON.stringify([taskTitle, stage, logRowId, recommendationId])).digest("hex");
}

/**
 * A mutable user-wide hint is never evidence by itself. It can name a row only
 * when both original receipt IDs agreed on that exact displayed action.
 */
export function matchesDisplayedRecommendationReceipt(
  actionIdentity: string | null | undefined,
  taskTitle: string,
  stage: string,
  rowId: string,
): boolean {
  return Boolean(actionIdentity && rowId &&
    actionIdentity === todayCheckInActionIdentity(taskTitle, stage, rowId, rowId));
}
