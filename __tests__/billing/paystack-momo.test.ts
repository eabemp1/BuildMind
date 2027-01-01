import { beforeEach,afterEach,describe,it,expect,vi } from "vitest";
import type { NextRequest } from "next/server";
import * as F from "./paystackFixture";
vi.mock("@/lib/supabase/server",async()=>({createClient:async()=>({auth:{getUser:(await import("./paystackFixture")).getUser}})}));
vi.mock("@/lib/supabase/admin",async()=>({createAdminClient:(await import("./paystackFixture")).admin}));
vi.mock("@/lib/server/rateLimit",()=>({getClientIp:()=>"fixture",rateLimitAsync:async()=>({ok:true})}));
vi.mock("@/lib/server/logger",()=>({logError:vi.fn()}));
vi.mock("@/lib/billing/polar",()=>({createPolarCheckout:vi.fn()}));
import { hasCurrentPaidPeriod } from "@/lib/server/openaiEntitlement";
import {POST as checkout} from "@/app/api/billing/checkout/route";
import {POST as verify} from "@/app/api/billing/paystack/verify/route";
import {POST as webhook} from "@/app/api/billing/paystack/webhook/route";
const REF="bm-momo-00000000-0000-4000-8000-000000000010";
const seed=(overrides:Record<string,unknown>={})=>F.rows.paystack_momo_commitments=[{...F.currentCommitment(),reference:REF,...overrides}];
const txn=(overrides:Record<string,unknown>={})=>F.transaction({reference:REF,channel:"mobile_money",plan:null,plan_object:{},subscription_code:null,authorization:{channel:"mobile_money",reusable:false},
 metadata:{user_id:F.USER,plan:"builder",payment_kind:"builder_calendar_month_momo",buildmind_commitment_reference:REF},...overrides});
const pay=(body:Record<string,unknown>={},headers=F.portableHostHeaders(true))=>checkout(F.req("/api/billing/checkout",{country:"GH",payment_method:"mobile_money",amount:1,plan:"arbitrary",channels:["card"],...body},headers));
const signed=(body=txn())=>webhook(F.signed("charge.success",body,F.portableHostHeaders()));
const check=()=>verify(F.req("/api/billing/paystack/verify",{reference:REF},F.portableHostHeaders(true)) as NextRequest);
beforeEach(()=>{
 F.reset();F.portableJointEnv();
 for(const k of ["BUILDMIND_PAYSTACK_MOMO_PROCESSING","BUILDMIND_PAYSTACK_MOMO_CHECKOUT","BUILDMIND_PAYSTACK_MOMO_LIFECYCLE_QUALIFIED"])vi.stubEnv(k,"1");
});
afterEach(F.cleanup);
describe("one-time MoMo checkout independently fenced",()=>{
 it.each(["BUILDMIND_PAYSTACK_MOMO_CHECKOUT","BUILDMIND_PAYSTACK_MOMO_PROCESSING","BUILDMIND_PAYSTACK_MOMO_LIFECYCLE_QUALIFIED","BUILDMIND_PAYSTACK_LIVE_PROCESSING"])("holds if %s absent",async(key)=>{
  vi.stubEnv(key,"");expect((await pay()).status).toBe(503);expect(F.fetchMock).not.toHaveBeenCalled();expect(F.rpc).not.toHaveBeenCalled();
 });
 it("never routes MoMo to international or legacy checkout",async()=>{
  expect((await pay({country:"US"})).status).toBe(400);
  vi.stubEnv("BUILDMIND_POLAR_PRODUCTION_MODE","");vi.stubEnv("BUILDMIND_PAYSTACK_PRODUCTION_MODE","");vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL","https://elsewhere.invalid");
  expect((await pay()).status).toBe(503);expect(F.fetchMock).not.toHaveBeenCalled();expect(F.rpc).not.toHaveBeenCalled();
 });
 it("requires verified origin and session",async()=>{
  expect((await pay({}, {...F.portableHostHeaders(true),origin:"https://foreign.invalid"})).status).toBe(503);
  F.getUser.mockResolvedValue({data:{user:null},error:null});expect((await pay()).status).toBe(401);expect(F.fetchMock).not.toHaveBeenCalled();
 });
 it("exact standard price, no plan or auth debit, shared reservation before initialize",async()=>{
  F.rpc.mockResolvedValueOnce({data:"reserved",error:null}).mockResolvedValueOnce({data:"bound",error:null});
  const r=await pay();expect(r.status).toBe(200);expect(await r.json()).toMatchObject({currency:"GHS",amount_minor:44500,payment_method:"mobile_money",period:"calendar_month_utc",recurring:false});
  expect(F.rpc).toHaveBeenCalledWith("reserve_paystack_momo",expect.objectContaining({p_amount_minor:44500,p_mode:"live",p_catalog_plan_code:"PLN_fixture"}));
  expect(F.calls[1].body).toMatchObject({channels:["mobile_money"],currency:"GHS",amount:44500,metadata:{user_id:F.USER,plan:"builder",payment_kind:"builder_calendar_month_momo"}});
  expect(F.calls[1].body).not.toHaveProperty("plan");expect(F.calls[1].body).not.toHaveProperty("invoice_limit");expect(F.calls[1].body).not.toHaveProperty("authorization_code");
  expect(F.rpc.mock.invocationCallOrder[0]).toBeLessThan(F.fetchMock.mock.invocationCallOrder[1]);
 });
 it("card checkout stays closed independently, MoMo can be qualified separately",async()=>{
  vi.stubEnv("BUILDMIND_PAYSTACK_LIVE_CHECKOUT","0");F.rpc.mockResolvedValueOnce({data:"reserved",error:null}).mockResolvedValueOnce({data:"bound",error:null});
  expect((await pay()).status).toBe(200);
  expect((await checkout(F.req("/api/billing/checkout",{country:"GH"},F.portableHostHeaders(true)))).status).toBe(503);
 });
 it("resumes only the identical bound reference and price, without provider calls",async()=>{
  seed({hosted_url:"https://checkout.paystack.com/fixture"});
  const r=await pay();expect(await r.json()).toMatchObject({existing:true,reference:REF,amount_minor:44500,url:"https://checkout.paystack.com/fixture",recurring:false});
  expect(F.fetchMock).not.toHaveBeenCalled();expect(F.rpc).not.toHaveBeenCalled();
 });
 it("ambiguous unbound reference remains held and displays owned support reference",async()=>{
  seed({hosted_url:null});const r=await pay();expect(r.status).toBe(409);expect(await r.json()).toMatchObject({hold:true,reference:REF});
  expect(F.fetchMock).not.toHaveBeenCalled();expect(F.rpc).not.toHaveBeenCalled();
 });
 it("never exposes an unbound hosted URL, never initializes twice",async()=>{
  F.rpc.mockResolvedValueOnce({data:"reserved",error:null}).mockResolvedValueOnce({data:null,error:{message:"fixture bind failed"}});
  const r=await pay();expect(r.status).toBe(409);expect(await r.json()).not.toHaveProperty("url");
  expect(F.calls.map(c=>c.path)).toEqual(["/plan/PLN_fixture","/transaction/initialize"]);
 });
 it("reservation failure holds without initialize, no retry",async()=>{
  F.rpc.mockResolvedValueOnce({data:"existing_attempt",error:null});expect((await pay()).status).toBe(409);expect(F.calls.map(c=>c.path)).toEqual(["/plan/PLN_fixture"]);
 });
 it("catalog mismatch holds before reservation",async()=>{
  F.fetchMock.mockResolvedValueOnce(F.response({domain:"live",plan_code:"PLN_fixture",currency:"GHS",interval:"monthly",amount:1}));
  expect((await pay()).status).toBe(503);expect(F.rpc).not.toHaveBeenCalled();
 });
});
describe("signed one-time receipt and callback read",()=>{
 it("browser callback cannot grant or call provider, even with authentic paid transaction",async()=>{
  seed();expect((await check()).status).toBe(503);expect(F.rpc).not.toHaveBeenCalled();expect(F.fetchMock).not.toHaveBeenCalled();
  seed({user_id:F.OTHER});expect((await check()).status).toBe(403);
 });
 it("rejects unsigned, ancient/unconfirmed provider event and no payment grant",async()=>{
  seed();const bad=F.signed("charge.success",txn(),{...F.portableHostHeaders(),"x-paystack-signature":"bad"});
  expect((await webhook(bad)).status).toBe(401);expect(F.fetchMock).not.toHaveBeenCalled();expect(F.rpc).not.toHaveBeenCalled();
  F.fetchMock.mockResolvedValueOnce(F.response(txn({status:"pending"})));
  expect((await signed()).status).toBe(503);expect(F.rpc).not.toHaveBeenCalled();
 });
 it.each([{channel:"card"},{plan:"PLN_bad"},{subscription_code:"SUB_bad"},{currency:"USD"},{amount:1},{id:9007199254740992},{domain:"test"},{status:"pending"},{metadata:{}},{authorization:{reusable:true}}])("rejects mismatched provider evidence %j",async(patch)=>{
  seed();F.fetchMock.mockResolvedValueOnce(F.response(txn(patch)));
  expect((await signed()).status).toBe(503);expect(F.rpc).not.toHaveBeenCalled();
 });
 it("exact signed and verified charge reaches only separate native projector; closed checkout still processes",async()=>{
  vi.stubEnv("BUILDMIND_PAYSTACK_MOMO_CHECKOUT","0");seed();F.fetchMock.mockResolvedValueOnce(F.response(txn()));
  expect((await signed()).status).toBe(200);
  expect(F.rpc).toHaveBeenCalledOnce();expect(F.rpc).toHaveBeenCalledWith("apply_paystack_momo_event",expect.objectContaining({p_kind:"charge",p_reference:REF,p_transaction_id:"12345",p_metadata_user_id:F.USER,p_amount_minor:44500,p_paid_at:F.NOW}));
 });
 it("existing exact committed period is read only and expired or revoked access is not reported",async()=>{
  seed();const start=new Date(Date.now()-1000).toISOString(),end=new Date(Date.now()+86400000).toISOString();
  F.rows.paystack_momo_receipts=[{mode:"live",reference:REF,user_id:F.USER,amount_minor:44500,customer_code:"CUS_fixture",paid_at:start,period_end:end}];
  F.rows.subscriptions=[{user_id:F.USER,plan:"builder",status:"active",provider:"paystack_momo",provider_subscription_id:null,provider_reference:REF,provider_customer_id:"CUS_fixture",current_period_start:start,current_period_end:end}];
  const r=await check();expect(r.status).toBe(200);expect(await r.json()).toMatchObject({plan:"builder"});
  F.rows.paystack_momo_receipts[0].revoked_at=start;
  expect((await check()).status).toBe(409);expect(F.rpc).not.toHaveBeenCalled();expect(F.fetchMock).not.toHaveBeenCalled();
 });
 it("processed refund verifies provider adjustment and exact transaction then uses MoMo projector only",async()=>{
  seed();
  F.fetchMock.mockResolvedValueOnce(F.response({id:77,domain:"live",transaction:12345,amount:44500,currency:"GHS",status:"processed",updatedAt:F.NOW}))
    .mockResolvedValueOnce(F.response(txn({status:"reversed"})));
  expect((await webhook(F.signed("refund.processed",{id:77,domain:"live"},F.portableHostHeaders()))).status).toBe(200);
  expect(F.rpc).toHaveBeenCalledOnce();expect(F.rpc).toHaveBeenCalledWith("apply_paystack_momo_event",expect.objectContaining({p_kind:"refund",p_adjusted_minor:44500,p_event_id:"77",p_reference:REF}));
 });
 it("pending refund does not project or consume receipt",async()=>{
  seed();F.fetchMock.mockResolvedValueOnce(F.response({id:77,domain:"live",transaction:12345,amount:44500,currency:"GHS",status:"pending",updatedAt:F.NOW}));
  expect((await webhook(F.signed("refund.processed",{id:77,domain:"live"},F.portableHostHeaders()))).status).toBe(503);expect(F.rpc).not.toHaveBeenCalled();
 });
});

describe("one-time access isolation",()=>{
 it("only the explicitly enabled, pinned Test Mode account can start a fake MoMo checkout",async()=>{
  F.isolatedPaystackTestEnv();vi.stubEnv("BUILDMIND_PAYSTACK_MOMO_TEST","0");
  const req=()=>F.testBrowserRequest("/api/billing/checkout",{country:"GH",payment_method:"mobile_money"});
  expect((await checkout(req())).status).toBe(503);expect(F.fetchMock).not.toHaveBeenCalled();
  vi.stubEnv("BUILDMIND_PAYSTACK_MOMO_TEST","1");F.rpc.mockResolvedValueOnce({data:"reserved",error:null}).mockResolvedValueOnce({data:"bound",error:null});
  F.fetchMock.mockResolvedValueOnce(F.response({domain:"test",plan_code:"PLN_fixture",currency:"GHS",interval:"monthly",amount:44500}));
  const r=await checkout(req());expect(r.status).toBe(200);expect(await r.json()).toMatchObject({test:true,recurring:false,payment_method:"mobile_money"});
  expect(F.rpc).toHaveBeenCalledWith("reserve_paystack_momo",expect.objectContaining({p_mode:"test",p_user_id:F.USER}));
  F.getUser.mockResolvedValue({data:{user:{id:F.OTHER,email:F.EMAIL,email_confirmed_at:F.NOW}},error:null});expect((await checkout(req())).status).toBe(503);
 });
 it("shadow receipt callback never reports live Builder",async()=>{
  F.isolatedPaystackTestEnv();vi.stubEnv("BUILDMIND_PAYSTACK_MOMO_TEST","1");seed({mode:"test"});
  F.rows.paystack_momo_receipts=[{mode:"test",reference:REF,user_id:F.USER,amount_minor:44500,customer_code:"CUS_fixture",paid_at:F.NOW,period_end:new Date(Date.now()+86400000).toISOString()}];
  const r=await verify(F.testBrowserRequest("/api/billing/paystack/verify",{reference:REF}) as NextRequest);expect(await r.json()).toMatchObject({ok:true,test:true,plan:"free"});
  expect(F.rpc).not.toHaveBeenCalled();expect(F.fetchMock).not.toHaveBeenCalled();
 });
 it("paid model admission respects exact current provider-backed dates, expiry/reversal closed",()=>{
  const row={plan:"builder",status:"active",provider:"paystack_momo",provider_reference:REF,current_period_start:"2026-12-01T00:00:00Z",current_period_end:"2027-01-01T00:00:00Z"};
  expect(hasCurrentPaidPeriod(row,Date.parse("2026-12-30T00:00:00Z"))).toBe(true);
  expect(hasCurrentPaidPeriod(row,Date.parse("2027-01-01T00:00:00Z"))).toBe(false);
  expect(hasCurrentPaidPeriod({...row,plan:"free"},Date.parse("2026-12-30T00:00:00Z"))).toBe(false);
 });
});
