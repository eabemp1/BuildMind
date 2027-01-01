/**
 * Auth redirects must never use Next's private listener URL or reflect a
 * Host/Forwarded header. Production is canonical at the apex; an explicitly
 * configured HTTPS staging origin remains separate.
 */
export const PRODUCTION_APP_ORIGIN = "https://buildmind.live";
export const PRODUCTION_OAUTH_CALLBACK_ORIGIN = "https://www.buildmind.live";
type OriginConfig = { appUrl?: string; publicAppUrl?: string; nodeEnv?: string };
const loopback = (hostname: string) => hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";

function parseOrigin(raw: string | undefined): URL | null {
  try {
    const u = new URL(raw?.trim() ?? "");
    if (u.username || u.password || u.pathname !== "/" || u.search || u.hash) return null;
    if (u.protocol !== "https:" && !(u.protocol === "http:" && loopback(u.hostname))) return null;
    if (u.hostname === "0.0.0.0" || u.hostname === "[::]" || u.hostname.endsWith(".")) return null;
    return u;
  } catch { return null; }
}

export function authPublicOrigin(requestUrl: string | URL, config: OriginConfig = {
  appUrl: process.env.APP_URL,
  publicAppUrl: process.env.NEXT_PUBLIC_APP_URL,
  nodeEnv: process.env.NODE_ENV,
}): string {
  const request = new URL(requestUrl);
  const configured = parseOrigin(config.appUrl) ?? parseOrigin(config.publicAppUrl);
  if (configured) {
    if (configured.hostname === "buildmind.live" || configured.hostname === "www.buildmind.live") return PRODUCTION_APP_ORIGIN;
    if (configured.protocol === "https:") return configured.origin;
    // Explicit local fixture/dev config only. The deployed public app never
    // reflects the listener or untrusted proxy headers.
    if (loopback(configured.hostname) && (config.nodeEnv !== "production" || request.origin === configured.origin)) return configured.origin;
  }
  if (config.nodeEnv !== "production" && loopback(request.hostname) && ["http:", "https:"].includes(request.protocol)) return request.origin;
  return PRODUCTION_APP_ORIGIN;
}

/** A same-origin path only, keeping legitimate query and fragment. */
export function safeAuthNextPath(value: string | null | undefined, fallback = "/today"): string {
  if (!value || value.length > 2048 || !value.startsWith("/") || value.startsWith("//") || /[\\\u0000-\u001f\u007f]/.test(value)) return fallback;
  const pathname = value.split(/[?#]/, 1)[0];
  try {
    // Reject encoded/ambiguous leading separators or controls. Do not decode
    // legitimate query values or silently change their meaning.
    let check = pathname;
    for (let i = 0; i < 3; i++) {
      const decoded = decodeURIComponent(check);
      if (!decoded.startsWith("/") || decoded.startsWith("//") || /[\\\u0000-\u001f\u007f]/.test(decoded)) return fallback;
      if (decoded === check) break;
      check = decoded;
    }
    const u = new URL(value, PRODUCTION_APP_ORIGIN);
    if (u.origin !== PRODUCTION_APP_ORIGIN || !u.pathname.startsWith("/") || u.pathname.startsWith("//")) return fallback;
    if (/^\/(?:api(?:\/|$)|auth\/(?:login|signup|callback|implicit-callback)(?:\/|$))/i.test(u.pathname)) return fallback;
    return u.pathname + u.search + u.hash;
  } catch { return fallback; }
}

/** Fixed server-selected destination (not a clone of the listener URL). */
export function authRedirectUrl(requestUrl: string | URL, path: string, preserveQuery = false): URL {
  const target = new URL(authPublicOrigin(requestUrl));
  target.pathname = path;
  if (preserveQuery) target.search = new URL(requestUrl).search;
  return target;
}

/** Keep the existing production OAuth provider callback allowlist entry.
 * The edge redirects www to apex; the verifier cookie spans the two names.
 * Explicit staging and dev origins never initiate production OAuth. */
export function googleCallbackOrigin(appOrigin: string): string {
  return appOrigin === PRODUCTION_APP_ORIGIN ? PRODUCTION_OAUTH_CALLBACK_ORIGIN : appOrigin;
}
