import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { FEATURES } from "@/lib/features";
import { BUILDHOP_PATH, BUILDHOP_CSP } from "@/lib/preview/buildhopPolicy";
import { isAdminUser } from "@/lib/server/adminAuth";
import { LEGACY_PASSWORD_RESET_PATH, PASSWORD_RESET_PATH } from "@/lib/auth/passwordResetRoute";
import { authRedirectUrl, safeAuthNextPath } from "@/lib/auth/redirect";

// Vercel Edge Middleware has a hard ~25s execution budget that Next.js
// cannot extend (unlike serverless functions' maxDuration). This
// middleware previously made two sequential, unbounded Supabase round
// trips on every authenticated request — auth.getUser() and a projects
// count query — with no timeout on either. A Supabase latency blip on
// either call therefore stalled middleware long enough to hit
// MIDDLEWARE_INVOCATION_TIMEOUT, which took the entire site down (this
// runs on every route, not just the one that happened to be requested).
// MIDDLEWARE_TIMEOUT_MS bounds each external call well under that budget
// so a slow backend degrades gracefully instead of 504ing every route.
const MIDDLEWARE_TIMEOUT_MS = 6000;

async function withTimeout<T>(promise: Promise<T>, fallback: T, ms = MIDDLEWARE_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((resolve) => { timer = setTimeout(() => resolve(fallback), ms); }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

const MIDDLEWARE_TIMED_OUT = Symbol("middleware-timed-out");
type TimedOut = typeof MIDDLEWARE_TIMED_OUT;

/** Races a promise against the timeout, resolving to a distinguishable
 *  sentinel on timeout instead of a caller-supplied fallback value — used
 *  where the fallback shape can't be faked (e.g. Supabase's discriminated
 *  auth response) or where "timed out" must stay distinguishable from a
 *  real result down the line. */
function withTimeoutSentinel<T>(promise: Promise<T>, ms = MIDDLEWARE_TIMEOUT_MS): Promise<T | TimedOut> {
  return withTimeout<T | TimedOut>(promise, MIDDLEWARE_TIMED_OUT, ms);
}

/** Resolves to { user, error, timedOut }.
 *  Fast path: getClaims() verifies the JWT locally (no network) and only
 *  refreshes the session when the token has expired. Only when it cannot
 *  verify (legacy symmetric keys handled internally, or any error) do we
 *  fall back to the authoritative network getUser(). timedOut stays distinct
 *  from a real auth error so a Supabase blip never wipes cookies. */
async function getUserWithTimeout(
  supabase: NonNullable<ReturnType<typeof createServerClient>>,
): Promise<{
  user: { id: string } | null;
  error: unknown;
  timedOut: boolean;
}> {
  try {
    const auth = supabase.auth as unknown as {
      getClaims?: () => Promise<{ data: { claims?: { sub?: string } } | null; error: unknown }>;
    };
    if (typeof auth.getClaims === "function") {
      const fast = await withTimeoutSentinel(auth.getClaims());
      if (fast !== MIDDLEWARE_TIMED_OUT && !fast.error && fast.data?.claims?.sub) {
        return { user: { id: fast.data.claims.sub }, error: null, timedOut: false };
      }
      // No session at all (no cookie) is a definitive answer; skip the network.
      if (fast !== MIDDLEWARE_TIMED_OUT && !fast.error && !fast.data) {
        return { user: null, error: null, timedOut: false };
      }
    }
  } catch {
    // fall through to the authoritative check
  }
  const result = await withTimeoutSentinel(
    supabase.auth.getUser().then((r) => ({ user: r.data.user, error: r.error })),
  );
  if (result === MIDDLEWARE_TIMED_OUT) {
    // eslint-disable-next-line no-console -- deliberate: only way to see this from Vercel's function logs
    console.error("[middleware] supabase.auth.getUser() timed out after", MIDDLEWARE_TIMEOUT_MS, "ms — Supabase may be slow/unreachable");
    return { user: null, error: null, timedOut: true };
  }
  return { user: result.user ? { id: result.user.id } : null, error: result.error, timedOut: false };
}

/**
 * True only when Supabase has really rejected the session (expired or revoked token, deleted user).
 * A network failure or a 5xx (AuthRetryableFetchError) says nothing about the session, so cookies must be kept:
 * deleting them there signed active founders out whenever Supabase was slow.
 */
function isDefinitiveAuthError(err: unknown): boolean {
  if (!err) return false;
  const e = err as { name?: string; status?: number };
  if (e.name === "AuthRetryableFetchError") return false;
  if (typeof e.status === "number" && (e.status === 0 || e.status >= 500)) return false;
  return true;
}

/** Resolves to the project count, or null if the query times out. */
function getProjectCountWithTimeout(
  supabase: NonNullable<ReturnType<typeof createServerClient>>,
  userId: string,
): Promise<number | null> {
  const countPromise = Promise.resolve(
    supabase
      .from("projects")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .then((result) => result.count),
  );
  return withTimeout(countPromise, null);
}

export async function middleware(request: NextRequest) {
  // The directory gets an inert, public HTML document only. Never hydrate a
  // browser session, attribute referrals, or redirect this route to app content.
  const previewPath = request.nextUrl.pathname;
  if (previewPath === BUILDHOP_PATH) {
    const preview = NextResponse.next();
    preview.headers.set("Content-Security-Policy", BUILDHOP_CSP);
    return preview;
  }
  // Next header matchers are case-insensitive; explicitly fail closed for
  // noncanonical case variants rather than treating them as a public preview.
  if (previewPath.toLowerCase() === BUILDHOP_PATH) {
    return new NextResponse(null, {
      status: 404,
      headers: { "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'", "X-Frame-Options": "DENY" },
    });
  }

  // MCP uses a separate resource-bound bearer and must never fall through
  // the browser-session lookup or redirects. The routes enforce their own
  // default-off, host/origin, OAuth and authorization controls.
  if (request.nextUrl.pathname === "/api/mcp" ||
      request.nextUrl.pathname.startsWith("/api/mcp-issuer/") ||
      request.nextUrl.pathname === "/.well-known/oauth-authorization-server/api/mcp-issuer" ||
      request.nextUrl.pathname === "/.well-known/openid-configuration/api/mcp-issuer" ||
      request.nextUrl.pathname === "/.well-known/oauth-protected-resource/api/mcp" ||
      request.nextUrl.pathname === "/.well-known/openai-apps-challenge") {
    return NextResponse.next();
  }
  // Generate a per-request nonce for CSP (W5 fix — replaces static unsafe-inline)
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const isDev = process.env.NODE_ENV !== "production";
  const devScriptSources = isDev ? " 'unsafe-eval'" : "";
  const devConnectSources = isDev ? " http://localhost:* http://127.0.0.1:* ws://localhost:* ws://127.0.0.1:*" : "";
  const csp = [
    "default-src 'self'",
    // 'wasm-unsafe-eval' lets the on-device screenshot reader (WebAssembly) run. It does not allow eval() of strings.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' 'wasm-unsafe-eval'${devScriptSources}`,
    "worker-src 'self' blob:",
    // Reflection recordings replay from an in-tab object URL, not a remote source.
    ...(request.nextUrl.pathname === "/reflect" ? ["media-src 'self' blob:"] : []),
    // This app intentionally uses React style attributes throughout the UI.
    // Do not pair a style nonce with 'unsafe-inline': CSP3 browsers ignore
    // 'unsafe-inline' when a nonce is present, which breaks those style attrs.
    `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com`,
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: https:",
    `connect-src 'self' https://*.supabase.co https://api.groq.com https://api.cerebras.ai https://generativelanguage.googleapis.com https://api.anthropic.com${devConnectSources}`,
    "frame-ancestors 'none'",
  ].join("; ");

  let response = NextResponse.next({
    request: { headers: new Headers({ ...Object.fromEntries(request.headers), "x-nonce": nonce }) },
  });
  response.headers.set("Content-Security-Policy", csp);

  // ── Referral attribution ────────────────────────────────────────────────
  // Captures ?ref=<promoter_ref_code> into a 30-day cookie so
  // app/auth/callback/route.ts can credit the right promoter at signup time,
  // regardless of how many pages the person visits in between. Read-only
  // capture here — the actual conversion is recorded at signup, not here,
  // so a click alone is never counted as a conversion.
  const refCode = request.nextUrl.searchParams.get("ref");
  if (refCode && /^[A-Za-z0-9_-]{1,32}$/.test(refCode)) {
    response.cookies.set("bm_ref", refCode, {
      maxAge: 60 * 60 * 24 * 30,
      path: "/",
      httpOnly: true,
      sameSite: "lax",
    });
  }

  const devAuthEnabled = process.env.NODE_ENV !== "production" && process.env.DEV_AUTH_ENABLED === "1";
  const isDevAuthed = devAuthEnabled && request.cookies.get("bm_dev_auth")?.value === "1";
  const isDevOnboarded = isDevAuthed && request.cookies.get("bm_dev_onboarded")?.value === "1";
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const supabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);
  const pathname = request.nextUrl.pathname;
  const todayKey = new Date().toISOString().slice(0, 10);

  if (!supabaseConfigured && process.env.NODE_ENV === "production") {
    return NextResponse.json(
      { error: "Supabase public environment is not configured." },
      { status: 500 },
    );
  }

  if (pathname === "/" && request.nextUrl.searchParams.has("code") && !isDevAuthed) {
    const redirectUrl = authRedirectUrl(request.url, "/auth/callback", true);
    if (!redirectUrl.searchParams.has("next")) {
      redirectUrl.searchParams.set("next", "/onboarding");
    }
    const redirectResponse = NextResponse.redirect(redirectUrl);
    redirectResponse.headers.set("Content-Security-Policy", csp);
    return redirectResponse;
  }

  // Recovery must reach the form both before and after Supabase restores a session.
  // The page uses the auth client to complete recovery; it is not an onboarding or Today redirect.
  if (pathname === LEGACY_PASSWORD_RESET_PATH) {
    const redirectUrl = authRedirectUrl(request.url, PASSWORD_RESET_PATH, true);
    const redirectResponse = NextResponse.redirect(redirectUrl);
    redirectResponse.headers.set("Content-Security-Policy", csp);
    return redirectResponse;
  }

  if (pathname === PASSWORD_RESET_PATH) return response;

  if (
    pathname === "/auth/callback" ||
    pathname === "/auth/implicit-callback" ||
    pathname === "/api/auth/google"
  ) {
  return response;
  }

  // A redirect is a new response, so cookies Supabase just refreshed on `response` would be dropped with it.
  // The founder's browser would keep the old refresh token, and the next request could fail with
  // "refresh token already used". Every redirect below carries them across.
  const redirectTo = (url: URL) => {
    const redirected = NextResponse.redirect(url);
    response.cookies.getAll().forEach((c) => redirected.cookies.set(c));
    return redirected;
  };

  // Cookie-free API traffic has no SSR session to hydrate. Keep CSP, referral
  // capture, env checks, and every handler's own authentication in place.
  // Preserve the normal path for bearer requests, chunked cookies and pages.
  if (pathname.startsWith("/api/") &&
      !request.headers.has("cookie") && !request.headers.has("authorization") &&
      request.cookies.getAll().length === 0) {
    return response;
  }

  const supabase = supabaseConfigured
    ? createServerClient(
        supabaseUrl!,
        supabaseAnonKey!,
        {
          cookies: {
            getAll() {
              return request.cookies.getAll();
            },
            setAll(cookiesToSet: Array<{ name: string; value: string; options?: Record<string, unknown> }>) {
              cookiesToSet.forEach(({ name, value, options }) => {
                request.cookies.set(name, value);
                response.cookies.set(name, value, options);
              });
            },
          },
        },
      )
    : null;

  const authStart = Date.now();
  const { user, error: authError } = supabase
    ? await getUserWithTimeout(supabase)
    : { user: null, error: null };
  // Visible in browser DevTools > Network > Timing > Server Timing. Shows how
  // much of a slow page is the auth check (a slow Supabase round trip) rather
  // than rendering or the network.
  response.headers.set("Server-Timing", `mw-auth;dur=${Date.now() - authStart}`);

  if (isDefinitiveAuthError(authError)) {
    for (const cookie of request.cookies.getAll()) {
      if (cookie.name.startsWith("sb-")) {
        response.cookies.delete(cookie.name);
      }
    }
  }

  const isAuthRoute = pathname.startsWith("/auth");
  const isAuthCallbackRoute =
    pathname === "/auth/callback" ||
    pathname === "/auth/implicit-callback" ||
    pathname === "/api/auth/google";
  const isConversionRoute =
    pathname === "/try" ||
    pathname.startsWith("/try/") ||
    pathname === "/break" ||
    pathname.startsWith("/break/") ||
    pathname === "/upgrade" ||
    pathname === "/status" ||
    pathname === "/ventures" ||
    pathname.startsWith("/ventures/") ||
    pathname === "/quiz" ||
    pathname.startsWith("/quiz/") ||
    pathname.startsWith("/promote/") ||
    // Tracked links and hosted signup pages are opened by the founder's audience, who have no account.
    pathname.startsWith("/r/") ||
    pathname.startsWith("/i/") ||
    pathname.startsWith("/v/") ||
    // Offer pages a founder chose to publish are opened by their audience, who have no account.
    pathname.startsWith("/o/");
  const isExploreRoute = pathname === "/explore" || pathname.startsWith("/explore/");
  const isFounderRoute = pathname.startsWith("/founder/");
  const isStudentRoute = pathname === "/students";
  const isGeoDefinitionRoute =
    pathname === "/founder-execution-intelligence" ||
    pathname === "/founder-drift" ||
    pathname === "/execution-memory" ||
    pathname === "/startup-cognitive-load";
  const isPublicRoute =
    pathname === "/" ||
    pathname === "/landing" ||
    pathname === "/pricing" ||
    pathname === "/welcome" ||
    pathname === "/terms" ||
    pathname.startsWith("/terms/") ||
    pathname === "/privacy" ||
    pathname.startsWith("/privacy/") ||
    pathname === "/refund" ||
    pathname.startsWith("/refund/") ||
    pathname === "/legal" ||
    pathname.startsWith("/legal/") ||
    isAuthRoute ||
    isExploreRoute ||
    isFounderRoute ||
    isConversionRoute ||
    isStudentRoute ||
    isGeoDefinitionRoute;
  const isApiRoute = pathname.startsWith("/api");
  const isOnboardingRoute = pathname === "/onboarding" || pathname.startsWith("/onboarding/");

  // Private admin-only routes — /my-ventures and /admin
  // Consolidated into one check to avoid two identical fetch round-trips on admin routes.
  const isAdminRoute = pathname === "/admin" || pathname.startsWith("/admin/");
  const isMyVenturesRoute = pathname === "/my-ventures" || pathname.startsWith("/my-ventures/");

  if (isAdminRoute || isMyVenturesRoute) {
    let isAdmin = false;

    if (user) {
      try {
        // A3 FIX: Call isAdminUser() directly instead of making an HTTP
        // self-request back through the public internet. The self-fetch doubled
        // latency, risked cold-start loops, and leaked session cookies through
        // the network stack into logs.
        isAdmin = await isAdminUser(user.id);
      } catch {}
    }

    if (!isAdmin) {
      const redirectUrl = authRedirectUrl(request.url, "/overview", true);
      return redirectTo(redirectUrl);
    }
  }

  // /dashboard → /overview (dashboard is now the KPI overview)
  if (pathname === "/dashboard" || pathname.startsWith("/dashboard/")) {
    const redirectUrl = authRedirectUrl(request.url, "/overview", true);
    return redirectTo(redirectUrl);
  }

  const featureBlocks = [
    { enabled: FEATURES.aiCoach, match: (path: string) => path.startsWith("/ai-coach") },
    { enabled: FEATURES.ventures, match: (path: string) => path === "/ventures" || path.startsWith("/ventures/") },
    { enabled: FEATURES.notifications, match: (path: string) => path.startsWith("/notifications") },
    { enabled: FEATURES.publicProjects, match: (path: string) => path === "/explore" || path.startsWith("/explore/") },
    { enabled: FEATURES.publicProjects, match: (path: string) => path.startsWith("/founder/") },
    { enabled: FEATURES.analytics, match: (path: string) => path.startsWith("/reports") },
    { enabled: FEATURES.adminPortal, match: (path: string) => path.startsWith("/admin") },
  ];

  if (!isApiRoute) {
    const blocked = featureBlocks.some((item) => !item.enabled && item.match(pathname));
    if (blocked) {
      const redirectUrl = authRedirectUrl(request.url, "/overview", true);
      return redirectTo(redirectUrl);
    }
  }

  if ((user || isDevAuthed) && !isApiRoute) {
    // Always verify via DB project count — the JWT onboarding_completed flag
    // can become stale if the user deletes all their projects, which would
    // permanently block them from re-entering onboarding. The DB query is
    // fast (indexed on user_id, head-only count) and runs on every page
    // request only for authenticated users, which is acceptable.
    //
    // FALLBACK NOTE: on timeout we get `count: null` (distinct from a real
    // `count: 0`), which we treat as "assume onboarding completed" below —
    // bouncing an existing user back into onboarding because Supabase was
    // slow for one request is worse than briefly skipping this check.
    let onboardingCompleted: boolean;
    // Perf: once a user is confirmed onboarded we remember it for 10 minutes
    // in a cookie bound to their user id, so navigation doesn't pay a
    // database round trip on every click.
    const onbCookie = request.cookies.get("bm_onb")?.value;
    const cachedOnboarded = Boolean(user && onbCookie === user.id);
    const projectCount = cachedOnboarded
      ? 1
      : user
        ? await getProjectCountWithTimeout(supabase!, user.id)
        : isDevOnboarded ? 1 : 0;
    onboardingCompleted = projectCount === null ? true : (projectCount ?? 0) > 0;
    if (user && !cachedOnboarded && projectCount !== null && projectCount > 0) {
      response.cookies.set("bm_onb", user.id, {
        path: "/",
        sameSite: "lax",
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        maxAge: 60 * 10,
      });
    }

    // A tracked link or hosted page opened by someone mid-onboarding must still open.
    const isSignalPublic = pathname.startsWith("/r/") || pathname.startsWith("/i/") || pathname.startsWith("/v/");
    if (!onboardingCompleted && !isOnboardingRoute && !isSignalPublic) {
      const redirectUrl = authRedirectUrl(request.url, "/onboarding", true);
      return redirectTo(redirectUrl);
    }

    if (onboardingCompleted && isOnboardingRoute) {
      const redirectUrl = authRedirectUrl(request.url, "/today", true);
      return redirectTo(redirectUrl);
    }

    const isPrivateRoute = !isPublicRoute && !isApiRoute;
    const hasSeenToday = request.cookies.get("bm_today_seen")?.value === todayKey;
    // Only redirect to /today when the user arrives at the root path ("/") or
    // navigates directly to a non-specific entry point. Do NOT redirect mid-session
    // from pages like /settings or /projects/[id] — this would destroy unsaved
    // form state at midnight when the bm_today_seen cookie expires.
    const isEntryNavigation = pathname === "/" || pathname === "/overview";
    if (onboardingCompleted && isPrivateRoute && isEntryNavigation && !hasSeenToday) {
      const redirectUrl = authRedirectUrl(request.url, "/today", true);
      redirectUrl.searchParams.set("next", pathname);
      return redirectTo(redirectUrl);
    }
  }

  if (!user && !isDevAuthed && !isPublicRoute && !isApiRoute) {
    const redirectUrl = authRedirectUrl(request.url, "/auth/login");
    const returnPath = safeAuthNextPath(pathname + request.nextUrl.search, "/today");
    if (returnPath !== "/today") redirectUrl.searchParams.set("next", returnPath);
    return redirectTo(redirectUrl);
  }

  if ((user || isDevAuthed) && (pathname === "/" || (isAuthRoute && !isAuthCallbackRoute))) {
    const path = isDevAuthed && !isDevOnboarded ? "/onboarding" : safeAuthNextPath(request.nextUrl.searchParams.get("next"), "/today");
    const redirectUrl = new URL(path, authRedirectUrl(request.url, "/"));
    return redirectTo(redirectUrl);
  }

  if ((user || isDevAuthed) && pathname === "/today") {
    // B3 FIX: Add secure flag so the cookie is not transmitted over plain HTTP
    // on staging/preview deployments. Without it the cookie is readable by
    // adjacent scripts (XSS) and surveyable on any non-TLS connection.
    // httpOnly: true prevents JS access (this cookie has no client-side purpose).
    response.cookies.set("bm_today_seen", todayKey, {
      path: "/",
      sameSite: "lax",
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      maxAge: 60 * 60 * 24,
    });
  }

  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|monitoring|ocr/|favicon.ico|sw.js|manifest.json|robots.txt|sitemap.xml|.*\\.(?:svg|png|jpg|jpeg|webp|ico|mp4|webm|mov|m4v)$).*)",
  ],
};
