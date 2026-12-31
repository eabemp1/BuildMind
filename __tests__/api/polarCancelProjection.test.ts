import {readFileSync} from "node:fs";
import {describe,it,expect,vi,beforeEach,afterEach} from "vitest";
describe("shared Polar cancellation preserves signed projector authority",()=>{
 it("verified provider changes are pending unless already projected; never direct writes",()=>{
  const route=readFileSync("app/api/billing/cancel/route.ts","utf8");
  expect(route).toContain("await assertUnchanged()");expect(route).toContain("projectionPending:true");expect(route).toContain("},202)");
  expect(route).not.toMatch(/\.from\("subscriptions"\)\.update|persistUserPlan|billing_subscription_id|scheduleCancellation|modifiedAt\)/);
 });
});

import {portablePolarEnv,renderPolarEnv,renderTestHeaders,PORTABLE_QA,PORTABLE_SKU} from "../billing/portablePolarFixture";
const F=vi.hoisted(()=>({getUser:vi.fn(),snapshot:vi.fn(),get:vi.fn(),update:vi.fn(),paystack:vi.fn()}));
vi.mock("@/lib/supabase/server",()=>({createClient:async()=>({auth:{getUser:F.getUser}})}));
vi.mock("@/lib/billing/server",()=>({getSubscriptionSnapshot:F.snapshot}));
vi.mock("@/lib/billing/polar",()=>({getPolarClient:()=>({subscriptions:{get:F.get,update:F.update}})}));
vi.mock("@/lib/billing/paystackReceipts",()=>({cancelPaystackAccount:F.paystack,uuid:(v:unknown)=>typeof v==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v)}));
import {POST} from "@/app/api/billing/cancel/route";

const SUB="00000000-0000-4000-8000-000000000003", CUSTOMER="00000000-0000-4000-8000-000000000004";
const LISTENER="http://0.0.0.0:10000/api/billing/cancel";
const END=new Date(Date.now()+7*86400000).toISOString();
const sub=(cancelAtPeriodEnd:boolean)=>({id:SUB,customerId:CUSTOMER,customer:{id:CUSTOMER,externalId:PORTABLE_QA},metadata:{user_id:PORTABLE_QA},productId:PORTABLE_SKU,status:"active",cancelAtPeriodEnd,currentPeriodEnd:new Date(END)});
const snapshot=(canceledAt:string|null=null)=>({plan:"builder",status:"active",provider:"polar",providerSubscriptionId:SUB,providerCustomerId:CUSTOMER,periodEnd:END,updatedAt:"2026-01-01T00:00:00.000Z",canceledAt});
function req(mode="cancel",headers:Record<string,string>=renderTestHeaders(true),url=LISTENER){
 return new Request(url,{method:"POST",headers:{"Content-Type":"application/json",...headers},body:JSON.stringify({mode})});
}
beforeEach(()=>{
 vi.resetAllMocks();renderPolarEnv();
 F.getUser.mockResolvedValue({data:{user:{id:PORTABLE_QA,email:"fixture@example.invalid"}},error:null});
 F.snapshot.mockResolvedValue(snapshot());
 F.get.mockResolvedValue(sub(false));F.update.mockResolvedValue({});
});
afterEach(()=>vi.unstubAllEnvs());

describe("portable Render cancellation ingress",()=>{
 it("accepts the pinned HTTPS browser and schedules only the verified QA subscription",async()=>{
  F.get.mockResolvedValueOnce(sub(false)).mockResolvedValueOnce(sub(true));
  const r=await POST(req());expect(r.status).toBe(202);
  expect(await r.json()).toMatchObject({ok:true,mode:"cancel",providerConfirmed:true,projectionPending:true,accessUntil:END});
  expect(F.update).toHaveBeenCalledTimes(1);expect(F.update).toHaveBeenCalledWith({id:SUB,subscriptionUpdate:{cancelAtPeriodEnd:true}});
  expect(F.paystack).not.toHaveBeenCalled();
 });
 it("allows a real QA browser to reverse a recorded cancellation",async()=>{
  F.snapshot.mockResolvedValue(snapshot(new Date().toISOString()));
  F.get.mockResolvedValueOnce(sub(true)).mockResolvedValueOnce(sub(false));
  const r=await POST(req("resume"));expect(r.status).toBe(202);
  expect(await r.json()).toMatchObject({ok:true,mode:"resume",providerConfirmed:true,projectionPending:true});
  expect(F.update).toHaveBeenCalledTimes(1);expect(F.update).toHaveBeenCalledWith({id:SUB,subscriptionUpdate:{cancelAtPeriodEnd:false}});
  expect(F.paystack).not.toHaveBeenCalled();
 });
 it.each([
  {...renderTestHeaders(true),origin:"https://foreign.onrender.com"},
  renderTestHeaders(false),
  {...renderTestHeaders(true),host:"foreign.onrender.com"},
  {...renderTestHeaders(true),"x-forwarded-proto":"http"},
  {...renderTestHeaders(true),"x-forwarded-host":"foreign.onrender.com"},
 ])("rejects missing or forged browser/proxy origin before auth and provider lookup",async(headers)=>{
  const r=await POST(req("cancel",headers));expect(r.status).toBe(403);
  expect(F.getUser).not.toHaveBeenCalled();expect(F.get).not.toHaveBeenCalled();expect(F.update).not.toHaveBeenCalled();expect(F.paystack).not.toHaveBeenCalled();
 });
 it("still rejects a different authenticated user before reaching the provider",async()=>{
  F.getUser.mockResolvedValue({data:{user:{id:"00000000-0000-4000-8000-000000000099"}},error:null});
  expect((await POST(req())).status).toBe(503);expect(F.snapshot).not.toHaveBeenCalled();expect(F.update).not.toHaveBeenCalled();
 });
 it("keeps a direct exact-origin portable request compatible without an Origin header",async()=>{
  portablePolarEnv();
  F.get.mockResolvedValueOnce(sub(false)).mockResolvedValueOnce(sub(true));
  const r=await POST(req("cancel",{},"https://example.invalid/api/billing/cancel"));
  expect(r.status).toBe(202);expect(F.update).toHaveBeenCalledTimes(1);expect(F.paystack).not.toHaveBeenCalled();
 });
 it("keeps invalid direct Sandbox configuration held before canonical/provider lookup",async()=>{
  portablePolarEnv();vi.stubEnv("POLAR_WEBHOOK_SECRET","live-fixture");
  const r=await POST(req("cancel",{},"https://example.invalid/api/billing/cancel"));
  expect(r.status).toBe(503);expect(F.snapshot).not.toHaveBeenCalled();expect(F.update).not.toHaveBeenCalled();expect(F.paystack).not.toHaveBeenCalled();
 });
 it("does not trust Render headers outside the explicitly configured portable Sandbox",async()=>{
  vi.stubEnv("BUILDMIND_POLAR_SANDBOX_MODE","");vi.stubEnv("POLAR_SERVER","production");
  expect((await POST(req())).status).toBe(403);expect(F.getUser).not.toHaveBeenCalled();expect(F.update).not.toHaveBeenCalled();
 });
});
