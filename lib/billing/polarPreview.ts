/**
 * Server-only Polar deployment gate. Vercel's old isolated fixture remains
 * supported. A portable Sandbox is a different, explicitly configured mode;
 * never set VERCEL_ENV on another provider to imitate Vercel.
 */
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const clean = (v: string | undefined) => v?.trim() || undefined;
export function httpsOrigin(value: string | undefined): string | null {
  try {
    const url = new URL(value?.trim() ?? "");
    if (url.protocol !== "https:" || url.username || url.password ||
      url.port || url.pathname !== "/" || url.search || url.hash || url.hostname.endsWith(".")) return null;
    return url.origin;
  } catch { return null; }
}

/** Presence of a nonempty flag, even a typo, holds both providers fail-closed. */
export function portablePolarSandboxRequested(): boolean {
  return Boolean(clean(process.env.BUILDMIND_POLAR_SANDBOX_MODE));
}
export function isPolarSandboxContext(): boolean {
  return portablePolarSandboxRequested() || process.env.VERCEL_ENV === "preview" ||
    clean(process.env.POLAR_SERVER) === "sandbox";
}

type PortableSandbox = { origin: string; qaUserId: string; accessToken: string; productId: string; webhookSecret: string };
/** Only the dedicated Sandbox secrets are consumed by the portable fixture. */
export function portablePolarSandboxConfig(): PortableSandbox | null {
  if (process.env.BUILDMIND_POLAR_SANDBOX_MODE !== "1" ||
      clean(process.env.VERCEL_ENV) || clean(process.env.POLAR_SERVER) !== "sandbox" ||
      process.env.POLAR_LIVE_BILLING === "1") return null;
  const origin = httpsOrigin(process.env.BUILDMIND_POLAR_SANDBOX_ORIGIN);
  const productionApp = httpsOrigin(process.env.BUILDMIND_POLAR_PRODUCTION_APP_ORIGIN);
  const database = httpsOrigin(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const stagingDb = httpsOrigin(process.env.POLAR_SANDBOX_SUPABASE_ORIGIN);
  const productionDb = httpsOrigin(process.env.POLAR_PRODUCTION_SUPABASE_ORIGIN);
  const app = httpsOrigin(process.env.APP_URL);
  const publicApp = httpsOrigin(process.env.NEXT_PUBLIC_APP_URL);
  if (!origin || !productionApp || !database || !stagingDb || !productionDb ||
      origin === productionApp || ["https://buildmind.live", "https://www.buildmind.live"].includes(origin) ||
      (!app && !publicApp) || (clean(process.env.APP_URL) && app !== origin) ||
      (clean(process.env.NEXT_PUBLIC_APP_URL) && publicApp !== origin) ||
      database !== stagingDb || database === productionDb) return null;
  const qaUserId = clean(process.env.POLAR_SANDBOX_QA_USER_ID);
  const accessToken = clean(process.env.POLAR_SANDBOX_ACCESS_TOKEN);
  const productId = clean(process.env.POLAR_SANDBOX_BUILDER_PRODUCT_ID);
  const webhookSecret = clean(process.env.POLAR_SANDBOX_WEBHOOK_SECRET);
  // Do not accept a portable staging deployment that also carries live provider credentials.
  if (!qaUserId || !uuid.test(qaUserId) || !accessToken || !productId || !uuid.test(productId) ||
      !webhookSecret?.startsWith("whsec_") || webhookSecret.length < 32 ||
      clean(process.env.POLAR_ACCESS_TOKEN) || clean(process.env.POLAR_WEBHOOK_SECRET) ||
      clean(process.env.POLAR_BUILDER_PRODUCT_ID) || clean(process.env.POLAR_AFRICA_PRODUCT_ID) ||
      clean(process.env.PAYSTACK_SECRET_KEY) || clean(process.env.PAYSTACK_WEBHOOK_SECRET) ||
      clean(process.env.PAYSTACK_WEBHOOK_SIGNING_SECRET)) return null;
  return { origin, qaUserId, accessToken, productId, webhookSecret };
}

/** Legacy Vercel staging remains constrained to its existing database pin. */
export function hasPolarSandboxPreview(): boolean {
  if (portablePolarSandboxRequested()) return portablePolarSandboxConfig() !== null;
  if (process.env.VERCEL_ENV !== "preview" || clean(process.env.POLAR_SERVER) !== "sandbox") return false;
  const actual = httpsOrigin(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const expected = httpsOrigin(process.env.POLAR_SANDBOX_SUPABASE_ORIGIN);
  return Boolean(actual && expected && actual === expected);
}

export function polarSandboxCheckoutOrigin(): string | null {
  if (portablePolarSandboxRequested()) return portablePolarSandboxConfig()?.origin ?? null;
  if (!hasPolarSandboxPreview()) return null;
  const host = clean(process.env.VERCEL_URL) ?? "";
  return /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(host) ? "https://" + host : null;
}
export function polarSandboxRequestAllowed(request: Request, userId: string): boolean {
  const origin = polarSandboxCheckoutOrigin();
  if (!origin || userId !== clean(process.env.POLAR_SANDBOX_QA_USER_ID)) return false;
  try {
    const supplied = request.headers.get("origin");
    return new URL(request.url).origin === origin &&
      (!portablePolarSandboxRequested() || !supplied || supplied === origin);
  } catch { return false; }
}
export function polarSandboxProductId(): string | undefined {
  return portablePolarSandboxRequested() ? portablePolarSandboxConfig()?.productId : clean(process.env.POLAR_BUILDER_PRODUCT_ID);
}

/** Portable production is deliberately not activated by this Sandbox-only change. */
export function hasPolarLiveBilling(): boolean {
  return !isPolarSandboxContext() && process.env.VERCEL_ENV === "production" &&
    clean(process.env.POLAR_SERVER) === "production" && process.env.POLAR_LIVE_BILLING === "1";
}
