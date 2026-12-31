import { afterEach, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({ server: vi.fn(), create: vi.fn().mockResolvedValue({ url: "https://sandbox.example.invalid/checkout" }) }));
vi.mock("@polar-sh/sdk", () => ({
  Polar: class { checkouts = { create: mocked.create }; constructor(options: { server: string }) { mocked.server(options.server); } },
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
