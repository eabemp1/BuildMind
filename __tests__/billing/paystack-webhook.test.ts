import { beforeEach,afterEach,describe,it,expect,vi } from "vitest";
import type { NextRequest } from "next/server";
import * as F from "./paystackFixture";
vi.mock("@/lib/supabase/server",async()=>({createClient:async()=>({auth:{getUser:(await import("./paystackFixture")).getUser}})}));
vi.mock("@/lib/supabase/admin",async()=>({createAdminClient:(await import("./paystackFixture")).admin}));
vi.mock("@/lib/billing/server",async()=>{const f=await import("./paystackFixture");return{persistUserPlan:f.persist,resolveUserIdByEmail:vi.fn(),startPaymentGrace:vi.fn(),scheduleCancellation:f.cancel,clearScheduledCancellation:f.resume,getSubscriptionSnapshot:f.getSnapshot};});
vi.mock("@/lib/email",async()=>({sendEmail:(await import("./paystackFixture")).emailMock}));
vi.mock("@/lib/ownerNotify",async()=>({recordOwnerEvent:(await import("./paystackFixture")).notify,maskEmail:()=>"masked"}));
vi.mock("@/lib/server/logger",()=>({logError:vi.fn()}));
import { POST } from "@/app/api/billing/paystack/webhook/route";
import { POST as reconcile } from "@/app/api/billing/reconcile/route";
import { POST as cancel } from "@/app/api/billing/cancel/route";
beforeEach(F.reset);afterEach(F.cleanup);
const charge=(overrides:Record<string,unknown>={})=>F.signed("charge.success",F.transaction(overrides));
const noGrant=()=>{expect(F.rpc).not.toHaveBeenCalled();expect(F.persist).not.toHaveBeenCalled();expect(F.notify).not.toHaveBeenCalled();expect(F.emailMock).not.toHaveBeenCalled();};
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
    expect(F.rpc).toHaveBeenCalledOnce();expect(F.rpc).toHaveBeenCalledWith("apply_paystack_lifecycle",expect.objectContaining({p_kind:"nonrenew",p_subscription_code:"SUB_fixture"}));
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
    expect(r.status).toBe(409);expect(F.fetchMock).not.toHaveBeenCalled();noGrant();
  });
});
