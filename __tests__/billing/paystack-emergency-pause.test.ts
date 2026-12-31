import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import crypto from "node:crypto";
import type { NextRequest } from "next/server";

const m = vi.hoisted(() => ({
  getUser: vi.fn(), admin: vi.fn(), from: vi.fn(), getUserById: vi.fn(),
  snapshot: vi.fn(), persist: vi.fn(), resolve: vi.fn(), grace: vi.fn(),
  cancel: vi.fn(), resume: vi.fn(), email: vi.fn(), owner: vi.fn(),
  rateLimit: vi.fn(), fx: vi.fn(), polarGet: vi.fn(), polarUpdate: vi.fn(), fetch: vi.fn(), cancelPaystackAccount: vi.fn(),
}));

vi.mock("next/server", () => ({ NextResponse: { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) } }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { getUser: m.getUser } }) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: m.admin }));
vi.mock("@/lib/billing/server", () => ({
  persistUserPlan: m.persist, resolveUserIdByEmail: m.resolve, scheduleCancellation: m.cancel,
  startPaymentGrace: m.grace, clearScheduledCancellation: m.resume, getSubscriptionSnapshot: m.snapshot,
}));
vi.mock("@/lib/billing/paystackReceipts", async(importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/billing/paystackReceipts")>()), cancelPaystackAccount: m.cancelPaystackAccount }));
vi.mock("@/lib/server/rateLimit", () => ({ getClientIp: () => "fixture", rateLimitAsync: m.rateLimit }));
vi.mock("@/lib/fx", () => ({ usdToPesewas: m.fx }));
vi.mock("@/lib/email", () => ({ sendEmail: m.email }));
vi.mock("@/lib/ownerNotify", () => ({ recordOwnerEvent: m.owner, maskEmail: () => "masked" }));
vi.mock("@/lib/server/logger", () => ({ logError: vi.fn() }));
vi.mock("@/lib/billing/polar", () => ({ getPolarClient: () => ({ subscriptions: { get: m.polarGet, update: m.polarUpdate } }) }));

import { POST as checkout } from "@/app/api/billing/checkout/route";
import { POST as verify } from "@/app/api/billing/paystack/verify/route";
import { POST as webhook } from "@/app/api/billing/paystack/webhook/route";
import { POST as reconcile, GET as reconcileGet } from "@/app/api/billing/reconcile/route";
import { POST as cancellation } from "@/app/api/billing/cancel/route";
import { paystackPaymentsPaused } from "@/lib/billing/paystackPause";

const SECRET = "offline-test-key";
const USER = { id: "00000000-0000-4000-8000-000000000001", email_confirmed_at:"2026-01-01T00:00:00Z", email: "founder@example.invalid" };
const PAID_END = "2099-01-01T00:00:00.000Z";
const priorEnv = process.env.PAYSTACK_PAYMENT_PAUSED;

function req(path: string, body: object={}, headers: Record<string,string>={}) {
  return new Request("https://example.invalid"+path, { method:"POST", body:JSON.stringify(body), headers }) as NextRequest;
}
function signed(event: string, valid=true) {
  const raw=JSON.stringify({ event, data:{ id:1, reference:"fake-ref", customer:{email:USER.email}, metadata:{user_id:USER.id} } });
  return new Request("https://example.invalid/api/billing/paystack/webhook", {method:"POST",body:raw,headers:{"x-paystack-signature":valid?crypto.createHmac("sha512",SECRET).update(raw).digest("hex"):"bad"}});
}
function noBillingEffects() {
  expect(m.persist).not.toHaveBeenCalled(); expect(m.cancel).not.toHaveBeenCalled();
  expect(m.grace).not.toHaveBeenCalled(); expect(m.resume).not.toHaveBeenCalled();
  expect(m.email).not.toHaveBeenCalled(); expect(m.owner).not.toHaveBeenCalled();
  expect(m.polarUpdate).not.toHaveBeenCalled(); expect(m.fetch).not.toHaveBeenCalled();
}
beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.PAYSTACK_PAYMENT_PAUSED;
  vi.stubEnv("PAYSTACK_SECRET_KEY",SECRET);
  vi.stubEnv("PAYSTACK_WEBHOOK_SECRET",SECRET);
  vi.stubEnv("CRON_SECRET","fixture-cron");
  m.getUser.mockResolvedValue({data:{user:USER},error:null});
  m.getUserById.mockResolvedValue({data:{user:{user_metadata:{billing_subscription_token:"fake-token"}}},error:null});
  m.snapshot.mockResolvedValue({provider:"paystack",providerSubscriptionId:"SUB_fixture",providerCustomerId:"CUS_fixture",periodEnd:PAID_END,updatedAt:"2026-01-01T00:00:00Z",canceledAt:null});
  m.rateLimit.mockResolvedValue({ok:true});
  m.admin.mockReturnValue({auth:{admin:{getUserById:m.getUserById}},from:m.from});
  m.from.mockImplementation((table)=>table==="subscriptions"?{select:()=>({eq:()=>({maybeSingle:async()=>({data:{is_founding_member:false}})})})}:{upsert:async()=>({error:null})});
  m.cancelPaystackAccount.mockResolvedValue({accessUntil:PAID_END,periodKnown:true});
  m.cancel.mockResolvedValue({decision:{mode:"until_period_end",accessUntil:PAID_END},alreadyScheduled:false});
  m.resume.mockResolvedValue(true); m.email.mockResolvedValue(true);
  m.fetch.mockResolvedValue(Response.json({status:true}));
  vi.stubGlobal("fetch",m.fetch);
});
afterEach(()=>{
  vi.unstubAllEnvs();vi.unstubAllGlobals();
  if(priorEnv===undefined) delete process.env.PAYSTACK_PAYMENT_PAUSED;
  else process.env.PAYSTACK_PAYMENT_PAUSED=priorEnv;
});

describe("emergency Paystack payment pause", () => {
  it.each(["","true","FALSE","0","oops"])("fails closed for %j",value=>{
    process.env.PAYSTACK_PAYMENT_PAUSED=value;expect(paystackPaymentsPaused()).toBe(true);
  });
  it("pauses by default and only literal false opts out",()=>{
    expect(paystackPaymentsPaused()).toBe(true);
    process.env.PAYSTACK_PAYMENT_PAUSED="false";expect(paystackPaymentsPaused()).toBe(false);
  });
  it.each(["GH","GHANA","gh"])("blocks %s checkout before price lookup, FX or provider",async(country)=>{
    const r=await checkout(req("/api/billing/checkout",{plan:"builder"},{"x-vercel-ip-country":country}));
    expect(r.status).toBe(503);expect(r.headers.get("cache-control")).toBe("no-store");
    const data=await r.json();expect(data.error).toMatch(/Paystack checkout is temporarily paused/);expect(data.url).toBeUndefined();
    expect(m.admin).not.toHaveBeenCalled();expect(m.fx).not.toHaveBeenCalled();noBillingEffects();
  });
  it("blocks Ghana fallback body and does not route to Polar",async()=>{
    const r=await checkout(req("/api/billing/checkout",{plan:"builder",country:"GH"}));
    expect(r.status).toBe(503);expect(m.admin).not.toHaveBeenCalled();noBillingEffects();
  });
  it("leaves the existing international hold unchanged (does not enable or reroute Polar)",async()=>{
    const r=await checkout(req("/api/billing/checkout",{plan:"builder"},{"x-vercel-ip-country":"US"}));
    expect(r.status).toBe(503);expect(await r.json()).toEqual({error:"International checkout is temporarily unavailable."});noBillingEffects();
  });
  it("still rejects anonymous checkout",async()=>{
    m.getUser.mockResolvedValue({data:{user:null},error:null});
    const r=await checkout(req("/api/billing/checkout",{},{"x-vercel-ip-country":"GH"}));
    expect(r.status).toBe(401);noBillingEffects();
  });
  it("defers verify before any auth, admin, rate limit, provider request or paid write",async()=>{
    const r=await verify(req("/api/billing/paystack/verify",{reference:"historic-ref"}));
    expect(r.status).toBe(503);expect(r.headers.get("cache-control")).toBe("no-store");expect((await r.json()).error).toMatch(/do not pay again/i);
    expect(m.getUser).not.toHaveBeenCalled();expect(m.admin).not.toHaveBeenCalled();expect(m.rateLimit).not.toHaveBeenCalled();noBillingEffects();
  });
  it.each(["charge.success","subscription.create","subscription.disable","subscription.not_renew","invoice.payment_failed","invoice.update","refund.processed","charge.dispute.create"])("retries signed %s before claiming or altering access",async(event)=>{
    const r=await webhook(signed(event));expect(r.status).toBe(503);expect((await r.json()).ok).toBe(false);
    expect(m.admin).not.toHaveBeenCalled();expect(m.resolve).not.toHaveBeenCalled();noBillingEffects();
  });
  it("does not return success for invalid signed callback",async()=>{
    const r=await webhook(signed("charge.success",false));expect(r.status).toBe(401);expect(m.admin).not.toHaveBeenCalled();noBillingEffects();
  });
  it.each(["ping","transfer.success"])("acknowledges signed %s with no DB claim or write",async(event)=>{
    const r=await webhook(signed(event));expect(r.status).toBe(200);expect(await r.json()).toEqual({ok:true,ignored:event});expect(m.admin).not.toHaveBeenCalled();noBillingEffects();
  });
  it("keeps cron authorization and pauses POST/GET reconciliation with no DB read/write or Paystack request",async()=>{
    const r=await reconcile(req("/api/billing/reconcile"));expect(r.status).toBe(401);
    const post=await reconcile(req("/api/billing/reconcile",{},{"x-cron-secret":"fixture-cron"}));expect(post.status).toBe(503);expect((await post.json()).ok).toBe(false);
    const get=await reconcileGet(new Request("https://example.invalid/api/billing/reconcile",{headers:{"x-cron-secret":"fixture-cron"}}) as NextRequest);expect(get.status).toBe(503);
    expect(m.admin).not.toHaveBeenCalled();noBillingEffects();
  });
  it("does not re-enable Paystack renewal through the resume endpoint",async()=>{
    const r=await cancellation(req("/api/billing/cancel",{mode:"resume"}));expect(r.status).toBe(503);noBillingEffects();
  });
  it("lets paid customers cancel Paystack renewals through the normal provider-backed route",async()=>{
    const r=await cancellation(req("/api/billing/cancel",{mode:"cancel"}));expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ok:true,accessUntil:PAID_END});
    expect(m.cancelPaystackAccount).toHaveBeenCalledWith(expect.objectContaining({userId:USER.id,email:USER.email,subscriptionCode:"SUB_fixture",periodEnd:PAID_END}));
    expect(m.cancel).not.toHaveBeenCalled();expect(m.persist).not.toHaveBeenCalled();
  });
  it("leaves independently verified Polar cancellation available while reactivation remains unqualified",async()=>{
    const id="00000000-0000-4000-8000-000000000099",customer="00000000-0000-4000-8000-000000000098";
    vi.stubEnv("POLAR_SERVER","production");vi.stubEnv("POLAR_BUILDER_PRODUCT_ID","product_fixture");
    m.snapshot.mockResolvedValue({provider:"polar",providerSubscriptionId:id,providerCustomerId:customer,periodEnd:PAID_END,updatedAt:"2026-01-01T00:00:00Z",canceledAt:null});
    const owned={id,customerId:customer,customer:{id:customer,externalId:USER.id},productId:"product_fixture",metadata:{user_id:USER.id},status:"active",cancelAtPeriodEnd:false};
    m.polarGet.mockResolvedValue(owned);m.polarUpdate.mockImplementation(async()=>{const s={...owned,cancelAtPeriodEnd:true};m.polarGet.mockResolvedValue(s);return s;});
    const q:any={eq:()=>q,select:()=>q,maybeSingle:async()=>({data:{user_id:USER.id},error:null})};
    m.from.mockReturnValue({update:()=>q});
    expect((await cancellation(req("/api/billing/cancel",{mode:"resume"}))).status).toBe(503);
    expect(m.polarUpdate).not.toHaveBeenCalled();expect(m.resume).not.toHaveBeenCalled();
    const response=await cancellation(req("/api/billing/cancel",{mode:"cancel"}));expect(response.status).toBe(202);expect(await response.json()).toMatchObject({providerConfirmed:true,projectionPending:true});
    expect(m.polarGet).toHaveBeenCalledWith({id});
    expect(m.polarUpdate).toHaveBeenCalledWith({id,subscriptionUpdate:{cancelAtPeriodEnd:true}});
    expect(m.fetch).not.toHaveBeenCalled();expect(m.cancel).not.toHaveBeenCalled();
  });
});
