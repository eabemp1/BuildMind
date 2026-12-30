import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { normalizePlan, type Plan } from "@/lib/plan";
import { getClientIp, rateLimitAsync } from "@/lib/server/rateLimit";
import { usdToPesewas } from "@/lib/fx";
import { paystackPaymentsPaused, PAYSTACK_CHECKOUT_PAUSED_MESSAGE } from "@/lib/billing/paystackPause";
import { effectiveTier, normalizeCountryCode, pickGhsPlanCode, tierPriceUsd } from "@/lib/billing/regionalPricing";

/**
 * Countries billed in GHS via the local Paystack plan.
 * International checkout is held while Polar billing is unqualified.
 */
const GHS_COUNTRIES = new Set(["GH", "GHANA"]);

/**
 * Paystack plan codes (GHS) live in lib/billing/regionalPricing.ts
 * (pickGhsPlanCode). Paystack bills subscriptions at the PLAN's amount, so
 * each price point (standard / founding / Africa / Africa founding) needs its
 * own plan on the Paystack dashboard. Missing codes fail safe to the standard
 * price — see regionalPricing.ts.
 */

const PURCHASABLE_PLANS: Plan[] = ["builder"];

function appUrl(req: Request): string {
  return (
    process.env.NEXT_PUBLIC_APP_URL ??
    process.env.APP_URL ??
    new URL(req.url).origin
  ).replace(/\/$/, "");
}

/**
 * Detect whether the request comes from a GHS-billed country.
 * Uses Vercel's geo header when available, falls back to the request body.
 */
function normalizeCountry(value: unknown): string {
  return String(value ?? "").trim().toUpperCase();
}

function resolveCountry(req: Request, body: Record<string, unknown>): string {
  // Vercel sets this header automatically in production
  const geoCountry = normalizeCountry(req.headers.get("x-vercel-ip-country"));
  if (geoCountry) return geoCountry;

  // Fallback: client can send { country: "GH" } in the request body
  return normalizeCountry(body?.country);
}

export async function POST(req: Request) {
  const ipLimit = await rateLimitAsync(`checkout:ip:${getClientIp(req)}`, 30, 15 * 60 * 1000, { failClosed: true });
  if (!ipLimit.ok) {
    return NextResponse.json({ error: "Too many checkout attempts. Try again shortly." }, { status: 429 });
  }

  const supabase = await createClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user?.email) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const userLimit = await rateLimitAsync(`checkout:user:${user.id}`, 10, 15 * 60 * 1000, { failClosed: true });
  if (!userLimit.ok) {
    return NextResponse.json({ error: "Too many checkout attempts. Try again shortly." }, { status: 429 });
  }

  const body = await req.json().catch(() => ({}));
  const requestedPlan = normalizePlan(body?.plan as string | undefined);
  const plan: Plan = PURCHASABLE_PLANS.includes(requestedPlan) ? requestedPlan : "builder";

  // Pause the Paystack path before price lookup, FX conversion or provider initialization.
  // Non-Paystack/Polar routing and its existing release hold are unchanged.
  const country = resolveCountry(req, body);
  const isGhs = GHS_COUNTRIES.has(country);
  if (isGhs && paystackPaymentsPaused()) {
    return NextResponse.json({ error: PAYSTACK_CHECKOUT_PAUSED_MESSAGE },
      { status: 503, headers: { "Cache-Control": "no-store" } });
  }

  // ── Founding-member discount ────────────────────────────────────────────
  // Look up whether this user was flagged eligible in app/auth/callback/route.ts
  // (via markFoundingEligible). This is a read of their OWN status only —
  // never trust a client-supplied "I'm a founding member" flag for pricing.
  const admin = createAdminClient();
  const { data: subRow } = await admin
    .from("subscriptions")
    .select("is_founding_member")
    .eq("user_id", user.id)
    .maybeSingle();
  const isFoundingMember = Boolean(subRow?.is_founding_member);

  // Price tier is decided from the CDN geo header ONLY — never from the body.
  const geoCountry = normalizeCountryCode(req.headers.get("x-vercel-ip-country"));
  const tier = effectiveTier(geoCountry);
  const usdPrice = tierPriceUsd(tier, isFoundingMember, plan);
  if (!usdPrice || usdPrice <= 0) {
    return NextResponse.json({ error: `Plan "${plan}" is not purchasable` }, { status: 400 });
  }

  // ── Currency routing ────────────────────────────────────────────────────────
  const baseUrl = appUrl(req);

  // Keep checkout and the webhook on the same hold; do not create a
  // payable session when Polar entitlement delivery is unavailable.
  if (!isGhs) {
    return NextResponse.json(
      { error: "International checkout is temporarily unavailable." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }

  // ── Ghana — unchanged, still Paystack ───────────────────────────────────
  const paystackSecretKey = process.env.PAYSTACK_SECRET_KEY ?? "";
  if (!paystackSecretKey) {
    return NextResponse.json(
      { error: "Paystack is not configured. Add PAYSTACK_SECRET_KEY." },
      { status: 503 },
    );
  }

  // Local (Ghana) — convert the tier price to pesewas at live BoG rate
  const { pesewas, rateUsed, source } = await usdToPesewas(usdPrice);
  const amount = pesewas;
  const currency = "GHS";
  const picked = pickGhsPlanCode(tier, isFoundingMember);
  if (picked.warning) console.warn(`[checkout] ${picked.warning}`);
  const paystackPlanCode = picked.planCode;
  const fxMeta = { fx_rate: rateUsed, fx_source: source };
  console.log(`[checkout] GHS path — $${usdPrice} → ${pesewas} pesewas (rate: ${rateUsed ?? "n/a"}, source: ${source})`);

  const paystackBody = {
    email: user.email,
    amount,
    currency,
    ...(paystackPlanCode ? { plan: paystackPlanCode } : {}),
    callback_url: `${baseUrl}/upgrade`,
    metadata: {
      user_id: user.id,
      plan,
      billing_interval: "monthly",
      billing_currency: currency,
      billing_country: country || "unknown",
      founding_member: isFoundingMember,
      price_tier: tier,
      ...fxMeta,
    },
  };

  const res = await fetch("https://api.paystack.co/transaction/initialize", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${paystackSecretKey}`,
    },
    body: JSON.stringify(paystackBody),
  });

  const payload = (await res.json().catch(() => ({}))) as {
    status?: boolean;
    message?: string;
    data?: { authorization_url?: string };
  };

  if (!res.ok || !payload.status || !payload.data?.authorization_url) {
    return NextResponse.json(
      { error: payload.message ?? "Could not create checkout session" },
      { status: 502 },
    );
  }

  return NextResponse.json({ url: payload.data.authorization_url, plan, recurring: true, currency, tier });
}
