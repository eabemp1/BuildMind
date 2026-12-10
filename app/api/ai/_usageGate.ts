/**
 * app/api/ai/_usageGate.ts
 *
 * One call every user-triggered AI route uses to spend the plan's AI
 * allowance. Returns a ready-made 429 response when the limit is reached
 * (callers just `if (blocked) return blocked;`), otherwise null.
 *
 * "core"    = the daily-action loop (Today, Reflect, onboarding analysis).
 * "general" = everything else (Coach, agents, recovery, calibration, ...).
 *
 * If the usage counters cannot be reached, free users get a 503 (never free,
 * uncounted AI); paid users are let through by enforceAndTrackAIUsage itself.
 */
import { NextResponse } from "next/server";
import { checkAIAllowance, chargeAIUsage, enforceAndTrackAIUsage, type AIUsageFeature, type ChargeOptions, type ChargeReceipt } from "@/app/api/ai/_utils";
import { AIUsageUnavailableError } from "@/lib/server/aiUsageStore";

export function isLimitError(err: unknown): err is Error {
  return err instanceof Error && err.message.toLowerCase().includes("limit reached");
}

function refusal(err: unknown): NextResponse {
  if (isLimitError(err)) {
    return NextResponse.json({ ok: false, success: false, error: err.message, upgradeUrl: "/upgrade" }, { status: 429 });
  }
  if (err instanceof AIUsageUnavailableError) {
    return NextResponse.json({ ok: false, success: false, error: err.message }, { status: 503 });
  }
  // Any other unexpected error: do not let the call through uncounted.
  return NextResponse.json({ ok: false, success: false, error: "AI usage check failed. Please try again." }, { status: 503 });
}

export async function gateAIUsage(userId: string, feature: AIUsageFeature = "general"): Promise<NextResponse | null> {
  try {
    await enforceAndTrackAIUsage(userId, undefined, feature);
    return null;
  } catch (err) {
    return refusal(err);
  }
}

/** The same refusals as gateAIUsage, but reads only: nothing is counted. Null means this person could be charged now. */
export async function peekAIUsage(userId: string, feature: AIUsageFeature = "general", opts: ChargeOptions = {}): Promise<NextResponse | null> {
  try {
    await checkAIAllowance(userId, undefined, feature, opts);
    return null;
  } catch (err) {
    return refusal(err);
  }
}

/**
 * gateAIUsage, but handing back the receipt of what was counted, for a caller that may have to give it back. `receipt.charged` is
 * false when the request was let through without being counted (paid account, counters unreachable): nothing to refund.
 */
export async function chargeAIUsageGate(userId: string, feature: AIUsageFeature = "general", opts: ChargeOptions = {}): Promise<{ blocked: NextResponse } | { receipt: ChargeReceipt }> {
  try {
    return { receipt: await chargeAIUsage(userId, undefined, feature, opts) };
  } catch (err) {
    return { blocked: refusal(err) };
  }
}
