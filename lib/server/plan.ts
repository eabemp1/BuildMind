/** Server-side entitlements use protected database records, never user_metadata. */

import { type Plan } from "@/lib/plan";
import { createAdminClient } from "@/lib/supabase/admin";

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

    // 1. Active trial check — single indexed lookup, fast path
    const { data: ctx } = await admin
      .from("founder_context")
      .select("trial_ends_at")
      .eq("user_id", userId)
      .maybeSingle();

    if (ctx?.trial_ends_at && new Date(ctx.trial_ends_at) > now) {
      // Trial access is Builder-level for features, but a trialist who has
      // actually paid is a paying customer and must not get trial AI limits.
      const { data: paid, error: paymentLookupError } = await admin
        .from("subscriptions")
        .select("plan, status, current_period_end, grace_period_ends_at")
        .eq("user_id", userId)
        .maybeSingle();
      // Match billing/status: a stale provider status is not proof of a current paid period.
      // Preserve legacy active rows without a period end as before. A missing or
      // expired grace end does not qualify. The existing trial remains available.
      const paidStatus = String(paid?.status ?? "").toLowerCase();
      const paidPeriodValid = !paid?.current_period_end || new Date(paid.current_period_end) > now;
      const paidGraceValid = Boolean(paid?.grace_period_ends_at && new Date(paid.grace_period_ends_at) > now);
      const isPaying = !paymentLookupError && paid?.plan === "builder" && (
        (paidStatus === "active" && paidPeriodValid) || (paidStatus === "grace" && paidGraceValid)
      );
      return { plan: "builder", trial: !isPaying };
    }

    // 2. Canonical plan from subscriptions table (A2 fix — primary source)
    const { data: sub } = await admin
      .from("subscriptions")
      .select("plan, status, current_period_end, grace_period_ends_at")
      .eq("user_id", userId)
      .maybeSingle();

    if (sub?.plan) {
      if (sub.plan !== "builder") return { plan: "free", trial: false };

      const status = String(sub.status ?? "").toLowerCase();
      const currentPeriodEnd = typeof sub.current_period_end === "string"
        ? new Date(sub.current_period_end)
        : null;
      const gracePeriodEnd = typeof sub.grace_period_ends_at === "string"
        ? new Date(sub.grace_period_ends_at)
        : null;

      if (status === "grace") {
        return gracePeriodEnd && gracePeriodEnd > now ? { plan: "builder", trial: false } : { plan: "free", trial: false };
      }

      if (!["active", "trialing"].includes(status)) {
        return { plan: "free", trial: false };
      }

      // New Builder writes are monthly and date-based. Legacy rows without a
      // period end remain active until the next webhook/reconcile refresh writes
      // one, avoiding accidental lockouts during rollout.
      if (currentPeriodEnd && currentPeriodEnd <= now) {
        return { plan: "free", trial: false };
      }

      return { plan: "builder", trial: false };
    }

    // user_metadata is user-editable, including when freshly fetched by admin.
    // Backfill legitimate legacy subscriptions from verified payment records.
    return { plan: "free", trial: false };
  } catch {
    return { plan: "free", trial: false }; // fail closed
  }
}

export async function getEffectivePlan(userId: string): Promise<Plan> {
  return (await getPlanContext(userId)).plan;
}
