import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { rateLimitAsync } from "@/lib/server/rateLimit";
import { getBrowserPrincipal } from "./browserPrincipal";
import { getConnectionOrigin, getLinkConfig, LINK_COOKIE, LINK_PAGE, LINK_TTL_SECONDS, validConnectionRequest, type LinkConfig } from "./linkConfig";
import { buildLinkAuthorization, canonicalCallback, createAttempt, proveIssuerSubject, readAttempt, type BrowserPrincipal, type LinkAttempt } from "./linkProof";
import { makeLinkStore, type LinkStore } from "./linkStore";

const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };
function response(status: number) { return new Response(null, { status, headers }); }
function redirect(origin: string, status: string, clear = true) {
  const url = new URL(LINK_PAGE, origin);
  url.searchParams.set("status", status);
  const res = NextResponse.redirect(url, { status: 303, headers });
  if (clear) res.cookies.set(LINK_COOKIE, "", { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 0 });
  return res;
}
function cookieValue(request: Request) {
  const parts = (request.headers.get("cookie") ?? "").split(";").map(x => x.trim());
  const matches = parts.filter(x => x.startsWith(LINK_COOKIE + "="));
  return matches.length === 1 ? matches[0].slice(LINK_COOKIE.length + 1) : null;
}
async function intent(request: Request) {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/x-www-form-urlencoded") return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  let content = "", size = 0;
  try {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 1024) { await reader.cancel().catch(() => undefined); return null; }
      content += decoder.decode(value, { stream: true });
    }
    const entries = [...new URLSearchParams(content + decoder.decode()).entries()];
    if (entries.length !== 1 || entries[0][0] !== "intent") return null;
    return ["begin", "approve", "cancel", "disconnect"].includes(entries[0][1]) ? entries[0][1] : null;
  } catch { return null; }
  finally { reader.releaseLock(); }
}
type Dependencies = {
  principal: () => Promise<BrowserPrincipal | null>;
  store: () => LinkStore;
  rate: (principal: BrowserPrincipal) => Promise<boolean>;
  authorization: (attempt: LinkAttempt, config: LinkConfig) => Promise<URL>;
  proof: (callback: URL, attempt: LinkAttempt, config: LinkConfig) => Promise<string>;
};
const dependencies: Dependencies = {
  principal: getBrowserPrincipal,
  store: () => makeLinkStore(createAdminClient()),
  rate: async p => (await rateLimitAsync(`mcp-link:${p.userId}`, 10, 60_000, { failClosed: true })).ok,
  authorization: buildLinkAuthorization,
  proof: proveIssuerSubject,
};

export async function handleLinkPost(request: Request, origin = getConnectionOrigin(), config = getLinkConfig(), deps: Dependencies = dependencies) {
  if (!origin) return response(404);
  if (!validConnectionRequest(request, origin, true)) return response(403);
  const action = await intent(request);
  if (!action) return response(400);
  const principal = await deps.principal();
  if (!principal) return response(401);
  // Disconnect never requires an online identity provider or valid link cookie;
  // it can still revoke existing grants when account linking is disabled.
  try {
    if (action === "disconnect") {
      return redirect(origin, await deps.store().revoke(principal) ? "disconnected" : "connection_failed");
    }
    if (!config || config.origin !== origin) return response(404);
    if (!(await deps.rate(principal))) return response(429);
    const store = deps.store();
    if (action === "begin") {
      const { attempt, cookie } = await createAttempt(principal, config);
      const target = await deps.authorization(attempt, config);
      if (!await store.begin(attempt)) return redirect(origin, "connection_failed");
      const res = NextResponse.redirect(target, { status: 303, headers });
      res.cookies.set(LINK_COOKIE, cookie, { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: LINK_TTL_SECONDS });
      return res;
    }
    const attempt = await readAttempt(cookieValue(request), principal, config);
    if (!attempt) return redirect(origin, "connection_failed");
    if (action === "cancel") {
      await store.cancel(attempt);
      return redirect(origin, "cancelled");
    }
    // Exactly one explicit POST, after verified identity proof; the RPC
    // validates/consumes the same browser session and proof atomically.
    return redirect(origin, await store.approve(attempt) ? "connected" : "connection_failed");
  } catch {
    return redirect(origin, "connection_failed");
  }
}

export async function handleLinkCallback(request: Request, config = getLinkConfig(), deps: Dependencies = dependencies) {
  if (!config) return response(404);
  if (!validConnectionRequest(request, config.origin, false)) return response(403);
  const principal = await deps.principal();
  if (!principal) return response(401);
  const attempt = await readAttempt(cookieValue(request), principal, config);
  if (!attempt) return redirect(config.origin, "connection_failed");
  const callback = canonicalCallback(request.url, config, attempt);
  if (!callback) return redirect(config.origin, "connection_failed");
  try {
    if (!(await deps.rate(principal))) return response(429);
    const store = deps.store();
    // Claim transition is atomic across app instances; replay never exchanges
    // the provider code twice, even if the provider itself has a race.
    if (!await store.claim(attempt)) return redirect(config.origin, "connection_failed");
    const subject = await deps.proof(callback, attempt, config);
    if (!await store.verify(attempt, subject)) return redirect(config.origin, "connection_failed");
    // GET can only prove identity; no grant is created before a human approves.
    return redirect(config.origin, "review", false);
  } catch {
    // The attempt remains claimed until expiry or the next attempt. Never
    // return provider errors containing a code, JWT, issuer details or secrets.
    return redirect(config.origin, "connection_failed");
  }
}
