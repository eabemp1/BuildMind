import assert from "node:assert/strict";
import test from "node:test";
import { capturePublic, verifyRuntime } from "./staging-guard.mjs";

const env = () => ({
  NEXT_PUBLIC_SUPABASE_URL: "https://qa-project.example.invalid",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "sb_publishable_test",
  NEXT_PUBLIC_APP_URL: "https://stage.example.invalid",
  APP_URL: "https://stage.example.invalid",
  NEXT_PUBLIC_DISCOVERY_ENABLED: "0",
  SUPABASE_SERVICE_ROLE_KEY: "fixture-admin",
  GROQ_API_KEY: "fixture-free-qa",
});
test("valid isolated settings match build and runtime", () => {
  const e = env();
  assert.doesNotThrow(() => verifyRuntime(e, capturePublic(e)));
});
test("reject canonical or malformed origins", () => {
  for (const url of ["https://buildmind.live", "https://www.buildmind.live", "https://stage.example.invalid/", "http://stage.example.invalid", "https://stage.example.invalid/path"]) {
    assert.throws(() => capturePublic({...env(), NEXT_PUBLIC_APP_URL: url}));
  }
});
test("reject secret or legacy privileged server key in browser setting", () => {
  const serviceJwt = "x."+Buffer.from(JSON.stringify({role:"service_role"})).toString("base64url")+".x";
  for (const key of ["sb_secret_fixture", serviceJwt]) {
    assert.throws(() => capturePublic({...env(), NEXT_PUBLIC_SUPABASE_ANON_KEY:key}), /must be/);
  }
  const anonJwt = "x."+Buffer.from(JSON.stringify({role:"anon"})).toString("base64url")+".x";
  assert.doesNotThrow(() => capturePublic({...env(), NEXT_PUBLIC_SUPABASE_ANON_KEY:anonJwt}));
});
test("reject runtime mismatch for database, application or feature flag", () => {
  const recorded = capturePublic(env());
  for (const [key,val] of Object.entries({
    NEXT_PUBLIC_SUPABASE_URL:"https://other.example.invalid",
    NEXT_PUBLIC_APP_URL:"https://mismatch.example.invalid",
    APP_URL:"https://buildmind.live",
    NEXT_PUBLIC_DISCOVERY_ENABLED:"1",
  })) assert.throws(() => verifyRuntime({...env(), [key]:val},recorded), /differs/);
});
test("reject missing or browser-equal private key", () => {
  const recorded = capturePublic(env());
  assert.throws(() => verifyRuntime({...env(), SUPABASE_SERVICE_ROLE_KEY:""},recorded));
  assert.throws(() => verifyRuntime({...env(), SUPABASE_SERVICE_ROLE_KEY: env().NEXT_PUBLIC_SUPABASE_ANON_KEY},recorded));
  assert.throws(() => verifyRuntime({...env(), GROQ_API_KEY:""},recorded));
});
test("reject initial-stage side effect credentials", () => {
  const recorded = capturePublic(env());
  for (const key of ["CRON_SECRET", "PAYSTACK_SECRET_KEY", "POLAR_ACCESS_TOKEN","RESEND_API_KEY","QSTASH_TOKEN","VAPID_PRIVATE_KEY","OPENAI_API_KEY"]) {
    assert.throws(() => verifyRuntime({...env(), [key]:"fixture"},recorded), /prohibited/);
  }
});
