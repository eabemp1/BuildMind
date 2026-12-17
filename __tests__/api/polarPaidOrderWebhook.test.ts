import { createRequire } from "node:module";
import { createHmac } from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const billing = vi.hoisted(() => ({
  persistUserPlan: vi.fn(),
  resolveUserIdByEmail: vi.fn(),
  scheduleCancellation: vi.fn(),
  clearScheduledCancellation: vi.fn(),
}));
vi.mock("@/lib/billing/server", () => billing);
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => { throw new Error("Unexpected database access"); },
}));
vi.mock("@/lib/server/logger", () => ({ logError: vi.fn() }));

// Node ESM cannot resolve the adapter's extensionless next/server import.
// Exercise the same installed adapter through its supported CommonJS export.
vi.mock("@polar-sh/nextjs", () => createRequire(import.meta.url)("@polar-sh/nextjs"));

// Public, invented fixtures. No provider, database, or deployment is contacted.
const secret = "fictional-polar-webhook-key-for-unit-tests";
const testSandboxKey = Buffer.alloc(32, 145);
const testSandboxSecret = "whsec_" + testSandboxKey.toString("base64");
const userId = "10000000-0000-4000-8000-000000000001";
const email = "billing-test@example.invalid";
const created = "2030-01-01T00:00:00.000Z";
const common = { created_at: created, modified_at: null };
const org = "synthetic-org";
const metadata = { user_id: userId, founding_member: true };
const customer = {
  ...common, id: "synthetic-customer", metadata: {}, external_id: userId,
  email, email_verified: true, type: "individual", name: null,
  billing_address: null, tax_id: null, organization_id: org,
  deleted_at: null, avatar_url: "https://example.invalid/avatar",
};
const product = {
  ...common, id: "synthetic-builder", name: "Fictional Builder",
  description: null, visibility: "public", trial_interval: null,
  trial_interval_count: null, recurring_interval: "month", recurring_interval_count: 1,
  is_recurring: true, is_archived: false, organization_id: org, metadata: {},
  prices: [], benefits: [], medias: [], attached_custom_fields: [],
};
const subscription = {
  ...common, id: "synthetic-subscription", amount: 1900, currency: "usd",
  recurring_interval: "month", recurring_interval_count: 1, status: "incomplete",
  current_period_start: created, current_period_end: "2030-02-01T00:00:00.000Z",
  trial_start: null, trial_end: null, cancel_at_period_end: false, canceled_at: null,
  started_at: null, ends_at: null, ended_at: null, customer_id: customer.id,
  product_id: product.id, discount_id: null, checkout_id: "synthetic-checkout",
  customer_cancellation_reason: null, customer_cancellation_comment: null,
  metadata, customer, product, discount: null, prices: [], meters: [], pending_update: null,
};
const paidOrder = {
  ...common, id: "synthetic-order", status: "paid", paid: true, subtotal_amount: 1900,
  discount_amount: 0, net_amount: 1900, tax_amount: 0, total_amount: 1900,
  applied_balance_amount: 0, due_amount: 1900, refunded_amount: 0, refunded_tax_amount: 0,
  currency: "usd", billing_reason: "subscription_create", billing_name: null,
  billing_address: null, invoice_number: "SYNTHETIC-1", is_invoice_generated: false,
  receipt_number: null, customer_id: customer.id, product_id: product.id, discount_id: null,
  subscription_id: subscription.id, checkout_id: subscription.checkout_id,
  metadata, platform_fee_amount: 0, platform_fee_currency: null, customer,
  product: null, discount: null, subscription: null, items: [],
  description: "Fictional test order", refundable_amount: 1900, refundable_tax_amount: 0,
};

function delivery(type: string, data: object, signingKey: string | Buffer = secret) {
  const id = "synthetic-" + type;
  const stamp = Math.floor(Date.now() / 1000).toString();
  const body = JSON.stringify({ type, timestamp: new Date().toISOString(), data });
  const signature = createHmac("sha256", signingKey)
    .update([id, stamp, body].join(".")).digest("base64");
  return new NextRequest("https://buildmind.example.invalid/api/billing/polar/webhook", {
    method: "POST",
    body,
    headers: {
      "content-type": "application/json",
      "webhook-id": id,
      "webhook-timestamp": stamp,
      "webhook-signature": "v1," + signature,
    },
  });
}

describe("Polar paid-order webhook entitlement", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.resetAllMocks();
    vi.stubEnv("POLAR_WEBHOOK_SECRET", secret);
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://staging.example.invalid");
    vi.stubEnv("POLAR_SANDBOX_SUPABASE_ORIGIN", "https://staging.example.invalid");
    vi.stubEnv("POLAR_BUILDER_PRODUCT_ID", product.id);
    vi.stubEnv("POLAR_SANDBOX_QA_USER_ID", userId);
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  it("fails closed on Preview rather than using the shared signing key", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("POLAR_SERVER", "sandbox");
    vi.stubEnv("POLAR_SANDBOX_WEBHOOK_SECRET", "");
    const { POST } = await import("@/app/api/billing/polar/webhook/route");
    expect((await POST(delivery("order.paid", paidOrder))).status).toBe(503);
    expect(billing.persistUserPlan).not.toHaveBeenCalled();
  });

  it("rejects a Preview webhook when the configured sandbox key equals the shared key", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("POLAR_SERVER", "sandbox");
    vi.stubEnv("POLAR_SANDBOX_WEBHOOK_SECRET", secret);
    const { POST } = await import("@/app/api/billing/polar/webhook/route");
    expect((await POST(delivery("order.paid", paidOrder))).status).toBe(503);
    expect(billing.persistUserPlan).not.toHaveBeenCalled();
  });

  it("accepts only the dedicated sandbox signature in Preview", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("POLAR_SERVER", "sandbox");
    vi.stubEnv("POLAR_SANDBOX_WEBHOOK_SECRET", testSandboxSecret);
    const { POST } = await import("@/app/api/billing/polar/webhook/route");
    expect((await POST(delivery("order.paid", paidOrder))).status).toBe(403);
    expect(billing.persistUserPlan).not.toHaveBeenCalled();
    expect((await POST(delivery("order.paid", paidOrder, testSandboxKey))).status).toBe(200);
    expect(billing.persistUserPlan).toHaveBeenCalledTimes(1);
  });

  it("records the paid Polar order amount for initial checkout and renewal in Sandbox", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("POLAR_SERVER", "sandbox");
    vi.stubEnv("POLAR_SANDBOX_WEBHOOK_SECRET", testSandboxSecret);
    const { POST } = await import("@/app/api/billing/polar/webhook/route");
    expect((await POST(delivery("order.paid", paidOrder, testSandboxKey))).status).toBe(200);
    expect(billing.persistUserPlan).toHaveBeenLastCalledWith(userId, "builder",
      expect.objectContaining({ reference: paidOrder.id, amountMinor: 1900, currency: "USD" }));
    const renewal = { ...paidOrder, id: "synthetic-renewal", checkout_id: null,
      billing_reason: "subscription_cycle", net_amount: 1700, tax_amount: 100, total_amount: 1800 };
    expect((await POST(delivery("order.paid", renewal, testSandboxKey))).status).toBe(200);
    expect(billing.persistUserPlan).toHaveBeenLastCalledWith(userId, "builder",
      expect.objectContaining({ reference: renewal.id, amountMinor: 1800, currency: "USD" }));
  });

  it("uses the provider period for the initial paid order and a new renewal", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("POLAR_SERVER", "sandbox");
    vi.stubEnv("POLAR_SANDBOX_WEBHOOK_SECRET", testSandboxSecret);
    const { POST } = await import("@/app/api/billing/polar/webhook/route");
    expect((await POST(delivery("order.paid", { ...paidOrder, subscription }, testSandboxKey))).status).toBe(200);
    expect(billing.persistUserPlan).toHaveBeenLastCalledWith(userId, "builder",
      expect.objectContaining({ periodStart: subscription.current_period_start, periodEnd: subscription.current_period_end }));
    const advanced = { ...subscription, current_period_start: subscription.current_period_end, current_period_end: "2030-03-01T00:00:00.000Z" };
    const renewal = { ...paidOrder, id:"synthetic-next-period", billing_reason:"subscription_cycle", checkout_id:null, subscription:advanced };
    expect((await POST(delivery("order.paid", renewal, testSandboxKey))).status).toBe(200);
    expect(billing.persistUserPlan).toHaveBeenLastCalledWith(userId, "builder",
      expect.objectContaining({ periodStart: advanced.current_period_start, periodEnd: advanced.current_period_end }));
  });

  it("does not grant Builder from a zero-value Sandbox order", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("POLAR_SERVER", "sandbox");
    vi.stubEnv("POLAR_SANDBOX_WEBHOOK_SECRET", testSandboxSecret);
    const { POST } = await import("@/app/api/billing/polar/webhook/route");
    const freeOrder = { ...paidOrder, subtotal_amount: 0, net_amount: 0, total_amount: 0, due_amount: 0 };
    expect((await POST(delivery("order.paid", freeOrder, testSandboxKey))).status).toBe(204);
    expect(billing.persistUserPlan).not.toHaveBeenCalled();
  });

  it("does not give access to another product or user in Sandbox", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("POLAR_SERVER", "sandbox");
    vi.stubEnv("POLAR_SANDBOX_WEBHOOK_SECRET", testSandboxSecret);
    const { POST } = await import("@/app/api/billing/polar/webhook/route");
    expect((await POST(delivery("order.paid", {...paidOrder, product_id:"another-product"}, testSandboxKey))).status).toBe(204);
    expect((await POST(delivery("order.paid", {...paidOrder, metadata:{...metadata,user_id:"other-user"}}, testSandboxKey))).status).toBe(204);
    expect((await POST(delivery("order.paid", {...paidOrder, paid:false}, testSandboxKey))).status).toBe(204);
    expect(billing.persistUserPlan).not.toHaveBeenCalled();
  });

  it("acknowledges subscription.created without granting Builder", async () => {
    const { POST } = await import("@/app/api/billing/polar/webhook/route");
    expect((await POST(delivery("subscription.created", subscription))).status).toBe(200);
    expect(billing.persistUserPlan).not.toHaveBeenCalled();
  });

  it("grants Builder only after a paid order, not when an order is created", async () => {
    const { POST } = await import("@/app/api/billing/polar/webhook/route");
    const pending = { ...paidOrder, status: "pending", paid: false };
    expect((await POST(delivery("order.created", pending))).status).toBe(200);
    expect(billing.persistUserPlan).not.toHaveBeenCalled();
    expect((await POST(delivery("order.paid", paidOrder))).status).toBe(200);
    expect(billing.persistUserPlan).toHaveBeenCalledTimes(1);
    expect(billing.persistUserPlan).toHaveBeenCalledWith(
      userId, "builder", expect.objectContaining({
        provider: "polar", status: "active", reference: paidOrder.id,
        subscriptionId: subscription.id, customerEmail: email, currency: "USD",
      }),
    );
  });

  it("propagates a failed paid write so the provider can retry delivery", async () => {
    const { POST } = await import("@/app/api/billing/polar/webhook/route");
    billing.persistUserPlan.mockRejectedValueOnce(new Error("fictional write failure"));
    await expect(POST(delivery("order.paid", paidOrder))).rejects.toThrow("fictional write failure");
    expect((await POST(delivery("order.paid", paidOrder))).status).toBe(200);
    expect(billing.persistUserPlan).toHaveBeenCalledTimes(2);
  });

  it("rejects a paid-order fixture signed with a different key", async () => {
    const { POST } = await import("@/app/api/billing/polar/webhook/route");
    const result = await POST(delivery("order.paid", paidOrder, "different-fictional-key"));
    expect(result.status).toBe(403);
    expect(billing.persistUserPlan).not.toHaveBeenCalled();
  });
});
