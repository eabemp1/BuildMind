// Stop before Next runs if this test branch inherited the wrong environment.
import { Buffer } from "node:buffer";

const ref = "aivqbmgecuwrhwqstnbz";
const matches = (value, role, prefix) => {
  if (!value) return false;
  if (value.startsWith(prefix)) return true; // Project-scoped opaque keys, validated by Supabase.
  try {
    const claim = JSON.parse(Buffer.from(value.split(".")[1], "base64url").toString("utf8"));
    return claim.ref === ref && claim.role === role;
  } catch { return false; }
};

if (process.env.VERCEL_ENV !== "preview" ||
    process.env.VERCEL_GIT_COMMIT_REF !== "pr153-isolated-preview" ||
    process.env.NEXT_PUBLIC_SUPABASE_URL !== `https://${ref}.supabase.co` ||
    !matches(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, "anon", "sb_publishable_") ||
    !matches(process.env.SUPABASE_SERVICE_ROLE_KEY, "service_role", "sb_secret_")) {
  console.error("Isolated PR #153 preview: refusing to build before staging-only configuration.");
  process.exit(1);
}
