/** Polar billing ingress is explicit and portable. No Vercel or forwarded
 * header grants access. A request must independently match the configured
 * origin and direct Host; forwarded values are checked only to reject conflicts.
 * This is not proof of edge TLS: the actual staging ingress must be verified
 * before activation. Webhooks separately require Standard Webhooks signatures. */
const CURRENT_PRODUCTION_APP_ORIGIN = "https://buildmind.live";
const CURRENT_PRODUCTION_HOSTLESS_ORIGIN = "https://buildmind-preview.hostless.app";
const CURRENT_PRODUCTION_DB_ORIGIN = "https://dkzucweuzvutxmilpxbd.supabase.co";
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
type Sandbox = { appOrigin: string; qaUserId: string; productId: string };
type Live = { appOrigin: string; productId: string; africaProductId: string | null };

function canonicalHttpsOrigin(value: string | undefined): string | null {
  const raw=value?.trim()??"";
  try {
    const u=new URL(raw);
    // Reject odd URL spellings, credentials, paths, ports, encoded hosts,
    // fragments, IP/localhost aliases and noncanonical origins.
    if(u.protocol!=="https:" || u.username || u.password || u.port ||
      u.pathname!=="/" || u.search || u.hash ||
      !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z](?:[a-z0-9-]*[a-z0-9])?$/.test(u.hostname) ||
      (raw!==u.origin && raw!==u.origin+"/")) return null;
    return u.origin;
  } catch { return null; }
}
function managedSupabaseOrigin(value: string | undefined): string | null {
  const raw=value?.trim()??"";
  if(!/^https:\/\/[a-z0-9]{20}\.supabase\.co\/?$/.test(raw)) return null;
  return raw.replace(/\/$/,"");
}
function configuredAppMatches(origin: string): boolean {
  const server=process.env.APP_URL?.trim(), browser=process.env.NEXT_PUBLIC_APP_URL?.trim();
  return !!(server||browser) &&
    (!server||canonicalHttpsOrigin(server)===origin) &&
    (!browser||canonicalHttpsOrigin(browser)===origin);
}
function isProductionApp(origin: string): boolean {
  const host=new URL(origin).hostname;
  return origin===CURRENT_PRODUCTION_APP_ORIGIN || origin===CURRENT_PRODUCTION_HOSTLESS_ORIGIN ||
    host==="www.buildmind.live" ||
    (host.endsWith(".buildmind.live") && !host.startsWith("staging."));
}
function isKnownProductionDb(origin: string): boolean {
  return origin===CURRENT_PRODUCTION_DB_ORIGIN;
}
function sandboxToken(): string | null {
  const token=process.env.POLAR_SANDBOX_ACCESS_TOKEN?.trim()??"";
  const live=process.env.POLAR_ACCESS_TOKEN?.trim();
  return /^polar_oat_[A-Za-z0-9_]{16,}$/.test(token)&&token!==live?token:null;
}
function sandboxSigningSecret(): string | null {
  const secret=process.env.POLAR_SANDBOX_WEBHOOK_SECRET?.trim()??"";
  return secret.length>=32&&/^whsec_[A-Za-z0-9+/=_-]+$/.test(secret)&&secret!==process.env.POLAR_WEBHOOK_SECRET?.trim()?secret:null;
}

/** Negative fence: an attempted sandbox deployment (even malformed) never
 * falls through to live Polar or Paystack. Preview is only a deny signal. */
export function polarSandboxRequested(): boolean {
  const enabled=process.env.POLAR_SANDBOX_ENABLED?.trim();
  const server=process.env.POLAR_SERVER?.trim();
  const portable=process.env.BUILDMIND_POLAR_SANDBOX_MODE?.trim();
  return (!!server&&server!=="production") ||
    (enabled!==undefined && enabled!=="" && enabled!=="0") ||
    (portable!==undefined && portable!=="" && portable!=="0") ||
    !!process.env.BUILDMIND_POLAR_SANDBOX_ORIGIN?.trim() ||
    !!process.env.POLAR_SANDBOX_APP_ORIGIN?.trim() ||
    !!process.env.POLAR_SANDBOX_ACCESS_TOKEN?.trim() ||
    process.env.VERCEL_ENV==="preview";
}
function agreedSandboxOrigin(primary:string|undefined,alternate:string|undefined):string|null {
  const a=primary?.trim(),b=alternate?.trim();
  const first=a?canonicalHttpsOrigin(a):null,second=b?canonicalHttpsOrigin(b):null;
  if((a&&!first)||(b&&!second)||(first&&second&&first!==second)) return null;
  return first??second;
}
export function polarSandboxConfig(): Sandbox | null {
  // Both historical explicit configuration vocabularies are accepted only
  // when all supplied values agree; never fall back to a contradictory pin.
  const flags=[process.env.POLAR_SANDBOX_ENABLED,process.env.BUILDMIND_POLAR_SANDBOX_MODE].map(x=>x?.trim()).filter(Boolean);
  if(!flags.length||flags.some(x=>x!=="1")||process.env.POLAR_SERVER?.trim()!=="sandbox") return null;
  // Both money-in and callbacks must be available in the same isolated test
  // configuration, not a mixed deployment with an active live admission gate.
  if([process.env.POLAR_LIVE_BILLING,process.env.POLAR_LIVE_INGRESS_ENABLED].some(x=>x?.trim()&&x.trim()!=="0")) return null;
  // Explicitly fail closed if production provider credentials/products were
  // copied into staging. Dedicated Sandbox token is the only accepted token.
  if(["POLAR_ACCESS_TOKEN","POLAR_WEBHOOK_SECRET","POLAR_BUILDER_PRODUCT_ID","POLAR_AFRICA_PRODUCT_ID",
      "PAYSTACK_SECRET_KEY","PAYSTACK_WEBHOOK_SECRET","PAYSTACK_WEBHOOK_SIGNING_SECRET"].some(k=>process.env[k]?.trim())) return null;
  const app=agreedSandboxOrigin(process.env.POLAR_SANDBOX_APP_ORIGIN,process.env.BUILDMIND_POLAR_SANDBOX_ORIGIN);
  const prodApp=agreedSandboxOrigin(process.env.POLAR_PRODUCTION_APP_ORIGIN,process.env.BUILDMIND_POLAR_PRODUCTION_APP_ORIGIN);
  const database=managedSupabaseOrigin(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const expected=managedSupabaseOrigin(process.env.POLAR_SANDBOX_SUPABASE_ORIGIN);
  const production=managedSupabaseOrigin(process.env.POLAR_PRODUCTION_SUPABASE_ORIGIN);
  const qa=process.env.POLAR_SANDBOX_QA_USER_ID?.trim();
  const product=process.env.POLAR_SANDBOX_BUILDER_PRODUCT_ID?.trim();
  if(!app||!prodApp||app===prodApp||isProductionApp(app)||!configuredAppMatches(app)||
    !database||!expected||!production||database!==expected||database===production||isKnownProductionDb(database)||
    !qa||!uuid.test(qa)||!product||!uuid.test(product)||
    product===process.env.POLAR_BUILDER_PRODUCT_ID?.trim()||product===process.env.POLAR_AFRICA_PRODUCT_ID?.trim()||
    !sandboxToken()||!sandboxSigningSecret()) return null;
  return {appOrigin:app,qaUserId:qa.toLowerCase(),productId:product};
}
/** Retain old helper name solely for SDK-side checks. Hosting is not a grant. */
export function hasPolarSandboxPreview(): boolean { return polarSandboxConfig()!==null; }
export function polarSandboxAccessToken(): string | null {
  return polarSandboxConfig()?sandboxToken():null;
}
export function polarSandboxWebhookSecret(): string | null {
  return polarSandboxConfig()?sandboxSigningSecret():null;
}

/** Future production ingress remains held unless separately authorized and
 * qualified. The new switch MUST NOT be set solely because the legacy live
 * flag exists. Current BuildMind app + managed data origin are explicitly
 * pinned; a migration requires a reviewed code/config update. No live checkout
 * is admitted by this helper. */
export function polarLiveConfig(): Live | null {
  if(polarSandboxRequested() || process.env.POLAR_SERVER?.trim()!=="production" ||
      process.env.POLAR_LIVE_BILLING!=="1" || process.env.POLAR_LIVE_INGRESS_ENABLED!=="1") return null;
  const origin=canonicalHttpsOrigin(process.env.POLAR_PRODUCTION_APP_ORIGIN);
  const database=managedSupabaseOrigin(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const expected=managedSupabaseOrigin(process.env.POLAR_PRODUCTION_SUPABASE_ORIGIN);
  const product=process.env.POLAR_BUILDER_PRODUCT_ID?.trim();
  const africa=process.env.POLAR_AFRICA_PRODUCT_ID?.trim()||null;
  if(origin!==CURRENT_PRODUCTION_APP_ORIGIN||!configuredAppMatches(origin)||
    database!==CURRENT_PRODUCTION_DB_ORIGIN||expected!==database||
    !product||!uuid.test(product)||(africa&&!uuid.test(africa))) return null;
  return {appOrigin:origin,productId:product,africaProductId:africa};
}
export function hasPolarLiveBilling(): boolean { return polarLiveConfig()!==null; }

export function matchesPolarIngress(request: Request,origin:string,path:string,kind:"browser"|"webhook"): boolean {
  try {
    const expected=new URL(origin), actual=new URL(request.url);
    const headers=request.headers;
    if(actual.origin!==origin || actual.protocol!=="https:" || actual.username || actual.password ||
      actual.pathname!==path || actual.search || actual.hash ||
      headers.get("host")!==expected.host) return false;
    const browser=headers.get("origin");
    if(kind==="browser" ? browser!==origin : browser!==null&&browser!==origin) return false;
    // Do not infer scheme/host from proxy headers. If present they can only
    // cause REJECTION when inconsistent, never make an invalid request valid.
    for(const [name,value] of [["x-forwarded-host",expected.host],["x-forwarded-proto","https"],["x-forwarded-port","443"]]) {
      const observed=headers.get(name);
      if(observed!==null&&observed!==value) return false;
    }
    const forwarded=headers.get("forwarded");
    if(forwarded!==null) {
      for(const part of forwarded.split(",")) for(const directive of part.split(";")) {
        const match=directive.trim().match(/^(host|proto)\s*=\s*(.*)$/i);
        if(!match) continue;
        const value=match[2].replace(/^"([^"]*)"$/,"$1");
        if(value!==(match[1].toLowerCase()==="host"?expected.host:"https")) return false;
      }
    }
    return true;
  } catch { return false; }
}

/** Official Polar checkout hosts are environment-specific. The sandbox
 * handler must never deliver a production checkout URL to its QA customer. */
export function isPolarSandboxCheckoutUrl(value:unknown): value is string {
  if(typeof value!=="string") return false;
  try {
    const u=new URL(value);
    return u.origin==="https://sandbox.polar.sh"&&!u.username&&!u.password&&
      !u.hash&&u.pathname.startsWith("/checkout/")&&u.pathname.length>"/checkout/".length;
  }catch{return false;}
}
