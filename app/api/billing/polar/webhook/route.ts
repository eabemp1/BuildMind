import type { NextRequest } from "next/server";
import { Webhook } from "standardwebhooks";
import { WebhookOrderPaidPayload$inboundSchema } from "@polar-sh/sdk/models/components/webhookorderpaidpayload";
import { WebhookSubscriptionCanceledPayload$inboundSchema } from "@polar-sh/sdk/models/components/webhooksubscriptioncanceledpayload";
import { WebhookSubscriptionUncanceledPayload$inboundSchema } from "@polar-sh/sdk/models/components/webhooksubscriptionuncanceledpayload";
import { WebhookSubscriptionRevokedPayload$inboundSchema } from "@polar-sh/sdk/models/components/webhooksubscriptionrevokedpayload";
import { Webhooks } from "@polar-sh/nextjs";
import { persistUserPlan, resolveUserIdByEmail, scheduleCancellation, clearScheduledCancellation } from "@/lib/billing/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { hasPolarSandboxPreview } from "@/lib/billing/polarPreview";
import { logError } from "@/lib/server/logger";

/**
 * app/api/billing/polar/webhook/route.ts
 *
 * Handles Polar events for international (non-Ghana) checkout — the
 * counterpart to app/api/billing/paystack/webhook/route.ts. Both funnel
 * into the SAME persistUserPlan(), so downstream code (plan gates, the
 * founding-member badge, AI usage quotas) doesn't need to know which
 * processor a given user paid through.
 *
 * @polar-sh/nextjs's Webhooks() adapter verifies the signature for us
 * (using POLAR_WEBHOOK_SECRET) — no manual HMAC code needed, unlike the
 * Paystack webhook which verifies by hand.
 */

function resolveUserId(payload: {
  data: { metadata?: Record<string, unknown> | null; customer?: { externalId?: string | null; email?: string | null } | null };
}): { userId: string | null; email: string | null } {
  const metaUserId = payload.data.metadata?.user_id;
  const userId =
    (typeof metaUserId === "string" && metaUserId.trim()) ||
    payload.data.customer?.externalId ||
    null;
  const email = payload.data.customer?.email?.trim().toLowerCase() ?? null;
  return { userId, email };
}

async function isFoundingCharge(
  metadata: Record<string, unknown> | null | undefined,
  userId: string | null,
): Promise<boolean> {
  const metaFlag = metadata?.founding_member;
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

async function grantAccess(payload: {
  data: {
    id?: string;
    amount?: number | null;
    currency?: string | null;
    metadata?: Record<string, unknown> | null;
    customer?: { externalId?: string | null; email?: string | null } | null;
    subscriptionId?: string | null;
    subscription?: {
      id: string;
      currentPeriodStart: Date;
      currentPeriodEnd: Date;
    } | null;
  };
}) {
  const { userId: metaUserId, email } = resolveUserId(payload);
  let userId = metaUserId;

  // Fallback: resolve by email if metadata/externalId didn't carry a user_id
  // (shouldn't normally happen — we always pass externalCustomerId + metadata
  // at checkout — but mirrors the Paystack webhook's defensive fallback).
  if (!userId && email) {
    userId = await resolveUserIdByEmail(email);
  }

  if (!userId) {
    logError("polar-webhook/grantAccess", new Error("Could not resolve user_id for Polar event"), {
      polarObjectId: payload.data.id,
      email,
    });
    return;
  }

  const founding = await isFoundingCharge(payload.data.metadata, userId);
  const subscription = payload.data.subscription;
  const start = subscription?.currentPeriodStart;
  const end = subscription?.currentPeriodEnd;
  const providerPeriod = subscription && subscription.id === payload.data.subscriptionId &&
    start instanceof Date && end instanceof Date &&
    Number.isFinite(start.getTime()) && Number.isFinite(end.getTime()) && end > start
      ? { periodStart: start.toISOString(), periodEnd: end.toISOString() }
      : {};

  await persistUserPlan(userId, "builder", {
    provider: "polar",
    status: "active",
    reference: payload.data.id ?? null,
    subscriptionId: payload.data.subscriptionId ?? null,
    ...providerPeriod,
    customerEmail: email,
    amountMinor: payload.data.amount ?? null,
    currency: (payload.data.currency ?? "USD").toUpperCase(),
    isFoundingMember: founding,
    meta: { billing_interval: "monthly", source: "polar" },
  });
}

const preview = process.env.VERCEL_ENV === "preview";
const productionSecret = process.env.POLAR_WEBHOOK_SECRET;
const sandboxSecret = process.env.POLAR_SANDBOX_WEBHOOK_SECRET?.trim();
const webhookSecret = preview
  ? (hasPolarSandboxPreview() && sandboxSecret !== productionSecret?.trim() ? sandboxSecret : undefined)
  : productionSecret;

// A Preview must never accept a signature using the live signing key.
const eventHandlers = {

  // Fires once a checkout's order is actually paid — the reliable signal
  // for "grant access now," same role as Paystack's charge.success.
  onOrderPaid: async (payload: Parameters<typeof grantAccess>[0]) => {
    try {
      await grantAccess(payload);
    } catch (err) {
      logError("polar-webhook/onOrderPaid", err);
      // Rethrow so the webhook returns 500 and Polar retries. Swallowing it
      // here meant a transient DB error left a paying customer on Free.
      throw err;
    }
  },

  // A subscription can be created before payment. Only paid orders grant access.

  // Customer cancelled: billing stops, access continues to period end.
  onSubscriptionCanceled: async (payload: Parameters<typeof resolveUserId>[0]) => {
    try {
      const { userId: metaUserId, email } = resolveUserId(payload);
      const userId = metaUserId ?? (email ? await resolveUserIdByEmail(email) : null);
      if (!userId) return;
      await scheduleCancellation(userId, { email, reason: "polar_canceled" });
    } catch (err) {
      logError("polar-webhook/onSubscriptionCanceled", err);
      throw err;
    }
  },

  // Customer changed their mind before the period ended.
  onSubscriptionUncanceled: async (payload: Parameters<typeof resolveUserId>[0]) => {
    try {
      const { userId: metaUserId, email } = resolveUserId(payload);
      const userId = metaUserId ?? (email ? await resolveUserIdByEmail(email) : null);
      if (!userId) return;
      await clearScheduledCancellation(userId);
    } catch (err) {
      logError("polar-webhook/onSubscriptionUncanceled", err);
      throw err;
    }
  },

  // Subscription canceled/revoked — downgrade back to free. Does NOT touch
  // is_founding_member (that's a permanent discount-eligibility flag, not
  // tied to whether they currently have an active subscription).
  onSubscriptionRevoked: async (payload: Parameters<typeof resolveUserId>[0]) => {
    try {
      const { userId: metaUserId, email } = resolveUserId(payload);
      const userId = metaUserId ?? (email ? await resolveUserIdByEmail(email) : null);
      if (!userId) return;
      await persistUserPlan(userId, "free", {
        provider: "polar",
        status: "canceled",
        customerEmail: email,
        meta: { source: "polar", reason: "subscription_revoked" },
      });
    } catch (err) {
      logError("polar-webhook/onSubscriptionRevoked", err);
      // Rethrow so the webhook returns 500 and Polar retries. Swallowing it
      // here meant a transient DB error left a paying customer on Free.
      throw err;
    }
  },
} satisfies Partial<Parameters<typeof Webhooks>[0]>;

const handleProduction = productionSecret ? Webhooks({ webhookSecret: productionSecret, ...eventHandlers }) : null;
const signedHeaders = ["webhook-id", "webhook-timestamp", "webhook-signature"] as const;
const limit = 128_000;

async function handleSandbox(request: NextRequest) {
  const userId = process.env.POLAR_SANDBOX_QA_USER_ID?.trim();
  const productId = process.env.POLAR_BUILDER_PRODUCT_ID?.trim();
  if (!webhookSecret?.startsWith("whsec_") || !userId || !productId) return new Response(null, { status: 503 });
  const headers = Object.fromEntries(signedHeaders.map(name => [name, request.headers.get(name) ?? ""]));
  if (signedHeaders.some(name => !headers[name])) return new Response(null, { status: 403 });
  if (!request.body || Number(request.headers.get("content-length")) > limit) return new Response(null, { status: 413 });
  const reader = request.body.getReader();
  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) { await reader.cancel(); return new Response(null, { status: 413 }); }
      chunks.push(value);
    }
  } catch { return new Response(null, { status: 400 }); }
  let decoded: unknown;
  try {
    const body = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, size));
    decoded = new Webhook(webhookSecret).verify(body, headers);
  } catch { return new Response(null, { status: 403 }); }
  if (!decoded || typeof decoded !== "object" || !("type" in decoded)) return new Response(null, { status: 400 });
  const allow = (data: { productId?: string | null; customer?: { externalId?: string | null }; metadata?: Record<string, unknown> }) =>
    data.productId === productId && data.customer?.externalId === userId &&
    (data.metadata?.user_id === undefined || data.metadata.user_id === userId);
  switch (decoded.type) {
    case "order.paid": {
      const parsed = WebhookOrderPaidPayload$inboundSchema.safeParse(decoded);
      if (!parsed.success) return new Response(null, { status: 400 });
      const order = parsed.data.data;
      // Polar's order schema uses totalAmount (minor units), not amount.
      // The sandbox proof requires a nonzero order, not a free invoice.
      if (!order.paid || !allow(order) || !Number.isSafeInteger(order.totalAmount) || order.totalAmount <= 0) {
        return new Response(null, { status: 204 });
      }
      await eventHandlers.onOrderPaid({ data: { ...order, amount: order.totalAmount } });
      break;
    }
    case "subscription.canceled": {
      const parsed = WebhookSubscriptionCanceledPayload$inboundSchema.safeParse(decoded);
      if (!parsed.success) return new Response(null, { status: 400 });
      if (!allow(parsed.data.data)) return new Response(null, { status: 204 });
      await eventHandlers.onSubscriptionCanceled(parsed.data);
      break;
    }
    case "subscription.uncanceled": {
      const parsed = WebhookSubscriptionUncanceledPayload$inboundSchema.safeParse(decoded);
      if (!parsed.success) return new Response(null, { status: 400 });
      if (!allow(parsed.data.data)) return new Response(null, { status: 204 });
      await eventHandlers.onSubscriptionUncanceled(parsed.data);
      break;
    }
    case "subscription.revoked": {
      const parsed = WebhookSubscriptionRevokedPayload$inboundSchema.safeParse(decoded);
      if (!parsed.success) return new Response(null, { status: 400 });
      if (!allow(parsed.data.data)) return new Response(null, { status: 204 });
      await eventHandlers.onSubscriptionRevoked(parsed.data);
      break;
    }
    default:
      return new Response(null, { status: 204 });
  }
  return Response.json({ received: true });
}

export async function POST(request: NextRequest) {
  if (preview) return handleSandbox(request);
  if (!handleProduction) return Response.json({ received: false }, { status: 503 });
  return handleProduction(request);
}
