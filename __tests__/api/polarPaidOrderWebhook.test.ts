import { createRequire } from "node:module";
import { createHmac } from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LIVE_ORIGIN, STAGE_ORIGIN, LIVE_DB, sandboxIngress, liveIngress } from "../billing/polarIngressFixture";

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
  ...common, id: "10000000-0000-4000-8000-000000000005", name: "Fictional Builder",
  description: null, visibility: "public", trial_interval: null,
  trial_interval_count: null, recurring_interval: "month", recurring_interval_count: 1,
  is_recurring: true, is_archived: false, organization_id: org, metadata: {},
  prices: [], benefits: [], medias: [], attached_custom_fields: [],
};
const subscription = {
  ...common, id: "synthetic-subscription", amount: 3900, currency: "usd",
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

type DeliveryOptions={url?:string;headers?:Record<string,string|null>;id?:string;stamp?:string};
function delivery(type: string, data: object, signingKey: string | Buffer = secret, eventTime = created, opts:DeliveryOptions={}) {
  const id = opts.id??"synthetic-" + type;
  const stamp = opts.stamp??Math.floor(Date.now() / 1000).toString();
  const body = JSON.stringify({ type, timestamp: eventTime, data });
  const signature = createHmac("sha256", typeof signingKey === "string" && signingKey.startsWith("whsec_") ? Buffer.from(signingKey.slice(6), "base64") : signingKey)
    .update([id, stamp, body].join(".")).digest("base64");
  const origin=process.env.POLAR_SANDBOX_ENABLED==="1"?STAGE_ORIGIN:LIVE_ORIGIN;
  const headers=new Headers({"content-type":"application/json",host:new URL(origin).host,
    "webhook-id":id,"webhook-timestamp":stamp,"webhook-signature":"v1,"+signature});
  for(const [name,value] of Object.entries(opts.headers??{})) if(value===null) headers.delete(name); else headers.set(name,value);
  return new NextRequest(opts.url??origin+"/api/billing/polar/webhook",{method:"POST",body,headers});
}

function preview() {
  sandboxIngress({qa:userId,product:product.id});
  vi.stubEnv("POLAR_SANDBOX_WEBHOOK_SECRET",testSandboxSecret);
}

describe("Polar entitlement database boundary (signed synthetic fixtures)", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.resetAllMocks();
    rpc.mockResolvedValue({ data: "applied", error: null });
    liveIngress({product:product.id});
    vi.stubEnv("POLAR_WEBHOOK_SECRET",secret);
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
    vi.stubEnv("POLAR_WEBHOOK_SECRET", secret);
    expect((await POST(delivery("order.paid", paidOrder))).status).toBe(503);
    vi.stubEnv("POLAR_WEBHOOK_SECRET", "");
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
    expect(rpc).toHaveBeenLastCalledWith("apply_polar_entitlement", expect.objectContaining({
      p_user_id:userId,p_event_id:"synthetic-order.paid",p_order_id:paidOrder.id,
      p_customer_id:customer.id,p_product_id:product.id,p_subscription_id:subscription.id,
      p_reason:"subscription_create",p_amount_minor:1900,p_currency:"USD",
      p_period_start:subscription.current_period_start,p_period_end:subscription.current_period_end
    }));
    expect((await POST(delivery("order.paid",renewal,testSandboxKey,renewalAt,{id:"synthetic-renewal"}))).status).toBe(200);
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
      ["legacy_unverified",null,503],["duplicate",null,200],["stale",null,200],
    ] as const) {
      rpc.mockResolvedValueOnce({data,error});
      expect((await POST(delivery("order.paid",paidOrder))).status).toBe(status);
    }
  });
  it("legacy live flag and Vercel alone cannot admit production callback",async()=>{
    vi.stubEnv("VERCEL_ENV","production");vi.stubEnv("POLAR_LIVE_BILLING","1");vi.stubEnv("POLAR_LIVE_INGRESS_ENABLED","0");
    const {POST}=await import("@/app/api/billing/polar/webhook/route");
    expect((await POST(delivery("order.paid",paidOrder))).status).toBe(503);expect(rpc).not.toHaveBeenCalled();
  });
  it("signed Sandbox callback cannot access known production even when the staging pin is changed to match",async()=>{
    preview();vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL",LIVE_DB);vi.stubEnv("POLAR_SANDBOX_SUPABASE_ORIGIN",LIVE_DB);
    vi.stubEnv("POLAR_PRODUCTION_SUPABASE_ORIGIN","https://bbbbbbbbbbbbbbbbbbbb.supabase.co");
    const {POST}=await import("@/app/api/billing/polar/webhook/route");
    expect((await POST(delivery("order.paid",paidOrder,testSandboxKey))).status).toBe(503);expect(rpc).not.toHaveBeenCalled();
  });
  it.each([
    {url:"http://protected-stage.invalid/api/billing/polar/webhook",headers:{"x-forwarded-proto":"https"}},
    {url:"https://wrong.invalid/api/billing/polar/webhook",headers:{"x-forwarded-host":"protected-stage.invalid"}},
    {headers:{host:null}},
    {headers:{host:"wrong.invalid","x-forwarded-host":"protected-stage.invalid"}},
    {headers:{"x-forwarded-host":"wrong.invalid"}},
    {headers:{"x-forwarded-proto":"http"}},
    {headers:{origin:"https://wrong.invalid"}},
    {headers:{forwarded:"for=127.0.0.1;host=wrong.invalid;proto=https"}},
    {url:STAGE_ORIGIN+"/api/billing/polar/webhook?alternate=1"},
  ])("valid signature cannot bypass rejected transport %j",async(opts)=>{
    preview();const {POST}=await import("@/app/api/billing/polar/webhook/route");
    expect((await POST(delivery("order.paid",paidOrder,testSandboxKey,created,opts as DeliveryOptions))).status).toBe(503);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("authenticates fresh signed Sandbox lifecycle and keeps delivery replay keys identical, independent of hosting marker",async()=>{
    preview();expect(process.env.VERCEL_ENV).toBe("");
    const {POST}=await import("@/app/api/billing/polar/webhook/route");
    const id="sandbox-replayed-order",stamp=Math.floor(Date.now()/1000).toString();
    rpc.mockResolvedValueOnce({data:"applied",error:null}).mockResolvedValueOnce({data:"duplicate",error:null});
    for(let i=0;i<2;i++) expect((await POST(delivery("order.paid",paidOrder,testSandboxKey,created,{id,stamp}))).status).toBe(200);
    expect(rpc.mock.calls[0][1]).toEqual(rpc.mock.calls[1][1]);
    expect(rpc.mock.calls[0][1]).toMatchObject({p_event_id:id,p_order_id:paidOrder.id,p_user_id:userId});
    const timestamp="2030-01-20T10:00:00.000Z";
    for(const [kind,data] of [
      ["subscription.canceled",{...subscription,cancel_at_period_end:true,canceled_at:timestamp}],
      ["subscription.uncanceled",subscription],
      ["subscription.revoked",{...subscription,status:"canceled"}],
    ] as const) {
      expect((await POST(delivery(kind,data,testSandboxKey,timestamp))).status).toBe(200);
      expect(rpc).toHaveBeenLastCalledWith("apply_polar_entitlement",expect.objectContaining({p_event_kind:kind,p_user_id:userId,p_subscription_id:subscription.id,p_occurred_at:timestamp}));
    }
  });
  it.each([{amount:1500},{currency:"ghs"},{recurring_interval:"year"},{recurring_interval_count:2}])("rejects validly signed wrong Sandbox amount/currency/cadence %j",async(over)=>{
    preview();const {POST}=await import("@/app/api/billing/polar/webhook/route");
    expect((await POST(delivery("order.paid",{...paidOrder,subscription:{...subscription,...over}},testSandboxKey))).status).toBe(204);expect(rpc).not.toHaveBeenCalled();
  });
  it("rejects stale signed header, wrong QA or product and missing signing header before RPC",async()=>{
    preview();const {POST}=await import("@/app/api/billing/polar/webhook/route");
    const stale=(Math.floor(Date.now()/1000)-601).toString();
    expect((await POST(delivery("order.paid",paidOrder,testSandboxKey,created,{stamp:stale}))).status).toBe(403);
    expect((await POST(delivery("order.paid",paidOrder,testSandboxKey,created,{headers:{"webhook-signature":null}}))).status).toBe(403);
    const foreign="10000000-0000-4000-8000-000000000099";
    expect((await POST(delivery("order.paid",{...paidOrder,customer:{...customer,external_id:foreign},metadata:{user_id:foreign}},testSandboxKey))).status).toBe(204);
    expect((await POST(delivery("order.paid",{...paidOrder,product_id:"foreign"},testSandboxKey))).status).toBe(204);
    expect(rpc).not.toHaveBeenCalled();
  });
});
