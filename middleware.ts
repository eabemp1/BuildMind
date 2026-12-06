// Test branch only. Never merge this middleware into the application.
import { NextResponse, type NextRequest } from "next/server";

const project = "https://aivqbmgecuwrhwqstnbz.supabase.co";
const branch = "pr153-isolated-preview";

function blocked(status: number) {
  return NextResponse.json({ error: "Unavailable in the isolated Find Customers preview" }, {
    status,
    headers: { "Cache-Control": "private, no-store", "X-BuildMind-Preview": "blocked" },
  });
}

export function middleware(req: NextRequest) {
  const host = req.nextUrl.hostname;
  if (process.env.VERCEL_ENV !== "preview" ||
      process.env.VERCEL_GIT_COMMIT_REF !== branch ||
      host !== process.env.VERCEL_URL ||
      !host.endsWith(".vercel.app") ||
      process.env.NEXT_PUBLIC_SUPABASE_URL !== project) {
    return blocked(503);
  }

  // Never let a server action, provider, cron, external image loader, write or
  // unknown route run. Saved lead reads still use the app's own Supabase auth.
  if (req.method !== "GET" && req.method !== "HEAD") return blocked(405);
  const path = req.nextUrl.pathname;
  if (path === "/" || path === "/today") {
    return NextResponse.redirect(new URL(path === "/" ? "/auth/login" : "/customers", req.url));
  }
  if (!["/auth/login", "/customers", "/api/leads", "/favicon.ico"].includes(path) &&
      !path.startsWith("/_next/static/")) return blocked(404);

  const nonce = btoa(crypto.randomUUID());
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    `connect-src 'self' ${project}`,
    "worker-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    "base-uri 'self'",
  ].join("; ");
  const headers = new Headers(req.headers);
  headers.set("x-nonce", nonce);
  headers.set("Content-Security-Policy", csp);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", csp);
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("X-BuildMind-Preview", "isolated");
  response.headers.set("X-Robots-Tag", "noindex, nofollow");
  return response;
}

export const config = { matcher: ["/:path*"] };
