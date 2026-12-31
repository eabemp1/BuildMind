import { vi } from "vitest";
// Entirely fictional values used only in mocked tests.
export const PORTABLE_QA="00000000-0000-4000-8000-000000000001";
export const PORTABLE_SKU="00000000-0000-4000-8000-000000000002";
export const PORTABLE_TOKEN="synthetic-sandbox-token";
export const PORTABLE_SECRET="whsec_"+Buffer.alloc(32,23).toString("base64");
export function portablePolarEnv(origin="https://example.invalid",user=PORTABLE_QA) {
  const env:Record<string,string>={
    BUILDMIND_POLAR_SANDBOX_MODE:"1", VERCEL_ENV:"", POLAR_SERVER:"sandbox", POLAR_LIVE_BILLING:"0",
    BUILDMIND_POLAR_SANDBOX_ORIGIN:origin, BUILDMIND_POLAR_PRODUCTION_APP_ORIGIN:"https://buildmind.live",
    APP_URL:origin, NEXT_PUBLIC_APP_URL:origin,
    NEXT_PUBLIC_SUPABASE_URL:"https://stage-db.example.invalid",
    POLAR_SANDBOX_SUPABASE_ORIGIN:"https://stage-db.example.invalid",
    POLAR_PRODUCTION_SUPABASE_ORIGIN:"https://prod-db.example.invalid",
    POLAR_SANDBOX_QA_USER_ID:user, POLAR_SANDBOX_ACCESS_TOKEN:PORTABLE_TOKEN,
    POLAR_SANDBOX_BUILDER_PRODUCT_ID:PORTABLE_SKU, POLAR_SANDBOX_WEBHOOK_SECRET:PORTABLE_SECRET,
    POLAR_ACCESS_TOKEN:"", POLAR_WEBHOOK_SECRET:"", POLAR_BUILDER_PRODUCT_ID:"", POLAR_AFRICA_PRODUCT_ID:"",
    PAYSTACK_SECRET_KEY:"", PAYSTACK_WEBHOOK_SECRET:"", PAYSTACK_WEBHOOK_SIGNING_SECRET:"",
  };
  for(const [name,value] of Object.entries(env)) vi.stubEnv(name,value);
}
