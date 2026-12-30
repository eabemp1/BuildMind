import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { persistUserPlan, resolveUserIdByEmail, scheduleCancellation, startPaymentGrace } from "@/lib/billing/server";
import { formatAccessDate } from "@/lib/billing/cancellation";
import { sendEmail } from "@/lib/email";
import { logError } from "@/lib/server/logger";
import { recordOwnerEvent, maskEmail } from "@/lib/ownerNotify";
import { createAdminClient } from "@/lib/supabase/admin";
import { FOUNDING_DISCOUNT_MULTIPLIER } from "@/lib/billing/pricing";
import { lowestTierCents, lowestTierRatio } from "@/lib/billing/regionalPricing";
import { paystackPaymentsPaused, holdPaystackEvent } from "@/lib/billing/paystackPause";

type PaystackEvent = {
  event?: string;
  data?: {
    id?: number | string;
    reference?: string;
    status?: string;
    amount?: number;
    currency?: string;
    customer?: { email?: string | null } | null;
    metadata?: Record<string, unknown> | null;
    subscription_code?: string | null;
    subscription?: {
      subscription_code?: string | null;
      status?: string | null;
      email_token?: string | null;
      customer?: { email?: string | null } | null;
    } | null;
  } | null;
};

function validateSignature(rawBody: string, signature: string | null, secret: string) {
  if (!signature) return false;
  const hash = crypto.createHmac("sha512", secret).update(rawBody).digest("hex");
  return hash === signature;
}

function pickEmail(event: PaystackEvent) {
  return (
    event.data?.customer?.email?.trim().toLowerCase() ??
    event.data?.subscription?.customer?.email?.trim().toLowerCase() ??
    null
  );
}

function pickUserIdFromMetadata(event: PaystackEvent) {
  const meta = event.data?.metadata ?? {};
  const userId = typeof meta.user_id === "string" ? meta.user_id.trim() : "";
  return userId || null;
}

function expectedAmountPesewas(): number {
  return parseInt(
    process.env.PAYSTACK_AMOUNT_BUILDER ??
    process.env.PAYSTACK_AMOUNT_PESEWAS ??
    "44500",
    10,
  );
}

/**
 * isFoundingCharge — determines founding-member status for THIS charge.
 * Checks metadata first (set at checkout — see app/api/billing/checkout/route.ts),
 * then falls back to the user's existing subscriptions row. The fallback matters
 * for renewal charges, where Paystack may not echo back the original
 * transaction's metadata on subsequent auto-billed invoices.
 */
async function isFoundingCharge(event: PaystackEvent, userId: string | null): Promise<boolean> {
  const metaFlag = event.data?.metadata?.founding_member;
  if (metaFlag === true || metaFlag === "true") return true;
  if (!userId) return false;
  try {
    const admin = createAdminClient();
    const { data } = await admin
      .from("subscriptions")
      .select("is_founding_member")
      .eq("user_id", userId)
      .maybeSingle();
    return Boolean(data?.is_founding_member);
  } catch {
    return false;
  }
}

/**
 * FIX: the previous version of this function returned false for ANY
 * non-GHS currency (`!== "GHS"` short-circuit), which meant every USD
 * charge — the entire non-Ghana market — was silently rejected here and
 * never granted access. Fixed while adding founding-member amount
 * validation below, since both currencies needed a discount-aware floor.
 */
async function isValidSuccessfulCharge(event: PaystackEvent, userId: string | null): Promise<boolean> {
  if ((event.data?.status ?? "").toLowerCase() !== "success") return false;

  const currency = (event.data?.currency ?? "").toUpperCase();
  const amount = event.data?.amount ?? 0;
  const founding = await isFoundingCharge(event, userId);

  if (currency === "GHS") {
    // Floor = lowest regional tier (scaled from the standard-price env amount).
    const base = Math.floor(expectedAmountPesewas() * lowestTierRatio());
    // 20% buffer below the exact discount to tolerate live FX drift between
    // checkout-time conversion and webhook receipt — still rejects a
    // trivially-underpaid or forged charge.
    const floor = founding ? Math.floor(base * FOUNDING_DISCOUNT_MULTIPLIER * 0.8) : Math.floor(base * 0.8);
    return amount >= floor;
  }
  if (currency === "USD") {
    const base = lowestTierCents();
    const floor = founding ? Math.floor(base * FOUNDING_DISCOUNT_MULTIPLIER * 0.95) : base;
    return amount >= floor;
  }
  return false;
}

export async function POST(request: Request) {
  const secret = process.env.PAYSTACK_WEBHOOK_SECRET ?? process.env.PAYSTACK_SECRET_KEY;
  if (!secret) {
    return NextResponse.json({ ok: false, error: "PAYSTACK_WEBHOOK_SECRET (or PAYSTACK_SECRET_KEY fallback) is missing." }, { status: 500 });
  }

  const signature = request.headers.get("x-paystack-signature");
  const rawBody = await request.text();
  if (!validateSignature(rawBody, signature, secret)) {
    return NextResponse.json({ ok: false, error: "Invalid webhook signature." }, { status: 401 });
  }

  let event: PaystackEvent;
  try {
    event = JSON.parse(rawBody) as PaystackEvent;
  } catch {
    // Malformed body — Paystack will retry; return 400 so it doesn't retry forever.
    console.error("[paystack-webhook] Failed to parse body as JSON");
    return NextResponse.json({ ok: false, error: "Invalid JSON body" }, { status: 400 });
  }
  const eventName = typeof event?.event === "string" ? event.event.toLowerCase() : "";

  // Verify the provider signature before the hold; never claim an event or
  // acknowledge payment processing for an unsafe/unqualified lifecycle update.
  // Provider retries are finite, so delivery recovery/replay is an explicit release gate.
  if (paystackPaymentsPaused()) {
    if (holdPaystackEvent(eventName)) {
      return NextResponse.json({ ok: false, error: "Paystack payment processing temporarily paused; retry later." },
        { status: 503, headers: { "Cache-Control": "no-store" } });
    }
    // Ping and unrelated signed events have no entitlement effect and need no DB claim.
    return NextResponse.json({ ok: true, ignored: eventName || "unknown_event" });
  }

  // Idempotency guard. The key is CLAIMED before processing (so two concurrent
  // deliveries cannot both upgrade) and RELEASED if processing fails.
  // Previously the key stayed claimed after a failure, so when Paystack
  // retried the webhook it was acknowledged as a "duplicate" and a paying
  // customer was never upgraded (or a cancellation was never applied).
  // The event name is part of the key because several events share a reference.
  const rawKey = event.data?.reference ?? (event.data?.id != null ? String(event.data.id) : null);
  const idempotencyKey = rawKey ? `${eventName}:${rawKey}` : null;
  const canTrack = Boolean(idempotencyKey && process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
  let claimed = false;
  if (canTrack && idempotencyKey) {
    const adminSupa = createAdminClient();
    const { error: dupeError } = await adminSupa
      .from("processed_webhooks")
      .insert({ provider: "paystack", event_key: idempotencyKey, event_name: eventName });
    if (dupeError && dupeError.code === "23505") {
      // unique_violation: this exact event was already handled successfully
      return NextResponse.json({ ok: true, ignored: "duplicate_webhook" });
    }
    if (!dupeError) claimed = true;
    // Other errors (e.g. table missing) must not block processing
    else if (dupeError.code !== "42P01") {
      console.warn("[paystack-webhook] idempotency insert failed (non-fatal):", dupeError.message);
    }
  }

  try {
    return await processEvent(event, eventName);
  } catch (err) {
    if (claimed && idempotencyKey) {
      try {
        await createAdminClient()
          .from("processed_webhooks")
          .delete()
          .eq("provider", "paystack")
          .eq("event_key", idempotencyKey);
      } catch (releaseErr) {
        logError("billing/webhook/release-key", releaseErr, { route: "/api/billing/paystack/webhook" });
      }
    }
    logError("billing/webhook/process", err, { route: "/api/billing/paystack/webhook", eventName });
    // 500 makes Paystack retry, and the released key lets the retry run.
    return NextResponse.json({ ok: false, error: "Processing failed; will retry." }, { status: 500 });
  }
}

async function processEvent(event: PaystackEvent, eventName: string): Promise<NextResponse> {
  const email = pickEmail(event);
  const userIdFromMetadata = pickUserIdFromMetadata(event);
  const userId = userIdFromMetadata ?? (await resolveUserIdByEmail(email));

  if (!userId) {
    return NextResponse.json({ ok: true, ignored: "No matching user." });
  }

  const reference = event.data?.reference ?? null;
  const transactionId = event.data?.id != null ? String(event.data.id) : null;
  const subscriptionId =
    event.data?.subscription_code ??
    event.data?.subscription?.subscription_code ??
    null;
  const subscriptionToken = event.data?.subscription?.email_token ?? null;

  if (eventName === "charge.success" && !(await isValidSuccessfulCharge(event, userId))) {
    return NextResponse.json({ ok: true, ignored: "invalid_charge_payload" });
  }

  if (eventName === "charge.success" || eventName === "subscription.create") {
    const founding = await isFoundingCharge(event, userId);
    await persistUserPlan(userId, "builder", {
      provider: "paystack",
      status: "active",
      reference,
      transactionId,
      subscriptionId,
      customerEmail: email,
      isFoundingMember: founding,
      meta: {
        billing_interval: subscriptionId ? "monthly" : "unknown",
        billing_subscription_token: subscriptionToken,
      },
    });

    // Owner alert: every paid upgrade is worth an instant ping (best-effort, never throws).
    await recordOwnerEvent(
      "upgrade",
      { email, reference, founding },
      { title: "New Builder upgrade", body: `${maskEmail(email)}${founding ? " (founding)" : ""}`, priority: "high", url: "https://buildmind.live/admin#revenue" },
      userId ?? undefined,
    );

    // Send subscription confirmation email (best-effort — never blocks the webhook response)
    if (email) {
      const amountRaw = event.data?.amount ?? 0;
      const currency  = (event.data?.currency ?? "GHS").toUpperCase();
      const amount    = `${currency} ${(amountRaw / 100).toFixed(2)}/month`;
      const date      = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
      sendEmail({
        to: email,
        template: "subscription_confirmed",
        data: {
          plan: "Builder",
          amount,
          reference: reference ?? transactionId ?? "—",
          date,
        },
      }).catch(err => logError("billing/webhook/email", err, { route: "/api/billing/paystack/webhook" }));
    }

    return NextResponse.json({ ok: true });
  }

  if (eventName === "invoice.payment_failed") {
    // A failed renewal gets a short grace window, not an instant downgrade.
    const graceEnds = await startPaymentGrace(userId, { email, reason: eventName });
    if (email) {
      sendEmail({
        to: email,
        template: "subscription_cancelled",
        data: {
          cancelDate: formatAccessDate(new Date().toISOString()),
          accessUntil: formatAccessDate(graceEnds),
          reason: "Your renewal payment didn't go through. Update your payment method before this date to keep Builder.",
        },
      }).catch(err => logError("billing/webhook/email", err, { route: "/api/billing/paystack/webhook" }));
    }
    return NextResponse.json({ ok: true, grace: true });
  }

  if (eventName === "subscription.disable" || eventName === "subscription.not_renew") {
    // Billing has stopped. The customer keeps what they already paid for
    // until the period ends. Paystack sends both events for one cancellation,
    // so only email the first time.
    const { decision, alreadyScheduled } = await scheduleCancellation(userId, {
      email,
      reason: eventName,
    });
    if (email && !alreadyScheduled) {
      sendEmail({
        to: email,
        template: "subscription_cancelled",
        data: {
          cancelDate: formatAccessDate(new Date().toISOString()),
          accessUntil: decision.mode === "until_period_end" ? formatAccessDate(decision.accessUntil) : undefined,
        },
      }).catch(err => logError("billing/webhook/email", err, { route: "/api/billing/paystack/webhook" }));
    }
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ ok: true, ignored: eventName || "unknown_event" });
}
