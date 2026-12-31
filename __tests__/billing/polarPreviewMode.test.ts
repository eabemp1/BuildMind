import { afterEach, expect, it, vi } from "vitest";
import { portablePolarEnv, PORTABLE_QA, PORTABLE_SKU, PORTABLE_TOKEN } from "./portablePolarFixture";

const mocked = vi.hoisted(() => ({ server: vi.fn(), token: vi.fn(), product: vi.fn(), create: vi.fn().mockResolvedValue({ url: "https://sandbox.example.invalid/checkout" }) }));
vi.mock("@polar-sh/sdk", () => ({
  Polar: class { checkouts = { create: mocked.create }; products = { get: mocked.product }; constructor(options: { server: string; accessToken: string }) { mocked.server(options.server); mocked.token(options.accessToken); } },
}));

async function client(vercelEnv: string, polarServer?: string, db = "https://staging.example.invalid") {
  vi.resetModules();
  mocked.server.mockClear();
  vi.stubEnv("VERCEL_ENV", vercelEnv);
  vi.stubEnv("POLAR_SERVER", polarServer ?? "");
  if (polarServer === undefined) delete process.env.POLAR_SERVER;
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", db);
  vi.stubEnv("POLAR_SANDBOX_SUPABASE_ORIGIN", "https://staging.example.invalid");
  vi.stubEnv("POLAR_ACCESS_TOKEN", "imaginary-test-token");
  return (await import("@/lib/billing/polar")).getPolarClient;
}
afterEach(() => vi.unstubAllEnvs());

it.each([undefined, "production", "typo"])("keeps Preview away from real billing with POLAR_SERVER=%s", async value => {
  const makeClient = await client("preview", value);
  expect(() => makeClient()).toThrow("Polar Sandbox must be explicit");
  expect(mocked.server).not.toHaveBeenCalled();
});
it("allows explicitly selected Sandbox in Preview", async () => {
  (await client("preview", "sandbox"))();
  expect(mocked.server).toHaveBeenCalledWith("sandbox");
});
it("preserves the production deployment's existing default", async () => {
  (await client("production"))();
  expect(mocked.server).toHaveBeenCalledWith("production");
});

it("rejects sandbox configuration tied to the wrong database", async () => {
  const makeClient = await client("preview", "sandbox", "https://production.example.invalid");
  expect(() => makeClient()).toThrow("Polar Sandbox must be explicit");
  expect(mocked.server).not.toHaveBeenCalled();
});

it("requests a paid-first sandbox checkout and preserves the trial configuration in production", async () => {
  const input = { userId: "user-fixture", email: "fixture@example.invalid",
    successUrl: "https://preview.example.invalid/upgrade", amountCents: 100, plan: "builder", isFoundingMember: false };
  vi.stubEnv("POLAR_BUILDER_PRODUCT_ID", "sandbox-product");
  await client("preview", "sandbox");
  mocked.create.mockClear();
  await (await import("@/lib/billing/polar")).createPolarCheckout(input);
  expect(mocked.create).toHaveBeenLastCalledWith(expect.objectContaining({
    allowTrial: false, products: ["sandbox-product"], externalCustomerId: "user-fixture",
    successUrl: "https://preview.example.invalid/upgrade?checkout_id={CHECKOUT_ID}",
  }));
  await client("production");
  await (await import("@/lib/billing/polar")).createPolarCheckout(input);
  expect(mocked.create.mock.lastCall?.[0]).not.toHaveProperty("allowTrial");
});

const portableInput={userId:PORTABLE_QA,email:"fixture@example.invalid",successUrl:"https://example.invalid/upgrade",amountCents:3900,plan:"builder",isFoundingMember:false,priceTier:"standard" as const};
const catalog={id:PORTABLE_SKU,isArchived:false,isRecurring:true,recurringInterval:"month",recurringIntervalCount:1,prices:[{isArchived:false,amountType:"fixed",priceAmount:3900,priceCurrency:"usd"}]};
it("portable sandbox uses only separate credentials and verifies one monthly $39 catalog price before creating",async()=>{
  vi.resetModules();vi.clearAllMocks();portablePolarEnv();mocked.product.mockResolvedValue(catalog);
  await (await import("@/lib/billing/polar")).createPolarCheckout(portableInput);
  expect(mocked.server).toHaveBeenCalledWith("sandbox");
  expect(mocked.token).toHaveBeenCalledWith(PORTABLE_TOKEN);
  expect(mocked.product).toHaveBeenCalledWith({id:PORTABLE_SKU});
  expect(mocked.product.mock.invocationCallOrder[0]).toBeLessThan(mocked.create.mock.invocationCallOrder[0]);
  expect(mocked.create).toHaveBeenCalledWith(expect.objectContaining({products:[PORTABLE_SKU],allowTrial:false,externalCustomerId:PORTABLE_QA}));
  expect(mocked.create.mock.lastCall?.[0]).not.toHaveProperty("prices");
});
it.each([
  {...catalog,recurringInterval:"day"},
  {...catalog,prices:[{...catalog.prices[0],priceAmount:1500}]},
  {...catalog,prices:[{...catalog.prices[0],priceCurrency:"ghs"}]},
  {...catalog,prices:[catalog.prices[0],catalog.prices[0]]},
  {...catalog,prices:[{...catalog.prices[0],isArchived:true}]},
  {...catalog,id:"wrong-product"},
])("portable sandbox fails before checkout for ambiguous or mismatching provider catalog",async(product)=>{
  vi.resetModules();vi.clearAllMocks();portablePolarEnv();mocked.product.mockResolvedValue(product);
  await expect((await import("@/lib/billing/polar")).createPolarCheckout(portableInput)).rejects.toThrow("Sandbox catalog price is not verified");
  expect(mocked.create).not.toHaveBeenCalled();
});
it("portable sandbox refuses a foreign QA account, URL or founding override before provider requests",async()=>{
  vi.resetModules();vi.clearAllMocks();portablePolarEnv();
  const {createPolarCheckout}=await import("@/lib/billing/polar");
  for(const input of [{...portableInput,userId:"foreign"},{...portableInput,successUrl:"https://evil.invalid/upgrade"},{...portableInput,isFoundingMember:true}])
    await expect(createPolarCheckout(input)).rejects.toThrow("Unqualified Sandbox checkout");
  expect(mocked.product).not.toHaveBeenCalled();expect(mocked.create).not.toHaveBeenCalled();
});
