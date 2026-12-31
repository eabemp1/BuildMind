import {afterEach,describe,expect,it,vi} from "vitest";
import {portablePolarEnv,PORTABLE_QA,renderPolarEnv,renderTestHeaders,RENDER_TEST_ORIGIN} from "./portablePolarFixture";
import {hasPolarLiveBilling,isPolarSandboxContext,portablePolarSandboxConfig,polarSandboxRequestAllowed,portablePolarRequestOriginAllowed} from "@/lib/billing/polarPreview";
import {providerConfig} from "@/lib/billing/paystackReceipts";
import {paystackPaymentsPaused} from "@/lib/billing/paystackPause";
afterEach(()=>vi.unstubAllEnvs());
describe("portable billing isolation",()=>{
  it("holds the existing Hostless production webhook until a separate live release",()=>{
    vi.stubEnv("BUILDMIND_POLAR_SANDBOX_MODE","");vi.stubEnv("VERCEL_ENV","");vi.stubEnv("POLAR_SERVER","production");vi.stubEnv("POLAR_LIVE_BILLING","1");
    expect(hasPolarLiveBilling()).toBe(false);expect(isPolarSandboxContext()).toBe(false);
  });
  it("does not infer a sandbox from spoofed incoming headers or alias",()=>{
    portablePolarEnv();const r=new Request("https://alias.example.invalid",{headers:{host:"example.invalid","x-forwarded-host":"example.invalid","x-vercel-ip-country":"US"}});
    expect(polarSandboxRequestAllowed(r,PORTABLE_QA)).toBe(false);
  });
  it("prevents any Paystack config (including direct cancel-only) in portable Sandbox",()=>{
    portablePolarEnv();vi.stubEnv("PAYSTACK_PAYMENT_PAUSED","false");
    vi.stubEnv("PAYSTACK_SECRET_KEY","sk_live_fictional");vi.stubEnv("PAYSTACK_PROVIDER_MODE","live");
    expect(portablePolarSandboxConfig()).toBeNull();expect(paystackPaymentsPaused()).toBe(true);
    expect(providerConfig()).toBeNull();expect(providerConfig({cancelOnly:true})).toBeNull();
  });
  it("misconfigured Sandbox does not fall back to a live Polar or Paystack context",()=>{
    portablePolarEnv();vi.stubEnv("BUILDMIND_POLAR_SANDBOX_MODE","wrong");
    expect(isPolarSandboxContext()).toBe(true);expect(hasPolarLiveBilling()).toBe(false);expect(portablePolarSandboxConfig()).toBeNull();
    expect(paystackPaymentsPaused()).toBe(true);
  });
});

describe("Render TLS-terminated portable Sandbox ingress",()=>{
  const listener="http://0.0.0.0:10000/api/billing/checkout";
  const request=(url=listener, headers:Record<string,string>=renderTestHeaders(true))=>new Request(url,{method:"POST",headers});
  it("accepts only the authenticated QA browser on the pinned Render service",()=>{
    renderPolarEnv();
    for (const url of [listener,"https://localhost:10000/api/billing/checkout","http://"+new URL(RENDER_TEST_ORIGIN).hostname+"/api/billing/checkout"])
      expect(polarSandboxRequestAllowed(request(url),PORTABLE_QA)).toBe(true);
    expect(polarSandboxRequestAllowed(request(),"00000000-0000-4000-8000-000000000099")).toBe(false);
    expect(polarSandboxRequestAllowed(request(listener,renderTestHeaders(false)),PORTABLE_QA)).toBe(false);
  });
  it.each([
    ["RENDER","false"],["RENDER_SERVICE_TYPE","worker"],["RENDER_EXTERNAL_URL","https://wrong.onrender.com"],
    ["RENDER_EXTERNAL_HOSTNAME","wrong.onrender.com"],["PORT","10001"],
    ["BUILDMIND_POLAR_SANDBOX_MODE","0"],["POLAR_LIVE_BILLING","1"],
  ])("rejects an incorrectly pinned runtime %s",(key,value)=>{
    renderPolarEnv();vi.stubEnv(key,value);
    expect(polarSandboxRequestAllowed(request(),PORTABLE_QA)).toBe(false);
  });
  it("rejects spoofed aliases, foreign browser origins and conflicting proxy headers",()=>{
    renderPolarEnv();
    for(const headers of [
      {...renderTestHeaders(true),host:"foreign.onrender.com"},
      {...renderTestHeaders(true),"x-forwarded-host":"foreign.onrender.com"},
      {...renderTestHeaders(true),"x-forwarded-proto":"http"},
      {...renderTestHeaders(true),"x-forwarded-proto":"https,http"},
      {...renderTestHeaders(true),origin:"https://foreign.onrender.com"},
    ]) expect(polarSandboxRequestAllowed(request(listener,headers),PORTABLE_QA)).toBe(false);
    expect(polarSandboxRequestAllowed(request("https://foreign.onrender.com/api/billing/checkout"),PORTABLE_QA)).toBe(false);
    expect(polarSandboxRequestAllowed(request("http://0.0.0.0:10001/api/billing/checkout"),PORTABLE_QA)).toBe(false);
  });
  it("allows provider ingress without an Origin header only on the pinned listener",()=>{
    renderPolarEnv();
    expect(portablePolarRequestOriginAllowed(request(listener,renderTestHeaders()),RENDER_TEST_ORIGIN)).toBe(true);
    expect(portablePolarRequestOriginAllowed(request("http://evil.invalid:10000/api/billing/polar/webhook",renderTestHeaders()),RENDER_TEST_ORIGIN)).toBe(false);
  });
});
