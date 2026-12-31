import type { NextRequest } from "next/server";
import type { Order } from "@polar-sh/sdk/models/components/order";
import type { Subscription } from "@polar-sh/sdk/models/components/subscription";
import { Webhook } from "standardwebhooks";
import { WebhookOrderPaidPayload$inboundSchema } from "@polar-sh/sdk/models/components/webhookorderpaidpayload";
import { WebhookSubscriptionCanceledPayload$inboundSchema } from "@polar-sh/sdk/models/components/webhooksubscriptioncanceledpayload";
import { WebhookSubscriptionUncanceledPayload$inboundSchema } from "@polar-sh/sdk/models/components/webhooksubscriptionuncanceledpayload";
import { WebhookSubscriptionRevokedPayload$inboundSchema } from "@polar-sh/sdk/models/components/webhooksubscriptionrevokedpayload";
import { createAdminClient } from "@/lib/supabase/admin";
import { hasPolarLiveBilling, hasPolarSandboxPreview, isPolarSandboxContext, portablePolarSandboxRequested, portablePolarSandboxConfig, polarSandboxProductId, portablePolarRequestOriginAllowed } from "@/lib/billing/polarPreview";
import { tierPriceCents } from "@/lib/billing/regionalPricing";
import { logError } from "@/lib/server/logger";

const signedHeaders = ["webhook-id", "webhook-timestamp", "webhook-signature"] as const;
const limit = 128_000;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

function owner(data: Order | Subscription): string | null {
  const id = data.customer.externalId;
  if (!id || !uuid.test(id) || data.customer.id !== data.customerId) return null;
  if (data.metadata.user_id !== undefined && data.metadata.user_id !== id) return null;
  return id;
}

async function project(event: Record<string, unknown>, firstOrder=false) {
  try {
    const { data, error } = await createAdminClient().rpc(firstOrder ? "apply_polar_committed_first_order" : "apply_polar_entitlement", event);
    if (error) throw error;
    switch (data) {
      case "applied": case "duplicate": case "stale":
        return Response.json({ received: true });
      case "invalid": case "ownership_mismatch":
        return new Response(null, { status: 204 });
      case "awaiting_first_order": case "legacy_unverified": case "awaiting_checkout_commitment":
        // Do not lose ordered state on an uninitialized account; operations can reconcile
        // the trusted baseline first and then let the provider retry this exact event.
        return new Response(null, { status: 503 });
      default: throw new Error("Unexpected Polar projection result");
    }
  } catch {
    logError("polar-webhook/commit", new Error("Polar entitlement projection unavailable"));
    return new Response(null, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const preview = isPolarSandboxContext();
  const portableRequested = portablePolarSandboxRequested();
  const portable = portableRequested ? portablePolarSandboxConfig() : null;
  if (portableRequested && (!portable || !portablePolarRequestOriginAllowed(request, portable.origin))) {
    return new Response(null, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
  const liveSecret = process.env.POLAR_WEBHOOK_SECRET?.trim();
  const sandboxSecret = process.env.POLAR_SANDBOX_WEBHOOK_SECRET?.trim();
  const secret = preview
    ? (hasPolarSandboxPreview() && sandboxSecret !== liveSecret ? sandboxSecret : undefined)
    : (hasPolarLiveBilling() && liveSecret !== sandboxSecret ? liveSecret : undefined);
  const builder = preview ? polarSandboxProductId() : process.env.POLAR_BUILDER_PRODUCT_ID?.trim();
  const africa = !preview && process.env.POLAR_AFRICA_PRODUCT_ID?.trim();
  const qaId = preview ? process.env.POLAR_SANDBOX_QA_USER_ID?.trim() : undefined;
  if (!secret?.startsWith("whsec_") || !builder || (preview && !qaId)) {
    return new Response(null, { status: 503, headers: { "Cache-Control": "no-store" } });
  }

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
    decoded = new Webhook(secret).verify(body, headers);
  } catch { return new Response(null, { status: 403 }); }
  if (!decoded || typeof decoded !== "object" || !("type" in decoded)) return new Response(null, { status: 400 });

  function common(kind: string, time: Date, data: Order | Subscription) {
    const userId = owner(data);
    if (!userId || (qaId && userId !== qaId) || !data.productId ||
      (data.productId !== builder && data.productId !== africa) || !Number.isFinite(time.getTime())) return null;
    return {
      p_user_id: userId, p_event_kind: kind, p_event_id: headers["webhook-id"],
      p_occurred_at: time.toISOString(), p_customer_id: data.customerId, p_product_id: data.productId,
    };
  }

  if (decoded.type === "order.paid") {
    const parsed = WebhookOrderPaidPayload$inboundSchema.safeParse(decoded);
    if (!parsed.success) return new Response(null, { status: 400 });
    const { data: order, timestamp } = parsed.data;
    const base = common(parsed.data.type, timestamp, order);
    const sub = order.subscription;
    const time = timestamp.getTime();
    // No generic subscription lookup or local 30-day fallback: this signed order
    // must contain its exact paid interval and match the customer and product.
    if (!base || !order.paid || order.status !== "paid" ||
      !Number.isSafeInteger(order.totalAmount) || order.totalAmount <= 0 || order.totalAmount > 2147483647 ||
      order.currency.toUpperCase() !== "USD" ||
      (order.billingReason !== "subscription_create" && order.billingReason !== "subscription_cycle") ||
      !sub || sub.id !== order.subscriptionId || sub.customerId !== order.customerId || sub.productId !== order.productId ||
      !(time >= sub.currentPeriodStart.getTime() && time < sub.currentPeriodEnd.getTime())) {
      return new Response(null, { status: 204 });
    }
    if (portable && (sub.amount !== tierPriceCents("standard", false, "builder") ||
        sub.currency.toUpperCase() !== "USD" || sub.recurringInterval !== "month" ||
        sub.recurringIntervalCount !== 1)) return new Response(null, { status: 204 });
    const first = order.billingReason === "subscription_create";
    const checkoutId = order.checkoutId && order.checkoutId === sub.checkoutId ? order.checkoutId : null;
    // Use signed provider amounts, not a browser-selected plan or metadata.
    // Taxes may make total differ from the catalog price; never assume a
    // discount, balance credit or refund is an exact fixed-price paid order.
    const quote = tierPriceCents("standard",false,"builder");
    const quoteVerified = sub.amount===quote && sub.currency.toUpperCase()==="USD" &&
      sub.recurringInterval==="month" && sub.recurringIntervalCount===1 &&
      order.subtotalAmount===quote && order.netAmount===quote &&
      order.discountAmount===0 && order.appliedBalanceAmount===0 &&
      order.refundedAmount===0 && order.refundedTaxAmount===0 &&
      Number.isSafeInteger(order.taxAmount) && order.taxAmount>=0 &&
      order.totalAmount===quote+order.taxAmount;
    return project({
      ...base, p_order_id: order.id, p_reason: order.billingReason,
      p_subscription_id: sub.id, p_period_start: sub.currentPeriodStart.toISOString(),
      p_period_end: sub.currentPeriodEnd.toISOString(), p_amount_minor: order.totalAmount,
      p_currency: "USD", p_founding: false, // preserve pre-existing DB eligibility; never grant from event metadata
      ...(first ? {p_mode:preview?"test":"live",p_checkout_id:checkoutId,p_quote_verified:quoteVerified} : {}),
    },first);
  }

  const lifecycle = decoded.type === "subscription.canceled" ? WebhookSubscriptionCanceledPayload$inboundSchema
    : decoded.type === "subscription.uncanceled" ? WebhookSubscriptionUncanceledPayload$inboundSchema
    : decoded.type === "subscription.revoked" ? WebhookSubscriptionRevokedPayload$inboundSchema : null;
  if (!lifecycle) return new Response(null, { status: 204 });
  const parsed = lifecycle.safeParse(decoded);
  if (!parsed.success) return new Response(null, { status: 400 });
  const { type, timestamp, data } = parsed.data;
  const base = common(type, timestamp, data);
  if (!base || (type === "subscription.uncanceled" && data.cancelAtPeriodEnd) ||
      (type === "subscription.revoked" && data.status !== "canceled")) return new Response(null, { status: 204 });
  // End-of-period cancellation cannot shorten the paid interval. Only revocation
  // removes entitlement immediately, and it is a distinct authenticated event.
  return project({
    ...base, p_order_id: null, p_reason: null, p_subscription_id: data.id,
    p_period_start: null, p_period_end: null, p_amount_minor: null, p_currency: null, p_founding: false,
  });
}
