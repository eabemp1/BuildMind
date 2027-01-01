import { beforeEach,afterEach,describe,it,expect,vi } from "vitest";
import type { NextRequest } from "next/server";
import * as F from "../billing/paystackFixture";
vi.mock("@/lib/supabase/server",async()=>({createClient:async()=>({auth:{getUser:(await import("../billing/paystackFixture")).getUser}})}));
vi.mock("@/lib/supabase/admin",async()=>({createAdminClient:(await import("../billing/paystackFixture")).admin}));
vi.mock("@/lib/server/rateLimit",()=>({getClientIp:()=>"fixture",rateLimitAsync:async()=>({ok:true})}));
import { POST } from "@/app/api/billing/paystack/verify/route";
beforeEach(F.reset);afterEach(F.cleanup);
const request=(reference=F.REF)=>F.req("/api/billing/paystack/verify",{reference}) as NextRequest;
describe("Paystack browser confirmation uses the same verified paid receipt",()=>{
  it("requires authentication before provider call",async()=>{
    F.getUser.mockResolvedValue({data:{user:null},error:null});expect((await POST(request())).status).toBe(401);
    expect(F.fetchMock).not.toHaveBeenCalled();expect(F.rpc).not.toHaveBeenCalled();
  });
  it("requires owned commitment or receipt, cannot check foreign or unreserved reference",async()=>{
    expect((await POST(request())).status).toBe(403);F.seedCommitment({user_id:F.OTHER});
    expect((await POST(request())).status).toBe(403);expect(F.fetchMock).not.toHaveBeenCalled();expect(F.rpc).not.toHaveBeenCalled();
  });
  it("requires exact provider charge, explicit subscription, verified paid dates and authenticated owner",async()=>{
    F.seedCommitment();const r=await POST(request());expect(r.status).toBe(200);expect(await r.json()).toMatchObject({ok:true,plan:"builder",reference:F.REF});
    expect(F.rpc).toHaveBeenCalledWith("apply_paystack_paid",expect.objectContaining({
      p_mode:"live",p_reference:F.REF,p_transaction_id:"12345",p_expected_user_id:F.USER,p_metadata_user_id:F.USER,p_customer_code:"CUS_fixture",
      p_subscription_code:"SUB_fixture",p_plan_code:"PLN_fixture",p_paid_at:F.NOW,p_period_start:F.NOW,p_period_end:F.END,p_amount_minor:44500,p_currency:"GHS"}));
  });
  it.each([
    {customer:{customer_code:"CUS_fixture"},metadata:{}},
    {metadata:{}}, {metadata:{user_id:F.OTHER,plan:"builder",buildmind_commitment_reference:F.REF}},
    {amount:15000},{currency:"USD"},{domain:"test"},{status:"reversed"},{reference:"foreign"},
    {id:9007199254740992},{id:"18446744073709551616"},{subscription_code:null},{plan_object:{plan_code:"PLN_other"}},
  ])("fails closed for invalid/mismatched transaction %j",async(overrides)=>{
    F.seedCommitment();F.fetchMock.mockResolvedValueOnce(F.response(F.transaction(overrides)));
    expect((await POST(request())).status).not.toBe(200);expect(F.rpc).not.toHaveBeenCalled();
  });
  it("does not invent new period from historical receipt after next-payment-date advances",async()=>{
    F.seedPaid();F.rpc.mockResolvedValue({data:"duplicate",error:null});
    const r=await POST(request());expect(r.status).toBe(409);
    expect(F.fetchMock).toHaveBeenCalledOnce();
    expect(F.rpc.mock.calls[0][1]).toMatchObject({p_period_start:F.NOW,p_period_end:F.END,p_paid_at:F.NOW});
  });
  it("rejects a historical reference that has no pinned initial payment",async()=>{
    expect((await POST(request("old-unreserved-ref"))).status).toBe(403);expect(F.fetchMock).not.toHaveBeenCalled();
  });
  it("duplicate current period does not emit new receipt side effects",async()=>{
    F.seedPaid();F.rpc.mockResolvedValue({data:"duplicate_active",error:null});expect((await POST(request())).status).toBe(200);
    expect(F.rpc).toHaveBeenCalledOnce();expect(F.notify).not.toHaveBeenCalled();
  });
  it("missing migration or interrupted commit yields unavailable not fake Builder",async()=>{
    F.seedCommitment();F.rpc.mockResolvedValue({data:null,error:{message:"missing function"}});
    expect((await POST(request())).status).toBe(503);expect(F.rpc).toHaveBeenCalledOnce();
  });
  it("test-mode receipt is shadow only and never returns Builder",async()=>{
    F.isolatedPaystackTestEnv();
    F.seedCommitment({mode:"test"});F.fetchMock.mockResolvedValueOnce(F.response(F.transaction({domain:"test"})))
      .mockResolvedValueOnce(F.response(F.subscription({domain:"test",customer:{domain:"test",customer_code:"CUS_fixture",email:F.EMAIL},plan:{domain:"test",plan_code:"PLN_fixture",interval:"monthly",amount:44500,currency:"GHS"}})));
    F.rpc.mockResolvedValue({data:"test_recorded",error:null});
    const r=await POST(F.testBrowserRequest("/api/billing/paystack/verify",{reference:F.REF}) as NextRequest);expect(r.status).toBe(200);expect(await r.json()).toMatchObject({ok:true,test:true,plan:"free"});
  });
});

describe("portable joint admission verification",()=>{
 it("rejects foreign browser origin before any receipt lookup or provider call",async()=>{
  F.portableJointEnv();F.seedCommitment();const r=await POST(F.req("/api/billing/paystack/verify",{reference:F.REF},{...F.portableHostHeaders(true),origin:"https://evil.invalid"}) as NextRequest);
  expect(r.status).toBe(403);expect(F.admin).not.toHaveBeenCalled();expect(F.fetchMock).not.toHaveBeenCalled();
 });
 it("requires the independent Ghana gates even with canonical browser origin",async()=>{
  F.portableJointEnv();F.seedCommitment();vi.stubEnv("BUILDMIND_PAYSTACK_LIFECYCLE_QUALIFIED","0");const r=await POST(F.req("/api/billing/paystack/verify",{reference:F.REF},F.portableHostHeaders(true)) as NextRequest);
  expect(r.status).toBe(503);expect(F.admin).not.toHaveBeenCalled();expect(F.fetchMock).not.toHaveBeenCalled();
 });
 it("still confirms only exact owned receipt from the qualified portable production path",async()=>{
  F.portableJointEnv();F.seedCommitment();const r=await POST(F.req("/api/billing/paystack/verify",{reference:F.REF},F.portableHostHeaders(true)) as NextRequest);
  expect(r.status).toBe(200);expect(F.rpc).toHaveBeenCalledWith("apply_paystack_paid",expect.objectContaining({p_expected_user_id:F.USER,p_mode:"live",p_reference:F.REF}));
 });
});

describe("Paystack existing paid commitment survives checkout/provider changes",()=>{
 it.each(["BUILDMIND_PAYSTACK_LIVE_CHECKOUT","POLAR_ACCESS_TOKEN","BUILDMIND_POLAR_PRODUCTION_MODE","BUILDMIND_POLAR_HOSTLESS_INGRESS_VERIFIED"])("does not interrupt owned historical/renewal confirmation if %s is closed",async(key)=>{
  F.portableJointEnv();F.seedCommitment();vi.stubEnv(key,"");const req=new Request("https://localhost:3000/api/billing/paystack/verify",{method:"POST",body:JSON.stringify({reference:F.REF}),headers:F.portableHostHeaders(true)}) as NextRequest;
  expect((await POST(req)).status).toBe(200);expect(F.rpc).toHaveBeenCalledWith("apply_paystack_paid",expect.objectContaining({p_expected_user_id:F.USER,p_mode:"live",p_reference:F.REF}));
 });
});

describe("isolated actual Test Mode admission",()=>{
 it.each([
  ["PAYSTACK_TEST_SUPABASE_ORIGIN",""],["NEXT_PUBLIC_SUPABASE_URL","https://dkzucweuzvutxmilpxbd.supabase.co"],["NEXT_PUBLIC_SUPABASE_URL","https://aivqbmgecuwrhwqstnbz.supabase.co"],["POLAR_ACCESS_TOKEN","fictional-live-token"],["PAYSTACK_SECRET_KEY","sk_live_fictional"],["NEXT_PUBLIC_APP_URL","https://other.invalid"],["BUILDMIND_PAYSTACK_TEST_MODE",""]
 ])("fails before provider or DB when %s is invalid",async(key,value)=>{
  F.isolatedPaystackTestEnv();F.seedCommitment({mode:"test"});vi.stubEnv(key,value);
  expect((await POST(F.testBrowserRequest("/api/billing/paystack/verify",{reference:F.REF}) as NextRequest)).status).toBe(503);
  expect(F.fetchMock).not.toHaveBeenCalled();expect(F.admin).not.toHaveBeenCalled();
 });
 it("rejects a genuinely matching production or Polar-fixture DB even if configured twice",async()=>{
  for(const db of ["https://dkzucweuzvutxmilpxbd.supabase.co","https://aivqbmgecuwrhwqstnbz.supabase.co"]){
   F.isolatedPaystackTestEnv();vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL",db);vi.stubEnv("PAYSTACK_TEST_SUPABASE_ORIGIN",db);
   expect((await POST(F.testBrowserRequest("/api/billing/paystack/verify",{reference:F.REF}) as NextRequest)).status).toBe(503);
   expect(F.fetchMock).not.toHaveBeenCalled();expect(F.admin).not.toHaveBeenCalled();
  }
 });
 it("requires exact browser origin for an isolated Test Mode",async()=>{
  F.isolatedPaystackTestEnv();expect((await POST(F.testBrowserRequest("/api/billing/paystack/verify",{reference:F.REF},{origin:"https://evil.invalid"}) as NextRequest)).status).toBe(403);
  expect(F.fetchMock).not.toHaveBeenCalled();expect(F.admin).not.toHaveBeenCalled();
 });
});

describe("Test Mode tunnel ingress",()=>{
 const testReq=(override:Record<string,string>={},url="http://127.0.0.1:3000/api/billing/paystack/verify")=>new Request(url,{method:"POST",body:JSON.stringify({reference:F.REF}),headers:{host:"protected-staging.invalid","x-forwarded-host":"protected-staging.invalid","x-forwarded-proto":"https",origin:F.TEST_APP,...override}}) as NextRequest;
 it.each([{host:"evil.invalid"},{"x-forwarded-host":"evil.invalid"},{"x-forwarded-proto":"http"},{origin:"https://evil.invalid"}])("rejects mismatched verified tunnel headers %j",async(headers)=>{
  F.isolatedPaystackTestEnv();expect((await POST(testReq(headers))).status).toBe(403);expect(F.fetchMock).not.toHaveBeenCalled();expect(F.admin).not.toHaveBeenCalled();
 });
 it("rejects a different internal port and unverified private listener",async()=>{
  F.isolatedPaystackTestEnv();expect((await POST(testReq({},"http://127.0.0.1:3001/api/billing/paystack/verify"))).status).toBe(403);
  vi.stubEnv("BUILDMIND_PAYSTACK_TEST_INGRESS_VERIFIED","0");expect((await POST(testReq())).status).toBe(403);expect(F.fetchMock).not.toHaveBeenCalled();expect(F.admin).not.toHaveBeenCalled();
 });
 it("verified exact tunnel listener confirms a shadow receipt only",async()=>{
  F.isolatedPaystackTestEnv();F.seedCommitment({mode:"test"});F.fetchMock.mockResolvedValueOnce(F.response(F.transaction({domain:"test"}))).mockResolvedValueOnce(F.response(F.subscription({domain:"test",customer:{domain:"test",customer_code:"CUS_fixture",email:F.EMAIL},plan:{domain:"test",plan_code:"PLN_fixture",interval:"monthly",amount:44500,currency:"GHS"}})));
  F.rpc.mockResolvedValue({data:"test_recorded",error:null});const r=await POST(testReq());expect(r.status).toBe(200);expect(await r.json()).toMatchObject({test:true,plan:"free"});
 });
});
