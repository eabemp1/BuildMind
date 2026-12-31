import { createRequire } from "node:module";
import { createHmac } from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { portablePolarEnv, PORTABLE_SKU, renderPolarEnv, renderTestHeaders } from "../billing/portablePolarFixture";

vi.mock("@polar-sh/nextjs", () => createRequire(import.meta.url)("@polar-sh/nextjs"));
const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc }) }));
vi.mock("@/lib/server/logger", () => ({ logError: vi.fn() }));

// Public, invented fixtures. No provider, database, or deployment is contacted.
const secret = "whsec_" + Buffer.alloc(32, 79).toString("base64");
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
  product: null, discount: null, subscription, items: [],
  description: "Fictional test order", refundable_amount: 1900, refundable_tax_amount: 0,
};

function delivery(type: string, data: object, signingKey: string | Buffer = secret, eventTime = created, url = "https://buildmind.example.invalid/api/billing/polar/webhook", ingress: Record<string,string> = {}) {
  const id = "synthetic-" + type;
  const stamp = Math.floor(Date.now() / 1000).toString();
  const body = JSON.stringify({ type, timestamp: eventTime, data });
  const signature = createHmac("sha256", typeof signingKey === "string" && signingKey.startsWith("whsec_") ? Buffer.from(signingKey.slice(6), "base64") : signingKey)
    .update([id, stamp, body].join(".")).digest("base64");
  return new NextRequest(url, {
    method: "POST",
    body,
    headers: {
      "content-type": "application/json",
      "webhook-id": id,
      "webhook-timestamp": stamp,
      "webhook-signature": "v1," + signature,
      ...ingress,
    },
  });
}

function preview() {
  vi.stubEnv("VERCEL_ENV", "preview");
  vi.stubEnv("POLAR_SERVER", "sandbox");
  vi.stubEnv("POLAR_SANDBOX_WEBHOOK_SECRET", testSandboxSecret);
}

describe("Polar entitlement database boundary (signed synthetic fixtures)", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.resetAllMocks();
    rpc.mockResolvedValue({ data: "applied", error: null });
    vi.stubEnv("POLAR_WEBHOOK_SECRET", secret);
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("POLAR_SERVER", "production");
    vi.stubEnv("POLAR_LIVE_BILLING", "1");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://staging.example.invalid");
    vi.stubEnv("POLAR_SANDBOX_SUPABASE_ORIGIN", "https://staging.example.invalid");
    vi.stubEnv("POLAR_BUILDER_PRODUCT_ID", product.id);
    vi.stubEnv("POLAR_SANDBOX_QA_USER_ID", userId);
  });
  afterEach(() => vi.unstubAllEnvs());

  it("does not process a live event when live billing remains off", async () => {
    vi.stubEnv("POLAR_LIVE_BILLING", "");
    const { POST } = await import("@/app/api/billing/polar/webhook/route");
    expect((await POST(delivery("order.paid", paidOrder))).status).toBe(503);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("rejects missing, reused or mismatched Preview configuration", async () => {
    preview();
    const { POST } = await import("@/app/api/billing/polar/webhook/route");
    vi.stubEnv("POLAR_SANDBOX_WEBHOOK_SECRET", secret);
    expect((await POST(delivery("order.paid", paidOrder))).status).toBe(503);
    vi.stubEnv("POLAR_SANDBOX_WEBHOOK_SECRET", testSandboxSecret);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://not-staging.example.invalid");
    expect((await POST(delivery("order.paid", paidOrder, testSandboxKey))).status).toBe(503);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("rejects an invalid signature before touching the database", async () => {
    preview();
    const { POST } = await import("@/app/api/billing/polar/webhook/route");
    expect((await POST(delivery("order.paid", paidOrder))).status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("ignores creation events without granting access", async () => {
    const { POST } = await import("@/app/api/billing/polar/webhook/route");
    expect((await POST(delivery("subscription.created", subscription))).status).toBe(204);
    expect((await POST(delivery("order.created", paidOrder))).status).toBe(204);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("passes checkout and renewal order identity, amount, and exact provider periods to one RPC", async () => {
    preview();
    const { POST } = await import("@/app/api/billing/polar/webhook/route");
    const renewalAt = subscription.current_period_end;
    const advanced = { ...subscription, current_period_start: renewalAt, current_period_end: "2030-03-01T00:00:00.000Z" };
    const renewal = { ...paidOrder, id:"synthetic-next-period", billing_reason:"subscription_cycle",
      checkout_id:null, subscription:advanced, net_amount:1700, tax_amount:100, total_amount:1800 };
    expect((await POST(delivery("order.paid", paidOrder, testSandboxKey))).status).toBe(200);
    expect(rpc).toHaveBeenLastCalledWith("apply_polar_committed_first_order", expect.objectContaining({
      p_mode:"test",p_checkout_id:subscription.checkout_id,p_quote_verified:false,p_user_id:userId,p_event_id:"synthetic-order.paid",p_order_id:paidOrder.id,
      p_customer_id:customer.id,p_product_id:product.id,p_subscription_id:subscription.id,
      p_reason:"subscription_create",p_amount_minor:1900,p_currency:"USD",
      p_period_start:subscription.current_period_start,p_period_end:subscription.current_period_end
    }));
    expect((await POST(delivery("order.paid",renewal,testSandboxKey,renewalAt))).status).toBe(200);
    expect(rpc).toHaveBeenLastCalledWith("apply_polar_entitlement", expect.objectContaining({
      p_order_id:renewal.id,p_reason:"subscription_cycle",p_amount_minor:1800,
      p_period_start:advanced.current_period_start,p_period_end:advanced.current_period_end
    }));
  });
  it("does not credit unqualified orders or guess missing provider dates", async () => {
    const { POST } = await import("@/app/api/billing/polar/webhook/route");
    for (const p of [{paid:false},{total_amount:0},{product_id:"wrong"},{subscription:null},
      {customer_id:"wrong"},{metadata:{...metadata,user_id:"other"}},
      {subscription:{...subscription,customer_id:"wrong"}},{currency:"eur"}]) {
      expect((await POST(delivery("order.paid",{...paidOrder,...p}))).status).toBe(204);
    }
    expect(rpc).not.toHaveBeenCalled();
  });
  it("routes only matching cancellation, resume and revocation via the same RPC", async () => {
    const { POST } = await import("@/app/api/billing/polar/webhook/route");
    const timestamp = "2030-01-20T10:00:00.000Z";
    for (const [kind,data] of [
      ["subscription.canceled", {...subscription,cancel_at_period_end:true,canceled_at:timestamp}],
      ["subscription.uncanceled",subscription],
      ["subscription.revoked",{...subscription,status:"canceled"}],
    ] as const) {
      expect((await POST(delivery(kind,data,secret,timestamp))).status).toBe(200);
      expect(rpc).toHaveBeenLastCalledWith("apply_polar_entitlement",expect.objectContaining({
        p_user_id:userId,p_subscription_id:subscription.id,p_event_kind:kind,p_occurred_at:timestamp,
        p_order_id:null,p_amount_minor:null,p_period_end:null
      }));
    }
  });
  it("retries DB and unresolved baseline failures, but acknowledges duplicate/stale no-ops", async () => {
    const { POST } = await import("@/app/api/billing/polar/webhook/route");
    for (const [data,error,status] of [
      [null,{message:"fictional data error"},500],["awaiting_first_order",null,503],
      ["legacy_unverified",null,503],["awaiting_checkout_commitment",null,503],["duplicate",null,200],["stale",null,200],
    ] as const) {
      rpc.mockResolvedValueOnce({data,error});
      expect((await POST(delivery("order.paid",paidOrder))).status).toBe(status);
    }
  });
});

describe("portable Sandbox signed ingress",()=>{
  beforeEach(()=>{
    vi.resetModules();vi.resetAllMocks();rpc.mockResolvedValue({data:"applied",error:null});
    portablePolarEnv("https://buildmind.example.invalid",userId);
    vi.stubEnv("POLAR_SANDBOX_WEBHOOK_SECRET",testSandboxSecret);
  });
  afterEach(()=>vi.unstubAllEnvs());
  const portableOrder={...paidOrder,product_id:PORTABLE_SKU,total_amount:3900,net_amount:3900,subtotal_amount:3900,due_amount:3900,refundable_amount:3900,
    subscription:{...subscription,amount:3900,product_id:PORTABLE_SKU,product:{...product,id:PORTABLE_SKU}}};
  it("signatures plus pinned product, customer, QA and exact price are required before the projector",async()=>{
    const {POST}=await import("@/app/api/billing/polar/webhook/route");
    expect((await POST(delivery("order.paid",portableOrder,secret))).status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
    expect((await POST(delivery("order.paid",{...portableOrder,subscription:{...portableOrder.subscription,amount:1500}},testSandboxKey))).status).toBe(204);
    expect(rpc).not.toHaveBeenCalled();
    expect((await POST(delivery("order.paid",portableOrder,testSandboxKey))).status).toBe(200);
    expect(rpc).toHaveBeenCalledOnce();
    expect(rpc).toHaveBeenLastCalledWith("apply_polar_committed_first_order",expect.objectContaining({p_product_id:PORTABLE_SKU,p_user_id:userId,p_amount_minor:3900,p_mode:"test",p_quote_verified:true,p_checkout_id:subscription.checkout_id}));
  });
  it("holds a signed first order with mismatched checkout identities or nonstandard quote",async()=>{
    const {POST}=await import("@/app/api/billing/polar/webhook/route");
    rpc.mockResolvedValue({data:"awaiting_checkout_commitment",error:null});
    expect((await POST(delivery("order.paid",{...portableOrder,checkout_id:"another"},testSandboxKey))).status).toBe(503);
    expect(rpc).toHaveBeenLastCalledWith("apply_polar_committed_first_order",expect.objectContaining({p_checkout_id:null}));
    expect((await POST(delivery("order.paid",{...portableOrder,discount_amount:100,net_amount:3800,total_amount:3800},testSandboxKey))).status).toBe(503);
    expect(rpc).toHaveBeenLastCalledWith("apply_polar_committed_first_order",expect.objectContaining({p_quote_verified:false}));
  });
  it("a signed sandbox payload cannot reach the database from an unpinned origin",async()=>{
    portablePolarEnv("https://other.example.invalid",userId);vi.stubEnv("POLAR_SANDBOX_WEBHOOK_SECRET",testSandboxSecret);
    const {POST}=await import("@/app/api/billing/polar/webhook/route");
    expect((await POST(delivery("order.paid",portableOrder,testSandboxKey))).status).toBe(503);expect(rpc).not.toHaveBeenCalled();
  });
  it("accepts valid signed Sandbox events across Render TLS termination but rejects spoofed ingress and signatures",async()=>{
    renderPolarEnv(userId);vi.stubEnv("POLAR_SANDBOX_WEBHOOK_SECRET",testSandboxSecret);
    const {POST}=await import("@/app/api/billing/polar/webhook/route");
    const listener="http://0.0.0.0:10000/api/billing/polar/webhook";
    expect((await POST(delivery("order.paid",portableOrder,secret,created,listener,renderTestHeaders()))).status).toBe(403);
    expect((await POST(delivery("order.paid",portableOrder,testSandboxKey,created,listener,{...renderTestHeaders(),host:"other.onrender.com"}))).status).toBe(503);
    expect(rpc).not.toHaveBeenCalled();
    expect((await POST(delivery("order.paid",portableOrder,testSandboxKey,created,listener,renderTestHeaders()))).status).toBe(200);
    expect(rpc).toHaveBeenCalledOnce();
  });
  it("portable signed refund is projected only for the exact owner/order and paid wrapper is enabled explicitly",async()=>{
    vi.stubEnv("BUILDMIND_POLAR_REFUND_PROJECTION","1");
    const {POST}=await import("@/app/api/billing/polar/webhook/route");
    rpc.mockResolvedValue({data:"refunded",error:null});
    expect((await POST(delivery("order.refunded",{...portableOrder,status:"refunded",refunded_amount:3900},testSandboxKey))).status).toBe(200);
    expect(rpc).toHaveBeenLastCalledWith("apply_polar_order_refund",expect.objectContaining({p_mode:"test",p_user_id:userId,p_order_id:paidOrder.id,p_full_refund:true,p_refunded_minor:3900,p_original_total_minor:3900}));
    expect((await POST(delivery("order.paid",portableOrder,testSandboxKey))).status).toBe(200);
    expect(rpc).toHaveBeenLastCalledWith("apply_polar_paid_after_refund_guard",expect.objectContaining({p_mode:"test",p_quote_verified:true}));
  });
  it("partial refunds never claim full revocation; contradictions and wrong ownership denied",async()=>{
    vi.stubEnv("BUILDMIND_POLAR_REFUND_PROJECTION","1");
    const {POST}=await import("@/app/api/billing/polar/webhook/route");
    rpc.mockResolvedValue({data:"partial",error:null});
    expect((await POST(delivery("order.refunded",{...portableOrder,status:"partially_refunded",refunded_amount:500},testSandboxKey))).status).toBe(200);
    expect(rpc).toHaveBeenLastCalledWith("apply_polar_order_refund",expect.objectContaining({p_full_refund:false,p_refunded_minor:500}));
    rpc.mockClear();
    expect((await POST(delivery("order.refunded",{...portableOrder,status:"refunded",refunded_amount:300},testSandboxKey))).status).toBe(503);
    expect((await POST(delivery("order.refunded",{...portableOrder,status:"refunded",refunded_amount:3900,metadata:{user_id:"foreign"}},testSandboxKey))).status).toBe(204);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("qualifies signed inclusive and exclusive tax without discount",async()=>{
    vi.stubEnv("BUILDMIND_POLAR_REFUND_PROJECTION","1");
    const {POST}=await import("@/app/api/billing/polar/webhook/route");
    for(const [subtotal,net,tax,total] of [[3500,3500,400,3900],[3900,3900,400,4300]]){
      expect((await POST(delivery("order.paid",{...portableOrder,subtotal_amount:subtotal,net_amount:net,tax_amount:tax,total_amount:total},testSandboxKey))).status).toBe(200);
      expect(rpc).toHaveBeenLastCalledWith("apply_polar_paid_after_refund_guard",expect.objectContaining({p_quote_verified:true,p_amount_minor:total}));
    }
  });
  it("a signed event from the wrong QA account does not grant access",async()=>{
    vi.stubEnv("POLAR_SANDBOX_QA_USER_ID","00000000-0000-4000-8000-000000000009");
    const {POST}=await import("@/app/api/billing/polar/webhook/route");
    expect((await POST(delivery("order.paid",portableOrder,testSandboxKey))).status).toBe(204);expect(rpc).not.toHaveBeenCalled();
  });
});

describe("portable live signed ingress remains separately gated",()=>{
 beforeEach(()=>{vi.resetModules();vi.resetAllMocks();rpc.mockResolvedValue({data:"applied",error:null});const env={
  BUILDMIND_POLAR_PRODUCTION_MODE:"1",POLAR_SERVER:"production",VERCEL_ENV:"",RENDER:"",BUILDMIND_POLAR_SANDBOX_MODE:"",
  APP_URL:"https://buildmind.live",NEXT_PUBLIC_APP_URL:"https://buildmind.live",BUILDMIND_POLAR_PRODUCTION_APP_ORIGIN:"https://buildmind.live",NEXT_PUBLIC_SUPABASE_URL:"https://dkzucweuzvutxmilpxbd.supabase.co",POLAR_PRODUCTION_SUPABASE_ORIGIN:"https://dkzucweuzvutxmilpxbd.supabase.co",POLAR_ACCESS_TOKEN:"fictional-live-token",POLAR_WEBHOOK_SECRET:secret,POLAR_BUILDER_PRODUCT_ID:PORTABLE_SKU,BUILDMIND_POLAR_LIVE_WEBHOOK:"1",BUILDMIND_POLAR_LIVE_CHECKOUT:"0",BUILDMIND_POLAR_REFUND_PROJECTION:"1",BUILDMIND_POLAR_HOSTLESS_INGRESS_VERIFIED:"1",POLAR_SANDBOX_ACCESS_TOKEN:"",POLAR_SANDBOX_WEBHOOK_SECRET:"",POLAR_SANDBOX_BUILDER_PRODUCT_ID:"",POLAR_SANDBOX_QA_USER_ID:"",
 };for(const [k,v] of Object.entries(env))vi.stubEnv(k,v)});
 afterEach(()=>vi.unstubAllEnvs());
 const liveOrder={...paidOrder,product_id:PORTABLE_SKU,total_amount:3900,net_amount:3900,subtotal_amount:3900,due_amount:3900,
  subscription:{...subscription,amount:3900,product_id:PORTABLE_SKU,product:{...product,id:PORTABLE_SKU}}};
 const liveUrl="https://buildmind.live/api/billing/polar/webhook", ingress={host:"buildmind.live"};
 it("allows authenticated signed receipt processing without enabling new checkout",async()=>{
  const {POST}=await import("@/app/api/billing/polar/webhook/route");
  expect((await POST(delivery("order.paid",liveOrder,secret,created,liveUrl,ingress))).status).toBe(200);
  expect(rpc).toHaveBeenCalledWith("apply_polar_paid_after_refund_guard",expect.objectContaining({p_mode:"live",p_quote_verified:true}));
 });
 it("requires signature at the observed Hostless HTTPS loopback ingress",async()=>{
  vi.stubEnv("PORT","8000");
  const {POST}=await import("@/app/api/billing/polar/webhook/route");
  const loop="https://localhost:8000/api/billing/polar/webhook", proxied={host:"buildmind.live","x-forwarded-host":"buildmind.live","x-forwarded-proto":"https"};
  expect((await POST(delivery("order.paid",liveOrder,testSandboxKey,created,loop,proxied))).status).toBe(403);
  expect(rpc).not.toHaveBeenCalled();
  expect((await POST(delivery("order.paid",liveOrder,secret,created,loop,proxied))).status).toBe(200);
  expect(rpc).toHaveBeenCalledWith("apply_polar_paid_after_refund_guard",expect.objectContaining({p_mode:"live",p_quote_verified:true}));
 });
 it.each(["BUILDMIND_POLAR_LIVE_WEBHOOK","BUILDMIND_POLAR_REFUND_PROJECTION"])("fails closed when %s disabled",async(k)=>{vi.stubEnv(k,"0");const {POST}=await import("@/app/api/billing/polar/webhook/route");expect((await POST(delivery("order.paid",liveOrder,secret,created,liveUrl,ingress))).status).toBe(503);expect(rpc).not.toHaveBeenCalled()});
 it("rejects invalid signature and foreign Host independently",async()=>{const {POST}=await import("@/app/api/billing/polar/webhook/route");
  expect((await POST(delivery("order.paid",liveOrder,testSandboxKey,created,liveUrl,ingress))).status).toBe(403);
  expect((await POST(delivery("order.paid",liveOrder,secret,created,liveUrl,{host:"evil.invalid"}))).status).toBe(503);expect(rpc).not.toHaveBeenCalled()});
});
