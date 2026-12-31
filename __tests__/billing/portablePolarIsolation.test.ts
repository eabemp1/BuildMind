import {afterEach,describe,expect,it,vi} from "vitest";
import {portablePolarEnv,PORTABLE_QA} from "./portablePolarFixture";
import {hasPolarLiveBilling,isPolarSandboxContext,portablePolarSandboxConfig,polarSandboxRequestAllowed} from "@/lib/billing/polarPreview";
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
