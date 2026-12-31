/** Invented values only. All requests are in-process, providers mocked. */
import { vi } from "vitest";
export const LIVE_ORIGIN="https://buildmind.live";
export const STAGE_ORIGIN="https://protected-stage.invalid";
export const LIVE_DB="https://dkzucweuzvutxmilpxbd.supabase.co";
export const STAGE_DB="https://aaaaaaaaaaaaaaaaaaaa.supabase.co";
export const QA_USER="00000000-0000-4000-8000-000000000001";
export const LIVE_PRODUCT="00000000-0000-4000-8000-000000000005";
export const STAGE_PRODUCT="00000000-0000-4000-8000-000000000006";
export const LIVE_TOKEN="polar_oat_fixture_live_not_a_real_token";
export const STAGE_TOKEN="polar_oat_fixture_stage_not_a_real_token";
export const LIVE_SIGNING="whsec_"+Buffer.alloc(32,79).toString("base64");
export const STAGE_SIGNING="whsec_"+Buffer.alloc(32,145).toString("base64");
export function liveIngress(options:{product?:string;enabled?:boolean}={}) {
  vi.stubEnv("VERCEL_ENV","");
  vi.stubEnv("POLAR_SERVER","production");
  vi.stubEnv("POLAR_LIVE_BILLING",options.enabled===false?"0":"1");
  vi.stubEnv("POLAR_LIVE_INGRESS_ENABLED",options.enabled===false?"0":"1");
  vi.stubEnv("POLAR_SANDBOX_ENABLED","0");
  vi.stubEnv("BUILDMIND_POLAR_SANDBOX_MODE","");
  vi.stubEnv("BUILDMIND_POLAR_SANDBOX_ORIGIN","");
  vi.stubEnv("BUILDMIND_POLAR_PRODUCTION_APP_ORIGIN","");
  vi.stubEnv("APP_URL",LIVE_ORIGIN);
  vi.stubEnv("NEXT_PUBLIC_APP_URL",LIVE_ORIGIN);
  vi.stubEnv("POLAR_PRODUCTION_APP_ORIGIN",LIVE_ORIGIN);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL",LIVE_DB);
  vi.stubEnv("POLAR_PRODUCTION_SUPABASE_ORIGIN",LIVE_DB);
  vi.stubEnv("POLAR_BUILDER_PRODUCT_ID",options.product??LIVE_PRODUCT);
  vi.stubEnv("POLAR_AFRICA_PRODUCT_ID","");
  vi.stubEnv("POLAR_ACCESS_TOKEN",LIVE_TOKEN);
  vi.stubEnv("POLAR_WEBHOOK_SECRET",LIVE_SIGNING);
  vi.stubEnv("POLAR_SANDBOX_ACCESS_TOKEN","");
  vi.stubEnv("POLAR_SANDBOX_WEBHOOK_SECRET","");
  vi.stubEnv("POLAR_SANDBOX_BUILDER_PRODUCT_ID","");
  vi.stubEnv("POLAR_SANDBOX_QA_USER_ID","");
  vi.stubEnv("POLAR_SANDBOX_APP_ORIGIN","");
  vi.stubEnv("POLAR_SANDBOX_SUPABASE_ORIGIN","");
}
export function sandboxIngress(options:{qa?:string;product?:string}={}) {
  liveIngress({enabled:false});
  for(const name of ["POLAR_ACCESS_TOKEN","POLAR_WEBHOOK_SECRET","POLAR_BUILDER_PRODUCT_ID","POLAR_AFRICA_PRODUCT_ID","PAYSTACK_SECRET_KEY","PAYSTACK_WEBHOOK_SECRET","PAYSTACK_WEBHOOK_SIGNING_SECRET"]) vi.stubEnv(name,"");
  vi.stubEnv("POLAR_SERVER","sandbox");
  vi.stubEnv("POLAR_SANDBOX_ENABLED","1");
  vi.stubEnv("APP_URL",STAGE_ORIGIN);
  vi.stubEnv("NEXT_PUBLIC_APP_URL",STAGE_ORIGIN);
  vi.stubEnv("POLAR_SANDBOX_APP_ORIGIN",STAGE_ORIGIN);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL",STAGE_DB);
  vi.stubEnv("POLAR_SANDBOX_SUPABASE_ORIGIN",STAGE_DB);
  vi.stubEnv("POLAR_SANDBOX_QA_USER_ID",options.qa??QA_USER);
  vi.stubEnv("POLAR_SANDBOX_BUILDER_PRODUCT_ID",options.product??STAGE_PRODUCT);
  vi.stubEnv("POLAR_SANDBOX_ACCESS_TOKEN",STAGE_TOKEN);
  vi.stubEnv("POLAR_SANDBOX_WEBHOOK_SECRET",STAGE_SIGNING);
}
