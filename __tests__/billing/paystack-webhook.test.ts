import { beforeEach,afterEach,describe,it,expect,vi } from "vitest";
import type { NextRequest } from "next/server";
import * as F from "./paystackFixture";
vi.mock("@/lib/supabase/server",async()=>({createClient:async()=>({auth:{getUser:(await import("./paystackFixture")).getUser}})}));
vi.mock("@/lib/supabase/admin",async()=>({createAdminClient:(await import("./paystackFixture")).admin}));
vi.mock("@/lib/billing/server",async()=>{const f=await import("./paystackFixture");return{persistUserPlan:f.persist,resolveUserIdByEmail:vi.fn(),startPaymentGrace:vi.fn(),scheduleCancellation:f.cancel,clearScheduledCancellation:f.resume,getSubscriptionSnapshot:f.getSnapshot};});
vi.mock("@/lib/email",async()=>({sendEmail:(await import("./paystackFixture")).emailMock}));
vi.mock("@/lib/ownerNotify",async()=>({recordOwnerEvent:(await import("./paystackFixture")).notify,maskEmail:()=>"masked"}));
vi.mock("@/lib/server/logger",()=>({logError:vi.fn()}));
vi.mock("@/lib/billing/polar",async()=>{const f=await import("./paystackFixture");return{getPolarClient:()=>({subscriptions:{get:f.polarGet,update:f.polarUpdate}})};});
import { POST } from "@/app/api/billing/paystack/webhook/route";
import { POST as reconcile } from "@/app/api/billing/reconcile/route";
import { POST as cancel } from "@/app/api/billing/cancel/route";
beforeEach(F.reset);afterEach(F.cleanup);
const charge=(overrides:Record<string,unknown>={})=>F.signed("charge.success",F.transaction(overrides));
const mutations=()=>F.rpc.mock.calls.filter(([name])=>name!=="claim_paystack_reconcile_batch");
const noGrant=()=>{expect(mutations()).toHaveLength(0);expect(F.persist).not.toHaveBeenCalled();expect(F.notify).not.toHaveBeenCalled();expect(F.emailMock).not.toHaveBeenCalled();};
describe("signed Paystack event integrity",()=>{
  it("invalid signature rejected before DB or provider request",async()=>{
    expect((await POST(F.signed("charge.success",F.transaction(),{"x-paystack-signature":"invalid"}))).status).toBe(401);
    expect(F.fetchMock).not.toHaveBeenCalled();expect(F.admin).not.toHaveBeenCalled();noGrant();
  });
  it("timestamped preferred signature authenticates raw event; invalid preferred cannot fall back to legacy",async()=>{
    F.seedCommitment();expect((await POST(F.modern("charge.success",F.transaction()))).status).toBe(200);
    F.rpc.mockClear();F.fetchMock.mockClear();
    expect((await POST(F.modern("charge.success",F.transaction(),Math.floor(Date.now()/1000),"whsec_wrong"))).status).toBe(401);
    expect((await POST(F.modern("charge.success",F.transaction(),Math.floor(Date.now()/1000)-301))).status).toBe(401);
    expect(F.rpc).not.toHaveBeenCalled();expect(F.fetchMock).not.toHaveBeenCalled();
  });
  it("subscription.create alone never grants or announces a paid customer",async()=>{
    expect((await POST(F.signed("subscription.create",F.subscription()))).status).toBe(200);expect(F.fetchMock).not.toHaveBeenCalled();noGrant();
  });
  it("first failed invoice cannot grant grace or Builder",async()=>{
    const r=await POST(F.signed("invoice.payment_failed",{domain:"live",invoice_code:"INV_first",subscription:{subscription_code:"SUB_fixture"}}));
    expect(r.status).toBe(503);expect(F.fetchMock).not.toHaveBeenCalled();noGrant();
  });
  it("exact signed charge is independently verified and calls atomic receipt once",async()=>{
    F.seedCommitment();expect((await POST(charge())).status).toBe(200);
    expect(F.rpc).toHaveBeenCalledWith("apply_paystack_paid",expect.objectContaining({p_mode:"live",p_amount_minor:44500,p_reference:F.REF,p_transaction_id:"12345",p_subscription_code:"SUB_fixture",p_customer_code:"CUS_fixture",p_period_start:F.NOW,p_period_end:F.END}));
    expect(F.persist).not.toHaveBeenCalled();expect(F.notify).not.toHaveBeenCalled();
  });
  it("signed charge that doesn't match authenticated provider read is retried, not credited",async()=>{
    F.seedCommitment();expect((await POST(charge({amount:15000}))).status).toBe(503);noGrant();
  });
  it("unreserved successful reference does not become a first paid user",async()=>{
    expect((await POST(charge())).status).toBe(503);noGrant();
  });
  it("foreign-provider conflict is held by canonical projector without notification",async()=>{
    F.seedCommitment();F.rpc.mockResolvedValue({data:"legacy_or_other_provider",error:null});
    expect((await POST(charge())).status).toBe(503);expect(F.persist).not.toHaveBeenCalled();expect(F.notify).not.toHaveBeenCalled();
  });
  it("failed atomic projection is retryable, no processed_webhooks claim or paid email",async()=>{
    F.seedCommitment();F.rpc.mockResolvedValueOnce({data:null,error:{message:"db down"}});
    expect((await POST(charge())).status).toBe(503);expect((await POST(charge())).status).toBe(200);
    expect(F.rpc).toHaveBeenCalledTimes(2);expect(F.persist).not.toHaveBeenCalled();expect(F.emailMock).not.toHaveBeenCalled();
  });
  it("old receipt replay uses stored paid period; creation cannot send a second paid notification",async()=>{
    F.seedPaid();F.rpc.mockResolvedValue({data:"duplicate_active",error:null});
    expect((await POST(charge())).status).toBe(200);expect((await POST(F.signed("subscription.create",F.subscription()))).status).toBe(200);
    expect(F.rpc).toHaveBeenCalledOnce();expect(F.rpc.mock.calls[0][1]).toMatchObject({p_period_start:F.NOW,p_period_end:F.END});expect(F.notify).not.toHaveBeenCalled();expect(F.emailMock).not.toHaveBeenCalled();
  });
  it("wrong provider/subscription lifecycle cannot touch current paid or Polar access",async()=>{
    F.seedPaid();const r=await POST(F.signed("subscription.disable",F.subscription({subscription_code:"SUB_other"})));
    expect(r.status).toBe(503);expect(F.fetchMock).not.toHaveBeenCalled();noGrant();
  });
  it("confirmed nonrenew uses exact owned subscription/customer/plan, keeps paid dates via lifecycle RPC",async()=>{
    F.seedPaid();F.fetchMock.mockResolvedValueOnce(F.response(F.subscription({status:"non-renewing"})));
    const r=await POST(F.signed("subscription.not_renew",F.subscription({status:"non-renewing"})));
    expect(r.status).toBe(200);expect(F.rpc).toHaveBeenCalledWith("apply_paystack_lifecycle",expect.objectContaining({p_kind:"nonrenew",p_customer_code:"CUS_fixture",p_subscription_code:"SUB_fixture",p_plan_code:"PLN_fixture"}));expect(F.cancel).not.toHaveBeenCalled();
  });
  it("failed renewal needs matched authoritative failed invoice, not active subscription status",async()=>{
    F.seedPaid();const i={domain:"live",invoice_code:"INV_late",status:"failed",paid:false,period_start:F.END,created_at:F.END,
      subscription:{subscription_code:"SUB_fixture"},customer:{customer_code:"CUS_fixture"}};
    F.fetchMock.mockResolvedValueOnce(F.response(F.subscription({status:"attention",invoices:[i]})));
    expect((await POST(F.signed("invoice.payment_failed",i))).status).toBe(200);
    expect(F.rpc).toHaveBeenCalledWith("apply_paystack_lifecycle",expect.objectContaining({p_kind:"failure",p_due_at:F.END,p_subscription_code:"SUB_fixture"}));
  });
  it("renewal requires exact invoice interval, no charge.success alone time guess",async()=>{
    F.seedPaid();const ref="renewal_fixture",start=F.END,end="2027-02-28T10:00:00.000Z";
    const tx=F.transaction({id:12346,reference:ref,paid_at:start,metadata:{}});
    F.fetchMock.mockResolvedValueOnce(F.response(tx)).mockResolvedValueOnce(F.response(F.subscription()));
    expect((await POST(F.signed("charge.success",tx))).status).toBe(503);noGrant();
    const invoice={domain:"live",invoice_code:"INV_renewal",status:"success",paid:true,paid_at:start,amount:44500,period_start:start,period_end:end,
      subscription:{subscription_code:"SUB_fixture"},customer:{customer_code:"CUS_fixture"},transaction:{reference:ref,status:"success",amount:44500,currency:"GHS"}};
    F.fetchMock.mockResolvedValueOnce(F.response(tx)).mockResolvedValueOnce(F.response(F.subscription()));
    expect((await POST(F.signed("invoice.update",invoice))).status).toBe(200);
    expect(F.rpc).toHaveBeenCalledWith("apply_paystack_paid",expect.objectContaining({p_reference:ref,p_period_start:start,p_period_end:end}));
  });
  it("reversed or malformed provider invoice dates cannot fabricate a paid period",async()=>{
    F.seedPaid();const i={domain:"live",invoice_code:"INV_bad",status:"success",paid:true,paid_at:F.NOW,amount:44500,period_start:F.END,period_end:F.NOW,
      subscription:{subscription_code:"SUB_fixture"},customer:{customer_code:"CUS_fixture"},transaction:{reference:F.REF,status:"success",amount:44500,currency:"GHS"}};
    expect((await POST(F.signed("invoice.update",i))).status).toBe(503);noGrant();
  });
  it.each([15000,44500])("verified final refunds pass exact transaction and processed amount %s, never user metadata",async(amount)=>{
    F.seedPaid();F.fetchMock.mockResolvedValueOnce(F.response({id:99,domain:"live",transaction:12345,status:"processed",currency:"GHS",amount,updatedAt:F.NOW}))
      .mockResolvedValueOnce(F.response(F.transaction()));
    expect((await POST(F.signed("refund.processed",{id:99,domain:"live"}))).status).toBe(200);
    expect(F.rpc).toHaveBeenCalledWith("apply_paystack_adjustment",expect.objectContaining({p_kind:"refund",p_event_id:"99",p_reference:F.REF,p_transaction_id:"12345",p_original_amount_minor:44500,p_amount_minor:amount}));
  });
  it("pending refund has no reversal effect; final accepted dispute is separately exact",async()=>{
    F.seedPaid();expect((await POST(F.signed("refund.pending",{id:99,domain:"live"}))).status).toBe(200);noGrant();
    F.fetchMock.mockResolvedValueOnce(F.response({id:101,domain:"live",status:"resolved",resolution:"merchant-accepted",refund_amount:44500,currency:"GHS",transaction:{id:12345},resolvedAt:F.NOW}))
      .mockResolvedValueOnce(F.response(F.transaction()));
    expect((await POST(F.signed("charge.dispute.resolve",{id:101,domain:"live"}))).status).toBe(200);
    expect(F.rpc).toHaveBeenCalledWith("apply_paystack_adjustment",expect.objectContaining({p_kind:"dispute",p_amount_minor:44500,p_transaction_id:"12345"}));
  });
  it("unrelated signed event and ping yield no database claim",async()=>{
    expect((await POST(F.signed("transfer.success",{id:1}))).status).toBe(200);
    expect((await POST(F.signed("ping",{}))).status).toBe(200);expect(F.admin).not.toHaveBeenCalled();noGrant();
  });
});
describe("canonical Paystack reconciliation and cancellation",()=>{
  const cron=()=>F.req("/api/billing/reconcile",{},{"x-cron-secret":"fixture-cron"}) as NextRequest;
  it("reconcile with no commitments never reads mutable auth metadata or provider",async()=>{
    const r=await reconcile(cron());expect(r.status).toBe(200);expect(await r.json()).toEqual({ok:true,processed:0,held:0});
    expect(F.fetchMock).not.toHaveBeenCalled();noGrant();
  });
  it("reconcile only exact owned pending commitment and same atomic projector",async()=>{
    F.seedCommitment();const r=await reconcile(cron());expect(r.status).toBe(200);
    expect(F.rpc).toHaveBeenCalledWith("apply_paystack_paid",expect.objectContaining({p_expected_user_id:F.USER,p_reference:F.REF}));
  });
  it("nonrenewing authoritative reconcile marks only exact lifecycle, never invents another payment",async()=>{
    F.seedPaid();F.fetchMock.mockResolvedValueOnce(F.response(F.subscription({status:"non-renewing"})));
    expect((await reconcile(cron())).status).toBe(200);
    expect(mutations()).toHaveLength(1);expect(F.rpc).toHaveBeenCalledWith("apply_paystack_lifecycle",expect.objectContaining({p_kind:"nonrenew",p_subscription_code:"SUB_fixture"}));
    expect(F.cancel).not.toHaveBeenCalled();expect(F.persist).not.toHaveBeenCalled();
  });
  it("active subscription without an exact matching paid invoice does not project a renewal",async()=>{
    F.seedPaid();expect((await reconcile(cron())).status).toBe(200);
    expect(F.fetchMock).toHaveBeenCalledOnce();noGrant();
  });
  it("customer cancellation confirms exact subscription, does not use token in editable metadata",async()=>{
    F.seedPaid();F.fetchMock.mockResolvedValueOnce(F.response(F.subscription()))
      .mockResolvedValueOnce(F.response({}))
      .mockResolvedValueOnce(F.response(F.subscription({status:"non-renewing"})));
    const r=await cancel(F.req("/api/billing/cancel",{mode:"cancel"}));
    expect(r.status).toBe(200);expect(F.fetchMock.mock.calls[1][0]).toBe("https://api.paystack.co/subscription/disable");
    expect(JSON.parse(String(F.fetchMock.mock.calls[1][1].body))).toEqual({code:"SUB_fixture",token:"fictional-provider-token"});
    expect(F.rpc).toHaveBeenCalledWith("apply_paystack_lifecycle",expect.objectContaining({p_kind:"nonrenew"}));expect(F.persist).not.toHaveBeenCalled();
  });
  it("unknown legacy cancellation cannot promise no further charge or change local state",async()=>{
    F.getSnapshot.mockResolvedValue(null);const r=await cancel(F.req("/api/billing/cancel",{mode:"cancel"}));
    expect(r.status).toBe(503);expect(F.fetchMock).not.toHaveBeenCalled();noGrant();
  });
  it("legacy Paystack subscription without protected customer identity remains held",async()=>{
    F.getSnapshot.mockResolvedValue({provider:"paystack",providerSubscriptionId:"SUB_fixture",providerCustomerId:null,periodEnd:F.END});
    expect((await cancel(F.req("/api/billing/cancel",{mode:"cancel"}))).status).toBe(503);
    expect(F.fetchMock).not.toHaveBeenCalled();noGrant();
  });
});

describe("provider mutation authorization — canonical identity only",()=>{
  const sub="00000000-0000-4000-8000-000000000100",cust="00000000-0000-4000-8000-000000000101";
  function polar(overrides:Record<string,unknown>={}) {
    vi.stubEnv("POLAR_SERVER","production");vi.stubEnv("POLAR_BUILDER_PRODUCT_ID","product_fixture");vi.stubEnv("VERCEL_ENV","production");vi.stubEnv("POLAR_LIVE_BILLING","1");
    F.getSnapshot.mockResolvedValue({provider:"polar",providerSubscriptionId:sub,providerCustomerId:cust,periodEnd:F.END,updatedAt:F.NOW,canceledAt:null,plan:"builder",status:"active"});
    F.rows.subscriptions=[{user_id:F.USER,provider:"polar",provider_subscription_id:sub,provider_customer_id:cust,current_period_end:F.END,updated_at:F.NOW,canceled_at:null,plan:"builder",status:"active"}];
    const owned={id:sub,customerId:cust,customer:{id:cust,externalId:F.USER},productId:"product_fixture",metadata:{user_id:F.USER},status:"active",cancelAtPeriodEnd:false,currentPeriodEnd:new Date(F.END),...overrides};
    F.polarGet.mockResolvedValue(owned);F.polarUpdate.mockImplementation(async()=>{const changed={...owned,cancelAtPeriodEnd:true};F.polarGet.mockResolvedValue(changed);return changed;});
    return owned;
  }
  it("forged editable metadata cannot select foreign Polar or Paystack ID",async()=>{
    F.getSnapshot.mockResolvedValue(null);
    const r=await cancel(F.req("/api/billing/cancel",{mode:"cancel",provider:"polar",subscription_id:sub}));
    expect(r.status).toBe(503);expect(F.polarGet).not.toHaveBeenCalled();expect(F.polarUpdate).not.toHaveBeenCalled();expect(F.fetchMock).not.toHaveBeenCalled();noGrant();
  });
  it("unknown canonical provider cannot fall through to Paystack or Polar",async()=>{
    F.getSnapshot.mockResolvedValue({provider:"stripe",providerSubscriptionId:"SUB_foreign",providerCustomerId:"CUS_foreign"});
    expect((await cancel(F.req("/api/billing/cancel",{mode:"cancel"}))).status).toBe(503);
    expect(F.fetchMock).not.toHaveBeenCalled();expect(F.polarGet).not.toHaveBeenCalled();noGrant();
  });
  it("pause does not upsert Builder/processing or erase the provider even for signed-in accounts",async()=>{
    for(const snap of [null,{provider:"polar",providerSubscriptionId:sub,providerCustomerId:cust},{provider:"paystack",providerSubscriptionId:"SUB_fixture"}]){
      F.getSnapshot.mockResolvedValue(snap);expect((await cancel(F.req("/api/billing/cancel",{mode:"pause"}))).status).toBe(409);
    }
    expect(F.getSnapshot).not.toHaveBeenCalled();expect(F.polarGet).not.toHaveBeenCalled();expect(F.fetchMock).not.toHaveBeenCalled();noGrant();
  });
  it.each([{customer:{id:cust,externalId:F.OTHER}},{customerId:"foreign"},{id:"foreign"},{productId:"foreign"},{metadata:{user_id:F.OTHER}}])("foreign Polar provider object cannot be mutated %j",async(overrides)=>{
    polar(overrides);expect((await cancel(F.req("/api/billing/cancel",{mode:"cancel"}))).status).toBe(503);
    expect(F.polarGet).toHaveBeenCalledWith({id:sub});expect(F.polarUpdate).not.toHaveBeenCalled();noGrant();
  });
  it("missing canonical customer binding holds before provider API",async()=>{
    polar();F.getSnapshot.mockResolvedValue({provider:"polar",providerSubscriptionId:sub,providerCustomerId:null});
    expect((await cancel(F.req("/api/billing/cancel",{mode:"cancel"}))).status).toBe(503);expect(F.polarGet).not.toHaveBeenCalled();noGrant();
  });
  it("verified existing Polar owner can stop renewal; no local entitlement write",async()=>{
    polar();const r=await cancel(F.req("/api/billing/cancel",{mode:"cancel"}));expect(r.status).toBe(202);expect(await r.json()).toMatchObject({ok:true,accessUntil:F.END,providerConfirmed:true,projectionPending:true});
    expect(F.rows.subscriptions[0]).toMatchObject({plan:"builder",status:"active",current_period_end:F.END,canceled_at:null});
    expect(F.polarUpdate).toHaveBeenCalledWith({id:sub,subscriptionUpdate:{cancelAtPeriodEnd:true}});noGrant();
  });
  it("Polar update that doesn't confirm cancellation reports uncertainty",async()=>{
    const owned=polar();F.polarUpdate.mockResolvedValue(owned);
    expect((await cancel(F.req("/api/billing/cancel",{mode:"cancel"}))).status).toBe(503);noGrant();
  });
  it("already nonrenewing verified Polar owner does not send second update",async()=>{
    polar({cancelAtPeriodEnd:true});expect((await cancel(F.req("/api/billing/cancel",{mode:"cancel"}))).status).toBe(202);expect(F.polarUpdate).not.toHaveBeenCalled();noGrant();
  });
  it("resume only schedules an independently verified still-active paid period; marker only",async()=>{
    const end="2099-01-01T00:00:00.000Z",owned=polar({cancelAtPeriodEnd:true,currentPeriodEnd:new Date(end)});
    F.getSnapshot.mockResolvedValue({provider:"polar",providerSubscriptionId:sub,providerCustomerId:cust,periodEnd:end,updatedAt:F.NOW,canceledAt:F.NOW,plan:"builder",status:"active"});
    Object.assign(F.rows.subscriptions[0],{canceled_at:F.NOW,current_period_end:end});
    F.polarUpdate.mockImplementation(async()=>{F.polarGet.mockResolvedValue({...owned,cancelAtPeriodEnd:false});return {...owned,cancelAtPeriodEnd:false};});
    const r=await cancel(F.req("/api/billing/cancel",{mode:"resume"}));expect(r.status).toBe(202);expect(await r.json()).toMatchObject({providerConfirmed:true,projectionPending:true});
    expect(F.polarUpdate).toHaveBeenCalledWith({id:sub,subscriptionUpdate:{cancelAtPeriodEnd:false}});
    expect(F.rows.subscriptions[0]).toMatchObject({plan:"builder",status:"active",current_period_end:end,canceled_at:F.NOW});noGrant();
  });
  it("does not resume a subscription without protected active paid evidence",async()=>{
    polar();expect((await cancel(F.req("/api/billing/cancel",{mode:"resume"}))).status).toBe(503);expect(F.polarUpdate).not.toHaveBeenCalled();noGrant();
  });
  it("canonical link changes during provider read prevent mutation",async()=>{
    polar();F.getSnapshot.mockResolvedValueOnce({provider:"polar",providerSubscriptionId:sub,providerCustomerId:cust,updatedAt:F.NOW,canceledAt:null});
    F.getSnapshot.mockResolvedValue({provider:"polar",providerSubscriptionId:sub,providerCustomerId:cust,updatedAt:F.END});
    expect((await cancel(F.req("/api/billing/cancel",{mode:"cancel"}))).status).toBe(503);expect(F.polarUpdate).not.toHaveBeenCalled();noGrant();
  });
  it("provider confirmation plus concurrent canonical change reports held, without rewriting marker",async()=>{
    const owned=polar();F.polarUpdate.mockImplementation(async()=>{F.polarGet.mockResolvedValue({...owned,cancelAtPeriodEnd:true});F.rows.subscriptions[0].updated_at=F.END;F.getSnapshot.mockResolvedValue({provider:"polar",providerSubscriptionId:sub,providerCustomerId:cust,updatedAt:F.END,canceledAt:null});return owned;});
    expect((await cancel(F.req("/api/billing/cancel",{mode:"cancel"}))).status).toBe(503);
    expect(F.rows.subscriptions[0].canceled_at).toBeNull();noGrant();
  });
  it("no explicit cancel action cannot trigger provider mutation",async()=>{
    polar();expect((await cancel(F.req("/api/billing/cancel",{}))).status).toBe(400);
    expect(F.polarGet).not.toHaveBeenCalled();noGrant();
  });
  it("unconfirmed Paystack email cannot trigger provider mutation",async()=>{
    F.getUser.mockResolvedValue({data:{user:{id:F.USER,email:F.EMAIL}},error:null});
    expect((await cancel(F.req("/api/billing/cancel",{mode:"cancel"}))).status).toBe(503);expect(F.fetchMock).not.toHaveBeenCalled();noGrant();
  });
  it("Paystack changed canonical link during read blocks disable",async()=>{
    F.seedPaid();F.getSnapshot.mockResolvedValueOnce({provider:"paystack",providerSubscriptionId:"SUB_fixture",providerCustomerId:"CUS_fixture",periodEnd:F.END,updatedAt:F.NOW,canceledAt:null});
    F.getSnapshot.mockResolvedValue({provider:"paystack",providerSubscriptionId:"SUB_fixture",providerCustomerId:"CUS_fixture",updatedAt:F.END});
    expect((await cancel(F.req("/api/billing/cancel",{mode:"cancel"}))).status).toBe(503);expect(F.fetchMock).toHaveBeenCalledTimes(1);noGrant();
  });
});

describe("renewal reversal and fair recovery",()=>{
  it("full processed refund before a bound renewal success passes exact provider customer/subscription/plan/transaction",async()=>{
    F.seedPaid();
    const ref="renewal-ref-before-paid",paid=F.END;
    F.fetchMock.mockResolvedValueOnce(F.response({id:122,domain:"live",transaction:12346,status:"processed",currency:"GHS",amount:44500,updatedAt:paid}))
      .mockResolvedValueOnce(F.response(F.transaction({id:12346,reference:ref,paid_at:paid,metadata:{},status:"reversed"})))
      .mockResolvedValueOnce(F.response(F.subscription()));
    expect((await POST(F.signed("refund.processed",{id:122,domain:"live"}))).status).toBe(200);
    expect(F.rpc).toHaveBeenCalledWith("apply_paystack_adjustment",expect.objectContaining({
      p_reference:ref,p_transaction_id:"12346",p_subscription_code:"SUB_fixture",p_customer_code:"CUS_fixture",p_plan_code:"PLN_fixture",p_customer_email:F.EMAIL,p_amount_minor:44500}));
    expect(F.notify).not.toHaveBeenCalled();
  });
  it("renewal refund without explicit link or matching provider invoice is held, not guessed from customer",async()=>{
    F.seedPaid();
    F.fetchMock.mockResolvedValueOnce(F.response({id:123,domain:"live",transaction:12347,status:"processed",currency:"GHS",amount:44500,updatedAt:F.END}))
      .mockResolvedValueOnce(F.response(F.transaction({id:12347,reference:"another-ref",paid_at:F.END,metadata:{},subscription_code:null,status:"reversed"})))
      .mockResolvedValueOnce(F.response(F.subscription()));
    expect((await POST(F.signed("refund.processed",{id:123,domain:"live"}))).status).toBe(503);noGrant();
  });
  it("provider invoice proves exact renewal adjustment when direct transaction omits subscription link",async()=>{
    F.seedPaid();
    const reference="invoice-linked-ref",end="2027-02-28T10:00:00.000Z";
    const invoice={domain:"live",invoice_code:"INV_refund",status:"success",paid:true,paid_at:F.END,amount:44500,period_start:F.END,period_end:end,
      subscription:{subscription_code:"SUB_fixture"},customer:{customer_code:"CUS_fixture"},transaction:{reference,status:"success",amount:44500,currency:"GHS"}};
    F.fetchMock.mockResolvedValueOnce(F.response({id:124,domain:"live",transaction:12348,status:"processed",currency:"GHS",amount:44500,updatedAt:F.END}))
      .mockResolvedValueOnce(F.response(F.transaction({id:12348,reference,paid_at:F.END,metadata:{},subscription_code:null,status:"reversed"})))
      .mockResolvedValueOnce(F.response(F.subscription({invoices:[invoice]})));
    expect((await POST(F.signed("refund.processed",{id:124,domain:"live"}))).status).toBe(200);
    expect(F.rpc).toHaveBeenCalledWith("apply_paystack_adjustment",expect.objectContaining({p_reference:reference,p_subscription_code:"SUB_fixture"}));
  });
  it("rotates more than eight unresolved commitments so a later owned payment is recovered",async()=>{
    const uid=(n:number)=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
    F.rows.paystack_checkout_commitments=Array.from({length:9},(_,i)=>F.currentCommitment({reference:"bm-"+uid(i+1),user_id:uid(i+20),email:"held"+i+"@example.invalid"}));
    F.rows.paystack_checkout_commitments.push(F.currentCommitment());
    const req=()=>F.req("/api/billing/reconcile",{},{"x-cron-secret":"fixture-cron"}) as NextRequest;
    expect((await reconcile(req())).status).toBe(503);
    expect(mutations()).toHaveLength(0);
    expect((await reconcile(req())).status).toBe(503);
    expect(F.rpc).toHaveBeenCalledWith("apply_paystack_paid",expect.objectContaining({p_reference:F.REF,p_expected_user_id:F.USER}));
    expect(F.rows.paystack_checkout_commitments).toHaveLength(10);
    expect(F.fetchMock.mock.calls.filter(c=>String(c[0]).includes("initialize"))).toHaveLength(0);
  });
  it("rotates more than five older bindings, recovering an exact later renewal",async()=>{
    const uid=(n:number)=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
    const owner=uid(99),reference="later-renewal-ref",end="2027-02-28T10:00:00.000Z";
    F.rows.paystack_checkout_commitments=[F.currentCommitment({user_id:owner,consumed_at:F.NOW})];
    F.rows.paystack_paid_receipts=[F.receipt({user_id:owner})];
    F.rows.paystack_entitlement_bindings=Array.from({length:6},(_,i)=>F.binding({user_id:uid(i+20),subscription_code:"SUB_old"+i,customer_code:"CUS_old"+i,period_end:"2025-01-01T00:00:00Z"}));
    F.rows.paystack_entitlement_bindings.push(F.binding({user_id:owner}));
    const invoice={domain:"live",invoice_code:"INV_later",status:"success",paid:true,paid_at:F.END,amount:44500,period_start:F.END,period_end:end,
      subscription:{subscription_code:"SUB_fixture"},customer:{customer_code:"CUS_fixture"},transaction:{reference,status:"success",amount:44500,currency:"GHS"}};
    F.fetchMock.mockImplementation(async(url:string)=>{
      if(url.endsWith("/subscription/SUB_fixture")) return F.response(F.subscription({invoices:[invoice]}));
      if(url.endsWith("/transaction/verify/"+reference)) return F.response(F.transaction({id:12350,reference,paid_at:F.END,metadata:{}}));
      throw Error("held older subscription");
    });
    const req=()=>F.req("/api/billing/reconcile",{},{"x-cron-secret":"fixture-cron"}) as NextRequest;
    expect((await reconcile(req())).status).toBe(503);expect(mutations()).toHaveLength(0);
    expect((await reconcile(req())).status).toBe(503);
    expect(F.rpc).toHaveBeenCalledWith("apply_paystack_paid",expect.objectContaining({p_reference:reference,p_expected_user_id:owner,p_period_start:F.END,p_period_end:end}));
    expect(F.rows.paystack_entitlement_bindings).toHaveLength(7);
  });
});

describe("portable joint admission signed webhook ingress",()=>{
 it("rejects an alternate host before any signed receipt lookup, even with a valid HMAC",async()=>{
  F.portableJointEnv();F.seedCommitment();const r=await POST(F.signed("charge.success",F.transaction(),{...F.portableHostHeaders(),host:"evil.invalid"}));
  expect(r.status).toBe(503);expect(F.admin).not.toHaveBeenCalled();expect(F.fetchMock).not.toHaveBeenCalled();
 });
 it("keeps signed accepted delivery retryable until Paystack is separately qualified",async()=>{
  F.portableJointEnv();F.seedCommitment();vi.stubEnv("BUILDMIND_PAYSTACK_HOSTLESS_INGRESS_VERIFIED","0");
  expect((await POST(F.signed("charge.success",F.transaction(),F.portableHostHeaders()))).status).toBe(503);expect(F.admin).not.toHaveBeenCalled();expect(F.fetchMock).not.toHaveBeenCalled();
 });
 it("requires valid HMAC even at the exact admitted host",async()=>{
  F.portableJointEnv();F.seedCommitment();expect((await POST(F.signed("charge.success",F.transaction(),{...F.portableHostHeaders(),"x-paystack-signature":"bad"}))).status).toBe(401);
  expect(F.admin).not.toHaveBeenCalled();expect(F.fetchMock).not.toHaveBeenCalled();
 });
 it("projects exact signed receipt once canonical portable ingress and all gates are qualified",async()=>{
  F.portableJointEnv();F.seedCommitment();expect((await POST(F.signed("charge.success",F.transaction(),F.portableHostHeaders()))).status).toBe(200);
  expect(F.rpc).toHaveBeenCalledWith("apply_paystack_paid",expect.objectContaining({p_mode:"live",p_reference:F.REF}));
 });
});

describe("portable reconcile admission",()=>{
 it("rejects foreign Hostless origin even with the valid cron secret",async()=>{
  F.portableJointEnv();const r=await reconcile(F.req("/api/billing/reconcile",{},{...F.portableHostHeaders(),host:"evil.invalid","x-cron-secret":"fixture-cron"}) as NextRequest);
  expect(r.status).toBe(403);expect(F.admin).not.toHaveBeenCalled();expect(F.fetchMock).not.toHaveBeenCalled();
 });
 it("canonical ingress cannot bypass cron authentication or Ghana release gates",async()=>{
  F.portableJointEnv();expect((await reconcile(F.req("/api/billing/reconcile",{},F.portableHostHeaders()) as NextRequest)).status).toBe(401);
  vi.stubEnv("BUILDMIND_PAYSTACK_LIFECYCLE_QUALIFIED","0");expect((await reconcile(F.req("/api/billing/reconcile",{},{...F.portableHostHeaders(),"x-cron-secret":"fixture-cron"}) as NextRequest)).status).toBe(503);
  expect(F.admin).not.toHaveBeenCalled();expect(F.fetchMock).not.toHaveBeenCalled();
 });
});

describe("independent Paystack existing-subscription processing",()=>{
 it.each(["BUILDMIND_PAYSTACK_LIVE_CHECKOUT","POLAR_ACCESS_TOKEN","BUILDMIND_POLAR_PRODUCTION_MODE","BUILDMIND_POLAR_HOSTLESS_INGRESS_VERIFIED"])("retains signed receipt processing if %s changes",async(key)=>{
  F.portableJointEnv();F.seedCommitment();vi.stubEnv(key,"");const signed=F.signed("charge.success",F.transaction(),F.portableHostHeaders());
  const req=new Request("https://localhost:3000/api/billing/paystack/webhook",{method:"POST",body:await signed.text(),headers:signed.headers});
  expect((await POST(req)).status).toBe(200);expect(F.rpc).toHaveBeenCalledWith("apply_paystack_paid",expect.objectContaining({p_mode:"live",p_reference:F.REF}));
 });
 it("explicit emergency pause remains retryable and does not project",async()=>{
  F.portableJointEnv();F.seedCommitment();vi.stubEnv("PAYSTACK_PAYMENT_PAUSED","true");expect((await POST(F.signed("charge.success",F.transaction(),F.portableHostHeaders()))).status).toBe(503);noGrant();expect(F.fetchMock).not.toHaveBeenCalled();
 });
});

describe("Paystack customer renewal cancellation remains available when safe",()=>{
 it.each(["BUILDMIND_PAYSTACK_LIVE_CHECKOUT","POLAR_ACCESS_TOKEN","BUILDMIND_POLAR_PRODUCTION_MODE","BUILDMIND_POLAR_HOSTLESS_INGRESS_VERIFIED","PAYSTACK_PAYMENT_PAUSED"])("retains exact owned cancellation if %s is disabled",async(key)=>{
  F.portableJointEnv();F.seedPaid();vi.stubEnv(key,key==="PAYSTACK_PAYMENT_PAUSED"?"true":"");
  F.fetchMock.mockResolvedValueOnce(F.response(F.subscription())).mockResolvedValueOnce(F.response({})).mockResolvedValueOnce(F.response(F.subscription({status:"non-renewing"})));
  const req=new Request("https://localhost:3000/api/billing/cancel",{method:"POST",body:JSON.stringify({mode:"cancel"}),headers:F.portableHostHeaders(true)});
  expect((await cancel(req)).status).toBe(200);expect(F.fetchMock.mock.calls[1][0]).toBe("https://api.paystack.co/subscription/disable");
  expect(F.rpc).toHaveBeenCalledWith("apply_paystack_lifecycle",expect.objectContaining({p_kind:"nonrenew",p_subscription_code:"SUB_fixture"}));
 });
});

describe("actual Test Mode webhook qualified ingress fixture",()=>{
 it("accepts a correctly signed ping without provider call, grant or notice",async()=>{
  F.isolatedPaystackTestEnv();const signed=F.modern("ping",{});const headers=new Headers(signed.headers);headers.set("host","protected-staging.invalid");
  const r=await POST(new Request(F.TEST_APP+"/api/billing/paystack/webhook",{method:"POST",headers,body:await signed.text()}));expect(r.status).toBe(200);expect(F.fetchMock).not.toHaveBeenCalled();expect(F.admin).not.toHaveBeenCalled();noGrant();
 });
 it("projects exact signed shadow receipt, not a live entitlement",async()=>{
  F.isolatedPaystackTestEnv();F.seedCommitment({mode:"test"});const data=F.transaction({domain:"test"});const signed=F.modern("charge.success",data),headers=new Headers(signed.headers);headers.set("host","protected-staging.invalid");headers.set("x-forwarded-host","protected-staging.invalid");headers.set("x-forwarded-proto","https");
  F.fetchMock.mockResolvedValueOnce(F.response(data)).mockResolvedValueOnce(F.response(F.subscription({domain:"test",customer:{domain:"test",customer_code:"CUS_fixture",email:F.EMAIL},plan:{domain:"test",plan_code:"PLN_fixture",interval:"monthly",amount:44500,currency:"GHS"}})));F.rpc.mockResolvedValue({data:"test_recorded",error:null});
  const r=await POST(new Request("http://127.0.0.1:3000/api/billing/paystack/webhook",{method:"POST",headers,body:await signed.text()}));expect(r.status).toBe(200);expect(F.rpc).toHaveBeenCalledWith("apply_paystack_paid",expect.objectContaining({p_mode:"test",p_reference:F.REF}));expect(F.notify).not.toHaveBeenCalled();expect(F.persist).not.toHaveBeenCalled();
 });
});
