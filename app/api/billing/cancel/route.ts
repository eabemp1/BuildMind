import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  clearScheduledCancellation,
  getSubscriptionSnapshot,
  persistUserPlan,
  scheduleCancellation,
} from "@/lib/billing/server";
import { formatAccessDate } from "@/lib/billing/cancellation";
import { getPolarClient } from "@/lib/billing/polar";
import { sendEmail } from "@/lib/email";
import { paystackPaymentsPaused } from "@/lib/billing/paystackPause";
import { cancelPaystackAccount } from "@/lib/billing/paystackReceipts";

/**
 * app/api/billing/cancel/route.ts — v3 (fair cancellation)
 *
 * Principles:
 *  1. Cancelling stops the NEXT charge. It never takes away time already paid
 *     for: Builder stays until the current period ends.
 *  2. Billing is stopped at the provider first. If that call fails we change
 *     nothing and say so, so nobody believes they're cancelled while still
 *     being charged.
 *  3. A cancellation can be undone ("resume") until the period ends.
 */

type CancelBody = {
  mode?: "cancel" | "pause" | "resume";
  reason?: string;
};

async function polarCancelAtPeriodEnd(subscriptionId: string, cancel: boolean): Promise<string | null> {
  try {
    const polar = getPolarClient();
    await polar.subscriptions.update({
      id: subscriptionId,
      subscriptionUpdate: { cancelAtPeriodEnd: cancel },
    });
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : "Polar update failed";
  }
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError) return NextResponse.json({ ok: false, error: userError.message }, { status: 500 });
  if (!user) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

  const body = (await request.json().catch(() => ({}))) as CancelBody;
  const mode = body.mode === "pause" ? "pause" : body.mode === "resume" ? "resume" : "cancel";
  const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 240) : "";

  const admin = createAdminClient();
  const { data: freshUser } = await admin.auth.admin.getUserById(user.id);
  const metadata = (freshUser.user?.user_metadata ?? {}) as Record<string, unknown>;
  const snap = await getSubscriptionSnapshot(user.id);
  const provider = snap?.provider ?? (typeof metadata.billing_provider === "string" ? metadata.billing_provider : null);
  const subscriptionCode = snap?.providerSubscriptionId ?? metadata.billing_subscription_id;

  // A Paystack cancellation is account-specific and provider-confirmed, even
  // during the emergency checkout pause. Never use editable auth metadata as
  // proof of the account or a cancellation token.
  if (provider === "paystack") {
    if (mode === "resume") {
      return NextResponse.json({ ok: false, error: paystackPaymentsPaused()
        ? "Paystack subscription renewal is temporarily paused."
        : "Paystack renewal reactivation requires verified payment reconciliation. Contact support." },
        { status: paystackPaymentsPaused() ? 503 : 409, headers: { "Cache-Control": "no-store" } });
    }
    if (mode !== "cancel" || snap?.provider !== "paystack" || !snap.providerSubscriptionId || !user.email) {
      return NextResponse.json({ ok: false, error: "No verified Paystack cancellation record. Contact support; recurring charges have not been confirmed stopped." }, { status: 409 });
    }
    try {
      const result = await cancelPaystackAccount({ userId:user.id,email:user.email.trim().toLowerCase(),
        subscriptionCode:snap.providerSubscriptionId,customerCode:snap.providerCustomerId,periodEnd:snap.periodEnd,existingCanceledAt:snap.canceledAt });
      return NextResponse.json({ ok:true,mode:"cancel",accessUntil:result.accessUntil,
        message:result.periodKnown
          ? "Paystack confirmed renewal stopped. Your existing recorded paid period is unchanged."
          : "Paystack confirmed renewal stopped. Contact support to verify your remaining paid period." });
    } catch {
      return NextResponse.json({ ok:false,error:"Paystack cancellation could not be confirmed in BuildMind. Do not retry or assume renewal stopped; contact support." },{status:503});
    }
  }

  if (mode === "pause") {
    const pauseUntil = new Date(Date.now() + 30 * 86400000).toISOString();
    await persistUserPlan(user.id, "builder", {
      status: "processing",
      reference: null,
      transactionId: null,
      subscriptionId: null,
      customerEmail: user.email?.toLowerCase() ?? null,
      meta: { billing_pause_until: pauseUntil, billing_pause_reason: reason || null },
    });
    return NextResponse.json({ ok: true, mode, pauseUntil });
  }

  if (mode === "resume") {
    if (provider === "polar" && typeof subscriptionCode === "string" && subscriptionCode) {
      const err = await polarCancelAtPeriodEnd(subscriptionCode, false);
      if (err) {
        return NextResponse.json(
          { ok: false, error: "We couldn't restart your subscription with the payment provider. Nothing was changed. Please try again." },
          { status: 502 },
        );
      }
    } else {
      return NextResponse.json({ ok:false,error:"No verified recurring provider to restart. Contact support." },{status:409});
    }
    const resumed = await clearScheduledCancellation(user.id);
    if (!resumed) {
      return NextResponse.json(
        { ok: false, error: "Your paid period has already ended. Choose Builder again to restart." },
        { status: 409 },
      );
    }
    return NextResponse.json({ ok: true, mode, message: "Welcome back. Your subscription will renew as normal." });
  }

  // ── Cancel ────────────────────────────────────────────────────────────────
  // Stop billing at the provider first; if that fails, change nothing.
  const providerNote: string | null = null;
  if (provider === "polar" && typeof subscriptionCode === "string" && subscriptionCode) {
    const err = await polarCancelAtPeriodEnd(subscriptionCode, true);
    if (err) {
      return NextResponse.json(
        { ok: false, error: "We couldn't stop your billing with the payment provider, so nothing was cancelled and you won't lose access. Please try again in a moment." },
        { status: 502 },
      );
    }
  } else {
    return NextResponse.json({ ok:false,error:"No verified recurring provider to cancel. Contact support; renewal has not been confirmed stopped." },{status:409});
  }

  const { decision } = await scheduleCancellation(user.id, {
    reason: reason || null,
    email: user.email?.toLowerCase() ?? null,
  });

  try {
    await admin.from("founder_context").upsert(
      {
        user_id: user.id,
        subscription_cancelled_at: new Date().toISOString(),
        subscription_cancel_reason: reason || null,
      },
      { onConflict: "user_id" },
    );
  } catch {
    // Non-fatal — columns may not exist yet
  }

  const accessUntil = decision.mode === "until_period_end" ? decision.accessUntil : null;

  if (user.email) {
    sendEmail({
      to: user.email,
      template: "subscription_cancelled",
      data: {
        reason: reason || undefined,
        cancelDate: formatAccessDate(new Date().toISOString()),
        accessUntil: accessUntil ? formatAccessDate(accessUntil) : undefined,
      },
    }).catch(err => console.error("[billing/cancel] email error:", err));
  }

  const message = accessUntil
    ? `Cancelled. You won't be charged again, and Builder stays active until ${formatAccessDate(accessUntil)}.`
    : "Cancelled. You won't be charged again.";

  return NextResponse.json({
    ok: true,
    mode,
    message,
    accessUntil,
    providerNote,
    emailSent: !!user.email,
  });
}
