import { createHmac, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { TLSSocket } from "node:tls";
import { parseCookieHeader, serializeCookieHeader } from "@supabase/ssr";
import type Provider from "oidc-provider";
import type { BrowserPrincipal } from "../linkProof";
import { MCP_SCOPE } from "../config";
import { ISSUER_PATH, ISSUER_DISCOVERY_PATH, ISSUER_OIDC_DISCOVERY_PATH, type IssuerRuntime } from "./runtimeConfig";

type Dependencies = {
  provider: Provider;
  principal: (req: IncomingMessage, res: ServerResponse) => Promise<BrowserPrincipal | null>;
  subject: (userId: string) => Promise<string>;
  granted: (userId: string, subject: string) => Promise<boolean>;
  claim: (uid: string, resume: boolean) => Promise<boolean>;
  rate: (key: string) => Promise<boolean>;
};
const uidPattern = "[A-Za-z0-9_-]{16,128}";
const interactionPath = new RegExp("^" + ISSUER_PATH + "/interaction/(" + uidPattern + ")$");
const resumePath = new RegExp("^" + ISSUER_PATH + "/authorize/(" + uidPattern + ")$");
const cookieKey = (req: IncomingMessage, name: string) => {
  const found = parseCookieHeader(req.headers.cookie ?? "").filter(c => c.name === name);
  return found.length === 1 ? found[0].value : null;
};
function headers(res: ServerResponse) {
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Content-Security-Policy", "default-src 'none'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
}
function end(res: ServerResponse, status: number, message = "") {
  res.statusCode = status;
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.end(message);
}
function html(res: ServerResponse, status: number, body: string) {
  res.statusCode = status;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.end("<!doctype html><html lang='en'><head><meta charset='utf-8'><meta name='viewport' content='width=device-width, initial-scale=1'><title>BuildMind connection</title></head><body><main><h1>BuildMind connection</h1>" + body + "</main></body></html>");
}
function appendCookies(res: ServerResponse, values: string[]) {
  const prior = res.getHeader("Set-Cookie");
  res.setHeader("Set-Cookie", [...(Array.isArray(prior) ? prior.map(String) : prior ? [String(prior)] : []), ...values]);
}
function clearProviderSession(req: IncomingMessage, res: ServerResponse, provider: Provider, secure: boolean) {
  // Each authorization requires a new native sign-in confirmation. A stale
  // provider-session cookie must not select or block a different website account.
  const name = provider.cookieName("session");
  const names = [name, name + ".sig"];
  const old = (req.headers.cookie ?? "").split(";").filter(s => !names.some(n => s.trim().startsWith(n + "=")));
  req.headers.cookie = old.join(";");
  appendCookies(res, names.map(n => serializeCookieHeader(n, "", { path: ISSUER_PATH, secure, sameSite: "lax", httpOnly: true, maxAge: 0 })));
}
function sessionHash(runtime: IssuerRuntime, principal: BrowserPrincipal) {
  return createHmac("sha256", runtime.csrfKey).update(JSON.stringify(["session", runtime.policy.issuer, principal.userId, principal.sessionId])).digest("base64url");
}
function csrf(runtime: IssuerRuntime, principal: BrowserPrincipal, uid: string, prompt: string) {
  return createHmac("sha256", runtime.csrfKey).update(JSON.stringify(["approval", runtime.policy.issuer, uid, prompt, sessionHash(runtime, principal)])).digest("base64url");
}
function matches(a: unknown, b: string) {
  return typeof a === "string" && /^[A-Za-z0-9_-]+$/.test(a) && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
}
async function form(req: IncomingMessage) {
  if (req.headers["content-type"]?.split(";")[0].trim().toLowerCase() !== "application/x-www-form-urlencoded") return null;
  try {
    const parts: Buffer[] = [];
    let size = 0;
    for await (const part of req.iterator({ destroyOnReturn: false })) {
      const bytes = Buffer.from(part);
      size += bytes.length;
      if (size > 2048) return null;
      parts.push(bytes);
    }
    const fields = [...new URLSearchParams(Buffer.concat(parts).toString("utf8"))];
    if (fields.length !== 2) return null;
    const params = new URLSearchParams(fields);
    const action = params.get("action");
    const proof = params.get("csrf");
    return params.getAll("action").length === 1 && params.getAll("csrf").length === 1 &&
      (action === "approve" || action === "deny") && proof ? { action, proof } : null;
  } catch { return null; }
}
function requestedScopes(params: Record<string, unknown>, runtime: IssuerRuntime) {
  const client = params.client_id;
  const scope = typeof params.scope === "string" ? new Set(params.scope.split(/\s+/)) : new Set<string>();
  const redirect = client === runtime.policy.mcpClientId ? runtime.policy.mcpRedirectUri : runtime.policy.linkRedirectUri;
  if ((client !== runtime.policy.mcpClientId && client !== runtime.policy.linkClientId) ||
      params.redirect_uri !== redirect || params.response_type !== "code" || params.code_challenge_method !== "S256" ||
      typeof params.code_challenge !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(params.code_challenge)) return null;
  if (client === runtime.policy.mcpClientId) {
    if (params.resource !== runtime.policy.resource || !scope.has(MCP_SCOPE) ||
        [...scope].some(s => !["openid", "offline_access", MCP_SCOPE].includes(s))) return null;
  } else if (params.resource !== undefined || scope.size !== 1 || !scope.has("openid")) return null;
  return { client, scope };
}

/** Native Node request entry, usable by Next Pages API and disposable HTTP
 * integration tests. The loopback override is inaccessible from the route. */
export function makeIssuerHandler(runtime: IssuerRuntime, deps: Dependencies, loopbackFixture = false) {
  const { policy } = runtime;
  const origin = new URL(policy.issuer).origin;
  // The deployment ingress must overwrite forwarding headers and enforce TLS.
  // Direct HTTP and spoofed host are never allowed by the production handler.
  deps.provider.proxy = runtime.trustHttpsProxy;
  // Next/Node can detach IncomingMessage.socket when the body stream is
  // consumed. Koa's cookie/protocol lookup may happen again inside the SDK
  // after that point (e.g. interactionFinished). Preserve only the original
  // real transport reference for this provider/request; do not mutate the
  // Node socket, synthesize a TLS socket or trust new forwarding headers.
  const verifiedSockets = new WeakMap<IncomingMessage, IncomingMessage["socket"]>();
  Object.defineProperty(deps.provider.request, "socket", {
    get(this: { req: IncomingMessage }) {
      return this.req.socket ?? verifiedSockets.get(this.req);
    },
    configurable: true,
  });
  const callback = deps.provider.callback();
  return async (req: IncomingMessage, res: ServerResponse) => {
    headers(res);
    try {
      const incoming = req.url ?? "";
      // Next's internal rewrite deliberately preserves the incoming URL in
      // req.url. Normalize only the two exact standards discovery aliases;
      // never let arbitrary rewrites influence the issuer's URL derivation.
      const raw = incoming === ISSUER_DISCOVERY_PATH ? ISSUER_PATH + "/.well-known/oauth-authorization-server" :
        incoming === ISSUER_OIDC_DISCOVERY_PATH ? ISSUER_PATH + "/.well-known/openid-configuration" : incoming;
      const expectedHost = new URL(origin).host;
      const connection = req.socket;
      if (!connection) return end(res, 403);
      const secure = !!(connection as TLSSocket).encrypted ||
        (runtime.trustHttpsProxy && req.headers["x-forwarded-proto"] === "https");
      if (req.headers.host?.toLowerCase() !== expectedHost.toLowerCase() ||
          (!secure && !loopbackFixture) || !raw.startsWith(ISSUER_PATH + "/") ||
          raw.length > 8192 || raw.includes("\\") || raw.startsWith("//")) return end(res, 403);
      verifiedSockets.set(req, connection);
      const url = new URL(raw, origin);
      if (url.pathname !== raw.split("?")[0] || url.origin !== origin) return end(res, 400);
      // Koa only sees forwarding values if the explicitly verified ingress flag
      // is set. Replace all URL derivation headers with the canonical origin.
      delete req.headers.forwarded;
      delete req.headers["x-forwarded-host"];
      delete req.headers["x-forwarded-port"];
      delete req.headers["x-forwarded-for"];
      delete req.headers["x-forwarded-proto"];
      if (runtime.trustHttpsProxy) req.headers["x-forwarded-proto"] = "https";
      const path = url.pathname;
      const interaction = interactionPath.exec(path);
      const resume = resumePath.exec(path);
      const isAuthorization = path === ISSUER_PATH + "/authorize";
      const isDiscovery = ["/.well-known/openid-configuration", "/.well-known/oauth-authorization-server", "/jwks"].some(p => path === ISSUER_PATH + p);
      const isToken = path === ISSUER_PATH + "/token" || path === ISSUER_PATH + "/revoke";
      if (!interaction && !resume && !isAuthorization && !isDiscovery && !isToken) return end(res, 404);
      if ((isAuthorization || resume || isDiscovery) && req.method !== "GET" ||
          isToken && req.method !== "POST" ||
          interaction && req.method !== "GET" && req.method !== "POST") return end(res, 405);
      if (!isToken && req.headers.authorization !== undefined) return end(res, 403);
      if (interaction && req.method === "POST" && req.headers.origin !== origin) return end(res, 403);
      if (isToken && (url.search || req.headers["content-type"]?.split(";")[0].trim().toLowerCase() !== "application/x-www-form-urlencoded")) return end(res, 400);
      if (isToken && req.headers.origin && req.headers.origin !== origin) return end(res, 403);
      if (!isDiscovery && !await deps.rate("global")) return end(res, 429);
      if (isAuthorization) {
        const modes = url.searchParams.getAll("response_mode");
        if (modes.length > 1 || (modes.length === 1 && modes[0] !== "query")) return end(res, 400);
        clearProviderSession(req, res, deps.provider, secure);
      }

      if (interaction || resume) {
        // One verified native browser session for all stages, including final
        // OAuth resume. Provider's own session and cookie are not sufficient.
        const principal = await deps.principal(req, res);
        if (!principal) {
          if (interaction && req.method === "GET") return html(res, 401, "<p>Sign in to your existing BuildMind account first.</p><p><a href='/auth/login' target='_blank' rel='noopener noreferrer'>Open BuildMind sign-in</a></p><p>Return to this tab and refresh after signing in.</p>");
          return end(res, 401);
        }
        const uid = (interaction ?? resume)![1];
        if (!await deps.rate("browser:" + principal.userId)) return end(res, 429);
        if (resume) {
          if (url.search || cookieKey(req, deps.provider.cookieName("resume")) !== uid) return end(res, 403);
          const details = await deps.provider.Interaction.find(uid);
          if (!details || details.uid !== uid || !details.result) return end(res, 403);
          const login = details.result.login;
          if (!login || !matches(login.bm_session, sessionHash(runtime, principal)) ||
              login.accountId !== await deps.subject(principal.userId)) return end(res, 403);
          if (details.result.consent && details.params.client_id === policy.mcpClientId &&
              !await deps.granted(principal.userId, login.accountId)) return end(res, 403);
          if (!await deps.claim(uid, true)) return end(res, 409);
          // SDK independently verifies its signed resume cookie and destroys the
          // interaction. The DB CAS prevents concurrent resumes across replicas.
        } else {
          if (url.search) return end(res, 400);
          const details = await deps.provider.interactionDetails(req, res);
          if (details.uid !== uid || !["login", "consent"].includes(details.prompt.name)) return end(res, 403);
          const asked = requestedScopes(details.params, runtime);
          if (!asked) return end(res, 400);
          const proof = csrf(runtime, principal, uid, details.prompt.name);
          const isLink = asked.client === policy.linkClientId;
          if (details.prompt.name === "consent") {
            const login = details.lastSubmission?.login;
            if (!login || details.session?.accountId !== login.accountId ||
                !matches(login.bm_session, sessionHash(runtime, principal)) ||
                login.accountId !== await deps.subject(principal.userId)) return end(res, 403);
            if (!isLink && !await deps.granted(principal.userId, login.accountId)) {
              return html(res, 403, "<p>Before approving ChatGPT access, verify and approve your account in BuildMind settings.</p><p><a href='/settings/chatgpt' target='_blank' rel='noopener noreferrer'>Open connection settings</a></p><p>Restart the ChatGPT connection after approval.</p>");
            }
          }
          if (req.method === "GET") {
            const copy = details.prompt.name === "login"
              ? "<h2>Confirm your BuildMind sign-in</h2><p>Continue with the BuildMind account currently signed in to this browser.</p>"
              : isLink ? "<h2>Verify your identity</h2><p>This only proves your BuildMind account identity. It does not authorize ChatGPT to read your projects.</p>"
              : "<h2>Approve read-only ChatGPT access?</h2><p>ChatGPT can read your selected project names and stages, saved Today recommendations, and stage readiness summaries. No edits, payments, raw reflections or credentials are granted. You can disconnect in BuildMind settings.</p>" +
                (asked.scope.has("offline_access") ? "<p>ChatGPT may refresh this authorization for up to 24 hours; you can revoke it at any time.</p>" : "");
            return html(res, 200, copy + "<form method='post'><input type='hidden' name='csrf' value='" + proof + "'><button name='action' value='approve'>Continue and approve</button> <button name='action' value='deny'>Cancel</button></form>");
          }
          const submitted = await form(req);
          if (!submitted || !matches(submitted.proof, proof)) return end(res, 403);
          const subject = await deps.subject(principal.userId);
          if (details.session?.accountId && details.session.accountId !== subject) {
            clearProviderSession(req, res, deps.provider, secure);
            return end(res, 403, "Your account changed. Restart the connection.");
          }
          if (!await deps.claim(uid, false)) return end(res, 409);
          const login = { accountId: subject, remember: false, ts: Math.floor(Date.now() / 1000), bm_session: sessionHash(runtime, principal) };
          // A cancel result still binds the browser session for the resume;
          // SDK emits the canonical access_denied response to the registered client.
          if (submitted.action === "deny") {
            await deps.provider.interactionFinished(req, res, { error: "access_denied", login }, { mergeWithLastSubmission: false });
            return;
          }
          if (details.prompt.name === "login") {
            await deps.provider.interactionFinished(req, res, { login }, { mergeWithLastSubmission: false });
            return;
          }
          const grant = new deps.provider.Grant({ accountId: subject, clientId: asked.client as string });
          const oidcScopes = [...asked.scope].filter(s => s === "openid" || s === "offline_access");
          if (oidcScopes.length) grant.addOIDCScope(oidcScopes.join(" "));
          if (!isLink) grant.addResourceScope(policy.resource, MCP_SCOPE);
          const grantId = await grant.save();
          await deps.provider.interactionFinished(req, res, { consent: { grantId } }, { mergeWithLastSubmission: true });
          return;
        }
      }
      // Native Koa mount, not a Web Request shim; preserve canonical mount path
      // for SDK discovery, resume and redirect URI construction.
      (req as IncomingMessage & { originalUrl?: string }).originalUrl = raw;
      req.url = raw.slice(ISSUER_PATH.length);
      await callback(req, res);
    } catch {
      // Never emit request data, codes, cookies, claims or provider exceptions.
      if (!res.headersSent) end(res, 400, "BuildMind connection could not be completed. Restart the connection.");
      else if (!res.writableEnded) res.end();
    } finally {
      verifiedSockets.delete(req);
    }
  };
}
