// Isolated first-stage guard. Runtime receives private env; image contains public values only.
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const publicNames = [
  "NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "NEXT_PUBLIC_APP_URL", "NEXT_PUBLIC_VAPID_PUBLIC_KEY",
  "NEXT_PUBLIC_DISCOVERY_ENABLED", "NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY",
  "NEXT_PUBLIC_POSTHOG_KEY", "NEXT_PUBLIC_POSTHOG_HOST", "NEXT_PUBLIC_SENTRY_DSN",
];
const forbiddenPrivateName = /^(PAYSTACK_|POLAR_|RESEND_|QSTASH_|STRIPE_|VAPID_PRIVATE_KEY$|CRON_SECRET$|OPENAI_API_KEY$|CEREBRAS_API_KEY$|GEMINI_API_KEY$)/;

function getHttpsOrigin(value, name) {
  let url;
  try { url = new URL(value); } catch { throw new Error(name + " is not a valid origin"); }
  if (url.protocol !== "https:" || url.origin !== value || url.port || url.username || url.password)
    throw new Error(name + " must be an HTTPS origin without a trailing slash/port");
  return url;
}

export function capturePublic(env) {
  const values = Object.fromEntries(publicNames.map(name => [name, env[name] ?? ""]));
  const app = getHttpsOrigin(values.NEXT_PUBLIC_APP_URL, "NEXT_PUBLIC_APP_URL");
  getHttpsOrigin(values.NEXT_PUBLIC_SUPABASE_URL, "NEXT_PUBLIC_SUPABASE_URL");
  if (/^(www\.)?buildmind\.live$/i.test(app.hostname))
    throw new Error("Canonical public origin is prohibited in OCI staging");
  const anon = values.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!anon.trim() || anon.startsWith("sb_secret_"))
    throw new Error("NEXT_PUBLIC_SUPABASE_ANON_KEY must be public");
  // Legacy JWT anon keys must not carry a privileged service_role.
  try {
    const claims = JSON.parse(Buffer.from(anon.split(".")[1] ?? "", "base64url").toString());
    if (claims.role && claims.role !== "anon") throw new Error("privileged role");
  } catch (err) {
    if (err.message === "privileged role")
      throw new Error("NEXT_PUBLIC_SUPABASE_ANON_KEY must be an anon key");
  }
  return values;
}

export function verifyRuntime(env, recorded) {
  const actual = capturePublic(env);
  for (const name of publicNames) {
    if (actual[name] !== recorded[name])
      throw new Error(name + " differs from the image build");
  }
  if (env.APP_URL !== actual.NEXT_PUBLIC_APP_URL)
    throw new Error("APP_URL differs from the isolated staging origin");
  for (const name of ["SUPABASE_SERVICE_ROLE_KEY", "GROQ_API_KEY"]) {
    if (!env[name]?.trim()) throw new Error(name + " is required for isolated staging");
  }
  if (env.SUPABASE_SERVICE_ROLE_KEY === actual.NEXT_PUBLIC_SUPABASE_ANON_KEY)
    throw new Error("Supabase service role must not equal anon key");
  for (const name of Object.keys(env)) {
    if (env[name]?.trim() && forbiddenPrivateName.test(name))
      throw new Error(name + " is prohibited in the initial, side-effect-disabled stage");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const marker = "/app/staging-build-public.json";
  try {
    if (process.argv[2] === "--record-public") {
      writeFileSync(marker, JSON.stringify(capturePublic(process.env)));
    } else {
      verifyRuntime(process.env, JSON.parse(readFileSync(marker, "utf8")));
    }
  } catch (err) {
    // Guard error messages contain variable names, never the value.
    console.error("OCI staging guard:", err.message);
    process.exitCode = 1;
  }
}
