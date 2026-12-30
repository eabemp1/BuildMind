/** Server-side entitlements use protected database records, never user_metadata. */

import { type Plan } from "@/lib/plan";
import { createAdminClient } from "@/lib/supabase/admin";
import { subscriptionAllowsBuilder,hasActiveFounderTrial } from "@/lib/server/subscriptionAccess";

type UserLike = {
  id?: string;
  email?: string | null;
  user_metadata?: Record<string, unknown> | null;
} | null | undefined;

export function hasAdminPlanLookupEnv(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
}

export async function getFreshAuthUser<T extends UserLike>(user: T): Promise<T> {
  if (!user?.id || !hasAdminPlanLookupEnv()) return user;

  try {
    const admin = createAdminClient();
    const { data } = await admin.auth.admin.getUserById(user.id);
    return (data.user as T) ?? user;
  } catch {
    return user;
  }
}

export async function getFreshPlanForUser(user: UserLike): Promise<Plan> {
  return user?.id ? getEffectivePlan(user.id) : "free";
}

/**
 * getEffectivePlan — trial-aware plan resolution.
 *
 * A2 FIX: subscriptions table is now the canonical source of truth.
 * Read order:
 *   1. founder_context.trial_ends_at  — active trial → "builder" immediately
 *   2. subscriptions.plan + status    — paid subscription canonical record
 *   3. No canonical subscription/trial — free; metadata cannot grant access
 *
 * This eliminates the desync window where a webhook failure left
 * user_metadata on "free" while subscriptions had "builder".
 */
export async function getPlanContext(userId: string): Promise<{ plan: Plan; trial: boolean }> {
  if (!hasAdminPlanLookupEnv()) return { plan: "free", trial: false };

  try {
    const admin = createAdminClient();
    const now = new Date();

    const { data:ctx,error:ctxError }=await admin.from("founder_context")
      .select("trial_ends_at, trial_expired").eq("user_id",userId).maybeSingle();
    const { data:sub,error:subError }=await admin.from("subscriptions")
      .select("plan, status, current_period_end, grace_period_ends_at").eq("user_id",userId).maybeSingle();
    // Existing legacy active/null-end access is preserved, not payment proof.
    if(!subError&&subscriptionAllowsBuilder(sub,now)) return {plan:"builder",trial:false};
    // A trialing subscription row alone is not an active founder trial and
    // never unlocks paid AI limits. A real protected trial remains available.
    if(!ctxError&&hasActiveFounderTrial(ctx,now)) return {plan:"builder",trial:true};
    return {plan:"free",trial:false};
  } catch {
    return { plan: "free", trial: false }; // fail closed
  }
}

export async function getEffectivePlan(userId: string): Promise<Plan> {
  return (await getPlanContext(userId)).plan;
}
