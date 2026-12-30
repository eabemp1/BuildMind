import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { persistUserPlan } from "@/lib/billing/server";
import { paystackPaymentsPaused, PAYSTACK_VERIFICATION_PAUSED_MESSAGE } from "@/lib/billing/paystackPause";
import { getClientIp, rateLimitAsync } from "@/lib/server/rateLimit";
import { TIER_PRICE_USD, lowestTierCents } from "@/lib/billing/regionalPricing";
import { usdToPesewas } from "@/lib/fx";

/**
 * Amount tolerance: allow ±5% of expected to account for minor rate drift
 * between when the checkout was initialized and when verify runs.
 */
const AMOUNT_TOLERANCE = 0.05;

type PaystackVerifyResponse = {
  status: boolean;
  message?: string;
  data?: {
    status?: string;
    reference?: string;
    amount?: number;
    currency?: string;
    customer?: { email?: string | null } | null;
    metadata?: Record<string, unknown> | null;
    subscription_code?: string | null;
    subscription?: {
      plan?: { plan_code?: string | null } | null;
      subscription_code?: string | null;
      email_token?: string | null;
    } | null;
  } | null;
};

export async function POST(req: NextRequest) {
  if (paystackPaymentsPaused()) {
    return NextResponse.json({ ok: false, error: PAYSTACK_VERIFICATION_PAUSED_MESSAGE },
      { status: 503, headers: { "Cache-Control": "no-store" } });
  }
  try {
    // F2 FIX: For authenticated routes, use user ID as the rate-limit key,
    // not IP. IP can be trivially spoofed via X-Forwarded-For. We also keep
    // a secondary IP bucket (failClosed: false — fail-open for availability)
    // to catch pre-auth abuse. The userId bucket is set after auth below.
    const ipLimit = await rateLimitAsync(`paystack-verify:ip:${getClientIp(req)}`, 30, 15 * 60 * 1000, { failClosed: true });
    if (!ipLimit.ok) {
      return NextResponse.json(
        { ok: false, error: "Too many verification attempts. Try again shortly." },
        { status: 429 },
      );
    }

    const body = await req.json().catch(() => ({})) as Record<string, unknown>;
    const reference = String(body?.reference ?? "").trim();
    if (!reference) {
      return NextResponse.json({ ok: false, error: "reference is required" }, { status: 400 });
    }

    const paystackSecretKey = process.env.PAYSTACK_SECRET_KEY ?? "";
    if (!paystackSecretKey) {
      return NextResponse.json({ ok: false, error: "Paystack not configured on server" }, { status: 503 });
    }

    const res = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
      headers: { Authorization: `Bearer ${paystackSecretKey}` },
    });

    const data = await res.json() as PaystackVerifyResponse;

    if (!res.ok || !data.status || data.data?.status !== "success") {
      return NextResponse.json({ ok: false, error: "Payment not successful", details: data.message }, { status: 400 });
    }

    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user?.id || !user.email) {
      return NextResponse.json({ ok: false, error: "Not authenticated" }, { status: 401 });
    }
    // F2 FIX: Now that we have the userId, enforce per-user rate limit
    const userLimit = await rateLimitAsync(`paystack-verify:user:${user.id}`, 10, 15 * 60 * 1000, { failClosed: true });
    if (!userLimit.ok) {
      return NextResponse.json({ ok: false, error: "Too many verification attempts. Try again shortly." }, { status: 429 });
    }

    const paidAmount = data.data?.amount ?? 0;
    const paidCurrency = data.data?.currency ?? "";
    const configuredGhsPlan = process.env.PAYSTACK_BUILDER_PLAN_CODE?.trim();
    const configuredUsdPlan = process.env.PAYSTACK_BUILDER_PLAN_CODE_USD?.trim();

    if (paidCurrency === "USD" && configuredGhsPlan && !configuredUsdPlan) {
      return NextResponse.json({ ok: false, error: "Currency mismatch: expected GHS, got USD" }, { status: 400 });
    }

    // Verify amount based on currency
    if (paidCurrency === "USD") {
      // USD: Paystack sends cents; floor is the lowest regional tier
      const expectedCents = lowestTierCents();
      const lower = Math.floor(expectedCents * (1 - AMOUNT_TOLERANCE));
      if (paidAmount < lower) {
        return NextResponse.json(
          { ok: false, error: `Amount mismatch: got ${paidAmount} cents, expected ~${expectedCents}` },
          { status: 400 },
        );
      }
    } else if (paidCurrency === "GHS") {
      // GHS: get live expected pesewas (same conversion used at checkout)
      const { pesewas: expectedPesewas } = await usdToPesewas(Math.min(...Object.values(TIER_PRICE_USD)));
      const lower = Math.floor(expectedPesewas * (1 - AMOUNT_TOLERANCE));
      if (paidAmount < lower) {
        return NextResponse.json(
          { ok: false, error: `Amount mismatch: got ${paidAmount} pesewas, expected ~${expectedPesewas}` },
          { status: 400 },
        );
      }
    } else {
      return NextResponse.json({ ok: false, error: `Unexpected currency: ${paidCurrency}` }, { status: 400 });
    }

    const metaUserId = typeof data.data?.metadata?.user_id === "string"
      ? data.data.metadata.user_id.trim()
      : "";
    if (metaUserId && metaUserId !== user.id) {
      return NextResponse.json({ ok: false, error: "Payment user mismatch" }, { status: 403 });
    }

    const customerEmail = data.data?.customer?.email?.trim().toLowerCase() ?? "";
    if (customerEmail && customerEmail !== user.email.toLowerCase()) {
      return NextResponse.json({ ok: false, error: "Payment email mismatch" }, { status: 403 });
    }

    const expectedPlanCode = paidCurrency === "USD"
      ? configuredUsdPlan
      : configuredGhsPlan;

    const actualPlanCode = data.data?.subscription?.plan?.plan_code?.trim();
    if (expectedPlanCode && actualPlanCode && actualPlanCode !== expectedPlanCode) {
      return NextResponse.json({ ok: false, error: "Plan code mismatch" }, { status: 400 });
    }

    await persistUserPlan(user.id, "builder", {
      provider: "paystack",
      reference,
      status: "active",
      subscriptionId: data.data?.subscription_code ?? data.data?.subscription?.subscription_code ?? null,
      customerEmail: customerEmail || user.email,
      meta: {
        billing_interval: "monthly",
        billing_currency: paidCurrency,
        billing_subscription_token: data.data?.subscription?.email_token ?? null,
      },
    });

    return NextResponse.json({ ok: true, plan: "builder", reference });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Verification failed";
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
