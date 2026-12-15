import type { QuickBreakScope } from "@/lib/server/breakQuickBudget";
import { createAdminClient } from "@/lib/supabase/admin";
import { spendAIUsage, AIUsageUnavailableError, type SpendResult } from "@/lib/server/aiUsageStore";
import { normalizePlan } from "@/lib/plan";
import { getPlanContext } from "@/lib/server/plan";
import { checkBudget, recordCall, type BudgetTier } from "@/lib/server/aiBudget";
import { callModel, callModelJSON, hasAIProvider } from "@/lib/ai-providers";

// Plan-aware AI limits
// Free:    30 calls/month (monthly cap) AND 3 calls/day (daily burst cap)
// Builder: 1,500/month, 80/day — a high ceiling, not a true "-1 unlimited".
//
// FIX: previously Builder was -1/-1 (genuinely unlimited). Founding members
// convert onto this exact plan (see app/api/billing/checkout/route.ts +
// lib/billing/pricing.ts) via a locked-in discount, so a single high-usage
// founding member with no cap could exhaust the shared Groq/Cerebras/
// OpenRouter free-tier rate limits and degrade the app for every other user,
// regardless of what anyone is paying. 80/day (~2,400/month ceiling if used
// daily) is generous enough that no realistic legitimate usage pattern hits
// it, while still bounding the worst case.
//
// NOTE: if your pricing page advertises "unlimited AI" anywhere, either
// update that copy to something like "generous usage" or raise these numbers
// further — the goal here is a safety ceiling, not a customer-facing wall.
//
// The daily cap prevents a free user from burning their entire monthly
// quota in a single day. The monthly cap remains the binding long-run
// constraint for both plans now.
//
// FEATURE SPLIT (added): these limits used to be shared across every AI
// route — a free user chatting twice with AI Coach had no calls left to
// generate today's action, which is the entire habit loop the product is
// built around. "core" now has its own, much more generous allowance
// reserved for the one-task-a-day generation (today-action route). It is
// naturally used ~1-2x/day by a real user, so a high ceiling here costs
// nothing in practice while guaranteeing the core loop is never blocked by
// usage on the open-ended, more expensive "general" surfaces (Coach,
// Break My Startup, reflections), which keep the original tighter limits.
import { PLAN_MONTHLY_LIMITS, PLAN_DAILY_LIMITS, CORE_MONTHLY_LIMITS, CORE_DAILY_LIMITS } from "@/lib/aiLimits";
export { PLAN_MONTHLY_LIMITS, PLAN_DAILY_LIMITS, CORE_MONTHLY_LIMITS, CORE_DAILY_LIMITS };

export type AIUsageFeature = "general" | "core";

export function hasAdminEnv(): boolean {
  const has = Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
    process.env.SUPABASE_SERVICE_ROLE_KEY
  );
  if (!has && process.env.NODE_ENV === "production") {
    console.error(
      "[buildmind] SUPABASE_SERVICE_ROLE_KEY is not set. " +
      "Memory writes, quality logging, and personalization are disabled. " +
      "Set this env var in Vercel to enable full AI intelligence."
    );
  }
  return has;
}

export function hasGroqKey(): boolean {
  return hasAIProvider();
}

/** Who the caller is for AI limits: their plan, which allowance applies and what it is. Shared by the charge and the read-only check. */
async function resolveAllowance(userId: string, planOverride: string | undefined, feature: AIUsageFeature) {
  // Look up a fresh auth user so stale JWT metadata cannot keep Builder users
  // trapped behind free-tier AI caps.
  let plan = normalizePlan(planOverride);
  let isTrial = false;
  try {
    const ctx = await getPlanContext(userId);
    plan = ctx.plan;
    isTrial = ctx.trial;
  } catch {
    plan = normalizePlan(planOverride);
  }

  // Trial accounts get Builder FEATURES but their own, smaller AI allowance
  // (see lib/aiLimits.ts). Paying customers are never treated as trial.
  const limitKey = plan === "builder" && isTrial ? "trial" : plan;
  const budgetTier: BudgetTier = limitKey === "trial" ? "trial" : plan === "builder" ? "paid" : "free";
  const monthlyLimits = feature === "core" ? CORE_MONTHLY_LIMITS : PLAN_MONTHLY_LIMITS;
  const dailyLimits    = feature === "core" ? CORE_DAILY_LIMITS   : PLAN_DAILY_LIMITS;
  const monthlyLimit = monthlyLimits[limitKey] ?? monthlyLimits.free;
  const dailyLimit   = dailyLimits[limitKey]   ?? dailyLimits.free;
  const strict = plan === "free" || limitKey === "trial"; // counters unreachable: these fail CLOSED, paid users fail open
  return { plan, limitKey, budgetTier, monthlyLimit, dailyLimit, strict };
}

function limitError(feature: AIUsageFeature, a: Awaited<ReturnType<typeof resolveAllowance>>, blocked: "daily" | "monthly"): Error {
  if (blocked === "daily") {
    const limitLabel = a.dailyLimit === -1 ? "unlimited" : String(a.dailyLimit);
    const what = feature === "core" ? "today's action generation" : "AI Coach and other AI features";
    return new Error(
      `Daily AI limit reached for ${what} (${limitLabel} calls/day on the ${a.limitKey === "trial" ? "trial" : a.plan} plan). ` +
      `Your limit resets at midnight UTC${a.strict ? ", or upgrade to Builder for a much higher ceiling" : ""}.`,
    );
  }
  return new Error(`Monthly AI limit reached (${a.monthlyLimit} calls).${a.strict ? " Upgrade to Builder for far more AI." : ""}`);
}

const utcStamps = (now = new Date()) => {
  const month = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  return { month, today: `${month}-${String(now.getUTCDate()).padStart(2, "0")}` };
};

/**
 * What a charge actually did. `charged` is true only when the counters confirmed one counted call; `month` and `today` are the UTC
 * month and day it was counted against, fixed at the moment of the charge. A refund must use these, not the clock at refund time.
 */
export interface ChargeReceipt { charged: boolean; month: string; today: string; mode?: "v2" | "legacy" }

/**
 * `strict`: for a caller that spends something else it cannot get back (a provider search) and may have to refund the charge.
 * Charges only the per-bucket counter (never the legacy shared ones, which have no refund) and fails CLOSED for every plan when
 * counters cannot be read or charged: nothing is let through uncounted.
 */
export interface ChargeOptions { strict?: boolean }

export async function enforceAndTrackAIUsage(
  userId: string,
  planOverride?: string,
  feature: AIUsageFeature = "general",
): Promise<void> {
  await chargeAIUsage(userId, planOverride, feature);
}

/** enforceAndTrackAIUsage, returning the receipt. Throws exactly what it throws. */
export async function chargeAIUsage(
  userId: string,
  planOverride?: string,
  feature: AIUsageFeature = "general",
  opts: ChargeOptions = {},
): Promise<ChargeReceipt> {
  if (!hasAdminEnv()) return { charged: false, ...utcStamps() }; // dev mode — skip limits
  // FIX #1: Compute date values once at the top — prevents the const re-declaration
  // bug where the second `const d` shadowed the first, making `month` and `today`
  // derive from two different Date objects (potential TZ-boundary mismatch).
  const { month, today } = utcStamps();
  const a = await resolveAllowance(userId, planOverride, feature);
  const { plan, limitKey, budgetTier, monthlyLimit, dailyLimit } = a;

  // Global budget guard: when today's total AI load is high, free and trial
  // traffic is paused first. Paying users are never blocked here.
  const budget = await checkBudget(budgetTier);
  if (!budget.allowed) throw new Error(budget.reason);

  // Every call is counted here, once, atomically: both caps are checked and
  // both counters incremented in a single step (see lib/server/aiUsageStore.ts).
  let result: SpendResult;
  try {
    result = await spendAIUsage({ userId, feature, month, today, monthlyLimit, dailyLimit, ...(opts.strict ? { v2Only: true } : {}) });
  } catch (err) {
    // Counters unreachable. A free user fails CLOSED — otherwise a broken
    // counter would silently mean unlimited free AI. Paid users fail open so an
    // outage never blocks someone who is paying.
    console.error("[ai-usage] counter unavailable:", err);
    if (opts.strict || plan === "free" || limitKey === "trial") throw new AIUsageUnavailableError();
    return { charged: false, month, today }; // let through UNCOUNTED: there is nothing to refund
  }

  if (result.ok) {
    await recordCall(budgetTier); // global load counter (never throws)
    return { charged: true, month, today, mode: result.mode };
  }

  throw limitError(feature, a, result.blocked);
}

/**
 * Would enforceAndTrackAIUsage let this person through right now? Reads only: it counts nothing and changes nothing. Used where a
 * different scarce thing (Discovery's shared search slot) must be spent only for someone who can then be charged. The charge itself
 * stays authoritative: two requests can both pass this check and only one pass the charge.
 * Throws the same errors as enforceAndTrackAIUsage (limit reached, or AIUsageUnavailableError for a free/trial person whose counters cannot be read).
 */
export async function checkAIAllowance(userId: string, planOverride?: string, feature: AIUsageFeature = "general", opts: ChargeOptions = {}): Promise<void> {
  if (!hasAdminEnv()) return;
  const { month, today } = utcStamps();
  const a = await resolveAllowance(userId, planOverride, feature);
  const budget = await checkBudget(a.budgetTier);
  if (!budget.allowed) throw new Error(budget.reason);
  if (a.dailyLimit === -1 && a.monthlyLimit === -1) return;
  try {
    const admin = createAdminClient();
    const [d, m] = await Promise.all([
      admin.from("ai_usage_by_day").select("count").eq("user_id", userId).eq("date", today).eq("feature", feature).maybeSingle(),
      admin.from("ai_usage_by_month").select("count").eq("user_id", userId).eq("month", month).eq("feature", feature).maybeSingle(),
    ]);
    if (d.error || m.error) throw new Error((d.error ?? m.error)!.message);
    const day = Number((d.data as { count?: number } | null)?.count ?? 0);
    const mon = Number((m.data as { count?: number } | null)?.count ?? 0);
    if (a.dailyLimit !== -1 && day >= a.dailyLimit) throw limitError(feature, a, "daily");
    if (a.monthlyLimit !== -1 && mon >= a.monthlyLimit) throw limitError(feature, a, "monthly");
  } catch (err) {
    if (err instanceof Error && err.message.toLowerCase().includes("limit reached")) throw err;
    console.error("[ai-usage] allowance check could not read counters:", err);
    if (a.strict || opts.strict) throw new AIUsageUnavailableError();
  }
}

/**
 * groqChat — calls Groq with plain text response (not JSON mode).
 * Use this for conversational AI coach responses.
 */
export async function groqChat(systemPrompt: string, messages: { role: "user" | "assistant"; content: string }[], extra: { prefer?: "gemini"; geminiTimeoutMs?: number; feature?: string } = {}): Promise<string> {
  return callModel(
    [{ role: "system", content: systemPrompt }, ...messages],
    { role: "fast", temperature: 0.7, maxTokens: 800, ...extra },
  );
}

/**
 * groqJSON — calls Groq expecting a JSON object response.
 * Use this for structured data (roadmaps, analysis, etc).
 */
export async function groqJSON<T>(systemPrompt: string, userPrompt: string, extra: { prefer?: "gemini"; geminiTimeoutMs?: number; feature?: string; temperature?: number; quickScope?: QuickBreakScope } = {}): Promise<T> {
  return callModelJSON<T>(
    [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ],
    { role: "fast", temperature: 0.3, maxTokens: 1200, ...extra },
  );
}

/**
 * groqReasoningJSON — like groqJSON but routes to the reasoning chain.
 * Use for deep multi-factor analysis (viability scoring, risk critique, founder insight synthesis).
 * Falls back gracefully to the fast chain if reasoning models are unavailable.
 */
export async function groqReasoningJSON<T>(systemPrompt: string, userPrompt: string): Promise<T> {
  return callModelJSON<T>(
    [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ],
    { role: "reasoning", temperature: 0.2, maxTokens: 1400 },
  );
}

export async function createUserNotification(userId: string, message: string, type = "ai_recommendation") {
  if (!hasAdminEnv()) return;
  const supabase = createAdminClient();
  await supabase.from("notifications").insert({ user_id: userId, type, message, is_read: false });
}

/**
 * logReflexionQuality — runs Agent B's checklist against a generated output
 * and writes the verdict to reflexion_quality_log.
 *
 * Called fire-and-forget from every route that generates AI tasks.
 * This is what makes the gatekeeper measurable — without logging, you cannot
 * know if it's rejecting 0% or 40% of outputs.
 */
export async function logReflexionQuality(params: {
  userId: string;
  projectId?: string;
  context: string;          // "today_action" | "coach" | "morning_briefing" | etc.
  originalOutput?: string;  // what Agent A generated (optional)
  finalOutput: string;      // what was actually returned to the user
  stage?: string;
  targetUsers?: string;
  momentumScore?: number;
}): Promise<void> {
  if (!hasAdminEnv()) return;
  const { createAdminClient: adminClient } = await import("@/lib/supabase/admin");
  const supabase = adminClient();

  // Run the same specificity checklist as Agent B
  const checks = {
    hasNumber:       /\b\d+\b/.test(params.finalOutput),
    hasPlatform:     /(linkedin|whatsapp|email|twitter|phone|in person|slack|telegram|instagram)/i.test(params.finalOutput),
    hasUserType:     params.targetUsers ? params.finalOutput.toLowerCase().includes(params.targetUsers.toLowerCase().split(" ")[0]) : true,
    notTooGeneric:   !/\b(some people|potential users|your audience|people who)\b/i.test(params.finalOutput),
    hasConcreteVerb: /(message|call|send|post|dm|email|reach out to|interview|show|share|pitch)/i.test(params.finalOutput),
  };

  const failedChecks = Object.entries(checks).filter(([, passed]) => !passed).map(([name]) => name);
  const verdict: "pass" | "fail" = failedChecks.length === 0 ? "pass" : "fail";
  const reject_reason = failedChecks.length > 0
    ? `Failed: ${failedChecks.join(", ")}`
    : null;

  await supabase.from("reflexion_quality_log").insert({
    user_id:        params.userId,
    project_id:     params.projectId ?? null,
    context:        params.context,
    verdict,
    reject_reason,
    original_output: params.originalOutput ?? null,
    final_output:   params.finalOutput,
    stage:          params.stage ?? null,
    momentum_score: params.momentumScore ?? null,
  });
}
