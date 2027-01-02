/** Durable, conservative admission control for paid OpenAI requests.
 * Amounts are integer micro-USD. Reservations are never refunded on timeouts
 * because the provider may still bill. This meters BuildMind's admitted calls,
 * not other uses of the API key, taxes, or an exact provider invoice.
 */
export const BUDGET_ENV = "OPENAI_MONTHLY_BUDGET_CENTS";
export function monthlyBudgetCents(env: Record<string,string|undefined> = process.env): number {
  const raw = env[BUDGET_ENV]?.trim() ?? "";
  if (!/^[1-9][0-9]{0,6}$/.test(raw)) return 0;
  const n=Number(raw);
  return Number.isSafeInteger(n) && n <= 20_000 ? n : 0;
}

// Conservative micro-USD per token: intentionally ABOVE published Standard
// input/output and cache-write rates as of 2026-12-30. No unpriced model aliases.
// Byte-count + generous protocol overhead overestimates normal text tokenization.
// Reject sufficiently large requests instead of assuming short-context pricing.
// Review rates before new model or price changes; use a dedicated provider project.
const rates: Readonly<Record<string, readonly [number,number]>> = Object.freeze({
  "gpt-6-luna": [1, 2],
  "gpt-6.1-terra": [6, 12],
  "gpt-6.2-sol": [12, 24],
  "gpt-6.2-astra": [48, 100],
  "gpt-4.1-mini": [4, 10], // legacy, conservatively bounded
});
export function reservationMicros(model: string, body: string, maxCompletionTokens: number): number | null {
  const rate = Object.prototype.hasOwnProperty.call(rates, model) ? rates[model] : undefined;
  const bytes = Buffer.byteLength(body, "utf8");
  if (!rate || bytes > 196_000 || !Number.isSafeInteger(maxCompletionTokens) ||
      maxCompletionTokens < 1 || maxCompletionTokens > 128_000) return null;
  // Includes body, message framing and system/protocol overhead, and uses the
  // full output limit (including reasoning). Minimum reserve remains positive.
  const estimate = Math.ceil((bytes + 4096) * rate[0] + maxCompletionTokens * rate[1]);
  return Number.isSafeInteger(estimate) && estimate > 0 ? estimate : null;
}
async function reserveOpenAIAmount(amount: number | null, signal?: AbortSignal): Promise<boolean> {
  if (typeof window !== "undefined" || signal?.aborted) return false;
  const cents = monthlyBudgetCents();
  if (!cents || amount === null || !Number.isSafeInteger(amount) || amount < 1 || amount > cents * 10_000) return false;
  try {
    const { createAdminClient } = await import("@/lib/supabase/admin");
    const timeout = AbortSignal.timeout(2000);
    const combined = signal ? AbortSignal.any([timeout,signal]) : timeout;
    const { data,error } = await createAdminClient().rpc("reserve_openai_monthly_budget", {
      p_limit_micro_usd: cents * 10_000,
      p_amount_micro_usd: amount,
    }).abortSignal(combined);
    return !error && data === true && !combined.aborted;
  } catch { return false; }
}

export async function reserveOpenAIChat(model: string, body: string, maxCompletionTokens: number, signal?: AbortSignal): Promise<boolean> {
  if (typeof window !== "undefined" || signal?.aborted) return false;
  return reserveOpenAIAmount(reservationMicros(model,body,maxCompletionTokens), signal);
}

/** One bounded gpt-transcribe clip (at most 30s). Reserve twice the current
 * published full-minute rate ($0.0045/min), rather than trusting fractional
 * billing, to remain conservative. No refund if the provider call fails. */
export const VOICE_RESERVATION_MICRO_USD = 9_000;
export async function reserveOpenAIVoice(durationMs: number, signal?: AbortSignal): Promise<boolean> {
  if (!Number.isSafeInteger(durationMs) || durationMs < 1 || durationMs > 30_000) return false;
  return reserveOpenAIAmount(VOICE_RESERVATION_MICRO_USD, signal);
}
