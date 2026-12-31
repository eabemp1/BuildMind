import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LIVE_ORIGIN, STAGE_ORIGIN, LIVE_TOKEN, STAGE_TOKEN, QA_USER, STAGE_PRODUCT, LIVE_PRODUCT, sandboxIngress, liveIngress } from "./polarIngressFixture";
const mocked = vi.hoisted(() => ({ constructor: vi.fn(), create: vi.fn(), product: vi.fn() }));
vi.mock("@polar-sh/sdk", () => ({
  Polar: class { checkouts = { create: mocked.create }; products = {get: mocked.product}; constructor(options: { server: string; accessToken:string }) { mocked.constructor(options); } },
}));
import { getPolarClient, createPolarCheckout } from "@/lib/billing/polar";
const input={userId:QA_USER,email:"fixture@example.invalid",successUrl:STAGE_ORIGIN+"/upgrade",amountCents:3900,plan:"builder",isFoundingMember:false,priceTier:"standard" as const};
const catalog={id:STAGE_PRODUCT,isArchived:false,isRecurring:true,recurringInterval:"month",recurringIntervalCount:1,prices:[{isArchived:false,amountType:"fixed",priceAmount:3900,priceCurrency:"usd"}]};
beforeEach(()=>{vi.clearAllMocks();mocked.product.mockResolvedValue(catalog);mocked.create.mockResolvedValue({url:"https://sandbox.polar.sh/checkout/fictitious"});liveIngress();});
afterEach(()=>vi.unstubAllEnvs());

it.each([undefined,"production","typo","sandbox"])("legacy Preview alone cannot admit either billing server: %s", value=>{
  vi.stubEnv("VERCEL_ENV","preview");vi.stubEnv("POLAR_SERVER",value??"");
  if(value===undefined) delete process.env.POLAR_SERVER;
  expect(()=>getPolarClient()).toThrow("Polar Sandbox must be explicit");
  expect(mocked.constructor).not.toHaveBeenCalled();
});
it("uses only the dedicated Sandbox organization token and target; never cached live client",()=>{
  const live=getPolarClient();
  sandboxIngress();
  const stage=getPolarClient();
  expect(stage).not.toBe(live);
  expect(mocked.constructor).toHaveBeenLastCalledWith({server:"sandbox",accessToken:STAGE_TOKEN});
  expect(getPolarClient()).toBe(stage);
  liveIngress();expect(getPolarClient()).not.toBe(stage);
  expect(mocked.constructor).toHaveBeenLastCalledWith({server:"production",accessToken:LIVE_TOKEN});
});
it("preserves explicitly verified legacy production cancellation default",()=>{
  delete process.env.POLAR_SERVER;
  expect(getPolarClient()).toBeDefined();
});
it.each([
  ["NEXT_PUBLIC_SUPABASE_URL","https://cccccccccccccccccccc.supabase.co"],
  ["POLAR_ACCESS_TOKEN",LIVE_TOKEN],
  ["POLAR_SANDBOX_ACCESS_TOKEN",""],
  ["POLAR_BUILDER_PRODUCT_ID",LIVE_PRODUCT],
  ["POLAR_SANDBOX_ENABLED","0"],
])("rejects bad Sandbox configuration %s before creating checkout",async(key,value)=>{
  sandboxIngress();vi.stubEnv(key,value);
  await expect(createPolarCheckout(input)).rejects.toThrow();
  expect(mocked.create).not.toHaveBeenCalled();
});
it("requests paid-first exact Sandbox product, owner, and pinned callback without overrides",async()=>{
  sandboxIngress();await createPolarCheckout(input);
  expect(mocked.create).toHaveBeenLastCalledWith(expect.objectContaining({allowTrial:false,allowDiscountCodes:false,products:[STAGE_PRODUCT],externalCustomerId:QA_USER,successUrl:STAGE_ORIGIN+"/upgrade?checkout_id={CHECKOUT_ID}"}));
  expect(mocked.create.mock.lastCall?.[0]).not.toHaveProperty("prices");
  expect(mocked.product).toHaveBeenCalledWith({id:STAGE_PRODUCT});expect(mocked.product.mock.invocationCallOrder[0]).toBeLessThan(mocked.create.mock.invocationCallOrder[0]);
});
it.each([{userId:"foreign"},{successUrl:LIVE_ORIGIN+"/upgrade"},{priceTier:"africa" as const},{isFoundingMember:true},{plan:"free"},{amountCents:100},{priceTier:undefined}])("rejects out-of-scope Sandbox checkout %j",async(over)=>{
  sandboxIngress();await expect(createPolarCheckout({...input,...over})).rejects.toThrow();expect(mocked.create).not.toHaveBeenCalled();
});
it.each(["https://polar.sh/checkout/live","http://sandbox.polar.sh/checkout/test","https://sandbox.polar.sh.evil.invalid/checkout/test","https://user:pass@sandbox.polar.sh/checkout/test","https://sandbox.polar.sh/","https://sandbox.polar.sh/checkout/"])("rejects unexpected SDK checkout URL %s",async(url)=>{
  sandboxIngress();mocked.create.mockResolvedValueOnce({url});await expect(createPolarCheckout(input)).rejects.toThrow("Unverified Sandbox checkout URL");
});
it("live checkout helper remains hard-held even when the future live ingress gate is set",async()=>{
  liveIngress();await expect(createPolarCheckout({...input,successUrl:LIVE_ORIGIN+"/upgrade"})).rejects.toThrow("Live checkout remains held");
  expect(mocked.create).not.toHaveBeenCalled();
});

it.each([
  {...catalog,recurringInterval:"day"},{...catalog,recurringIntervalCount:2},
  {...catalog,prices:[{...catalog.prices[0],priceAmount:1500}]},
  {...catalog,prices:[{...catalog.prices[0],priceCurrency:"ghs"}]},
  {...catalog,prices:[catalog.prices[0],catalog.prices[0]]},
  {...catalog,prices:[{...catalog.prices[0],isArchived:true}]},
  {...catalog,prices:[{...catalog.prices[0],isArchived:undefined}]},
  {...catalog,id:"wrong-product"},
])("rejects ambiguous/cadence/price provider catalog before opening checkout",async product=>{
  sandboxIngress();mocked.product.mockResolvedValueOnce(product);
  await expect(createPolarCheckout(input)).rejects.toThrow("Sandbox catalog price is not verified");
  expect(mocked.create).not.toHaveBeenCalled();
});
