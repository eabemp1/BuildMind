import { beforeEach,afterEach,describe,it,expect,vi } from "vitest";
import * as F from "../billing/paystackFixture";
vi.mock("@/lib/supabase/server",async()=>({createClient:async()=>({auth:{getUser:(await import("../billing/paystackFixture")).getUser}})}));
vi.mock("@/lib/supabase/admin",async()=>({createAdminClient:(await import("../billing/paystackFixture")).admin}));
vi.mock("@/lib/server/rateLimit",()=>({getClientIp:()=>"fixture",rateLimitAsync:async()=>({ok:true})}));
import { POST } from "@/app/api/billing/checkout/route";

beforeEach(F.reset);afterEach(F.cleanup);
const request=(body:Record<string,unknown>={country:"GH",plan:"builder"},headers:Record<string,string>={})=>F.req("/api/billing/checkout",body,headers);
describe("exact committed Paystack checkout",()=>{
  it("rejects unauthenticated user before provider reads",async()=>{
    F.getUser.mockResolvedValue({data:{user:null},error:null});expect((await POST(request())).status).toBe(401);
    expect(F.fetchMock).not.toHaveBeenCalled();expect(F.rpc).not.toHaveBeenCalled();
  });
  it("paused Ghana stays 503 without provider, pricing or receipt writes",async()=>{
    vi.stubEnv("PAYSTACK_PAYMENT_PAUSED","true");
    expect((await POST(request())).status).toBe(503);expect(F.admin).not.toHaveBeenCalled();expect(F.fetchMock).not.toHaveBeenCalled();
  });
  it("international hold unchanged",async()=>{
    expect((await POST(request({country:"US"}))).status).toBe(503);
    expect(F.fetchMock).not.toHaveBeenCalled();expect(F.rpc).not.toHaveBeenCalled();
  });
  it("pins one exact reservation before initialization and uses exact provider plan charge",async()=>{
    const r=await POST(request());expect(r.status).toBe(200);const b=await r.json();
    expect(b).toMatchObject({url:"https://checkout.paystack.com/fixture",amount_minor:44500,currency:"GHS",plan:"builder",tier:"standard"});
    expect(F.rpc).toHaveBeenCalledWith("reserve_paystack_checkout",expect.objectContaining({p_user_id:F.USER,p_email:F.EMAIL,p_reference:b.reference,p_plan_code:"PLN_fixture",p_currency:"GHS",p_amount_minor:44500,p_mode:"live"}));
    const init=F.calls.find(c=>c.path==="/transaction/initialize")!;
    expect(init.body).toMatchObject({email:F.EMAIL,amount:44500,currency:"GHS",plan:"PLN_fixture",channels:["card"],reference:b.reference,callback_url:"https://buildmind.live/upgrade",metadata:{user_id:F.USER,plan:"builder",buildmind_commitment_reference:b.reference}});
    expect(F.rpc.mock.invocationCallOrder[0]).toBeLessThan(F.fetchMock.mock.invocationCallOrder[1]);
  });
  it("does not trust client-supplied plan, price, discount or spoofed geo",async()=>{
    const r=await POST(request({country:"GH",plan:"free",amount:100,founding_member:true,channels:["mobile_money"]},{"x-vercel-ip-country":"GH"}));
    expect(r.status).toBe(200);
    expect(F.rpc.mock.calls[0][1]).toMatchObject({p_amount_minor:44500,p_plan_code:"PLN_fixture"});
    expect(F.calls.find(c=>c.path==="/transaction/initialize")!.body.channels).toEqual(["card"]);
  });
  it("holds mismatching actual provider plan amount rather than price-floor validation",async()=>{
    F.fetchMock.mockResolvedValueOnce(F.response({domain:"live",plan_code:"PLN_fixture",currency:"GHS",interval:"monthly",amount:15000}));
    expect((await POST(request())).status).toBe(503);expect(F.rpc).not.toHaveBeenCalled();expect(F.fetchMock).toHaveBeenCalledOnce();
  });
  it("holds exact plan without verified monthly GHS mode",async()=>{
    F.fetchMock.mockResolvedValueOnce(F.response({domain:"test",plan_code:"PLN_fixture",currency:"GHS",interval:"monthly",amount:44500}));
    expect((await POST(request())).status).toBe(503);expect(F.rpc).not.toHaveBeenCalled();
  });
  it("missing exact provider plan or founding quote never falls back to higher charge",async()=>{
    F.rows.subscriptions=[{user_id:F.USER,is_founding_member:true}];
    expect((await POST(request())).status).toBe(503);expect(F.fetchMock).not.toHaveBeenCalled();
  });
  it("two concurrent attempts only initialize once",async()=>{
    const results=await Promise.all([POST(request()),POST(request())]);expect(results.map(r=>r.status).sort()).toEqual([200,409]);
    expect(F.calls.filter(c=>c.path==="/transaction/initialize")).toHaveLength(1);
  });
  it("ambiguous initializer timeout cannot make a second provider initialize",async()=>{
    F.fetchMock.mockResolvedValueOnce(F.response({domain:"live",plan_code:"PLN_fixture",currency:"GHS",interval:"monthly",amount:44500}))
      .mockRejectedValueOnce(new Error("timeout after send"));
    expect((await POST(request())).status).toBe(503);expect(F.rows.paystack_checkout_commitments).toHaveLength(1);
    expect((await POST(request())).status).toBe(409);
    expect(F.fetchMock.mock.calls.filter(c=>String(c[0]).endsWith("/transaction/initialize"))).toHaveLength(1);
  });
  it.each(["https://evil.invalid/pay","https://checkout.paystack.com/valid"])("holds foreign redirect or mismatched reference %s",async(url)=>{
    F.fetchMock.mockResolvedValueOnce(F.response({domain:"live",plan_code:"PLN_fixture",currency:"GHS",interval:"monthly",amount:44500}))
      .mockResolvedValueOnce(F.response({authorization_url:url,reference:"unexpected"}));
    const r=await POST(request());expect(r.status).toBe(503);expect((await r.json()).url).toBeUndefined();
    expect(F.rows.paystack_checkout_commitments).toHaveLength(1);
  });
  it("missing secret mode config holds without provider request",async()=>{
    vi.stubEnv("PAYSTACK_PROVIDER_MODE","test");expect((await POST(request())).status).toBe(503);expect(F.fetchMock).not.toHaveBeenCalled();
  });
});

describe("actual Test Mode checkout is scoped to isolated staging",()=>{
 it("reserves only the single QA owner on the exact standard test catalog",async()=>{
  F.isolatedPaystackTestEnv();F.fetchMock.mockResolvedValueOnce(F.response({domain:"test",plan_code:"PLN_fixture",currency:"GHS",interval:"monthly",amount:44500})).mockImplementationOnce(async(_input,init)=>{const body=JSON.parse(String(init?.body));return F.response({reference:body.reference,authorization_url:"https://checkout.paystack.com/fixture"});});
  const r=await POST(F.testBrowserRequest("/api/billing/checkout",{country:"GH",amount:1,founding_member:true}));expect(r.status).toBe(200);expect(await r.json()).toMatchObject({test:true,currency:"GHS",amount_minor:44500});
  expect(F.rpc).toHaveBeenCalledWith("reserve_paystack_checkout",expect.objectContaining({p_user_id:F.USER,p_mode:"test",p_amount_minor:44500}));
 });
 it("rejects foreign owner and origin before provider calls or reservation",async()=>{
  F.isolatedPaystackTestEnv();F.getUser.mockResolvedValue({data:{user:{id:F.OTHER,email:"fixture@example.invalid",email_confirmed_at:F.NOW}},error:null});
  expect((await POST(F.testBrowserRequest("/api/billing/checkout",{country:"GH"}))).status).toBe(503);expect(F.admin).not.toHaveBeenCalled();expect(F.fetchMock).not.toHaveBeenCalled();
 });
});
