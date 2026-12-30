import { describe, expect, it, vi } from "vitest";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import * as oidc from "openid-client";
import { getMcpConfig } from "@/lib/server/mcp/config";
import { getLinkConfig, LINK_COOKIE } from "@/lib/server/mcp/linkConfig";
import { buildLinkAuthorization, canonicalCallback, createAttempt, discoverLinkProvider, proveIssuerSubject, readAttempt, type BrowserPrincipal, type LinkAttempt } from "@/lib/server/mcp/linkProof";
import { handleLinkCallback, handleLinkPost } from "@/lib/server/mcp/linkHttp";
import type { LinkStore } from "@/lib/server/mcp/linkStore";
import { getBrowserPrincipal } from "@/lib/server/mcp/browserPrincipal";

const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const SESSION = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const OTHER_SESSION = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const principal: BrowserPrincipal = { userId: USER, sessionId: SESSION };
const env = {
  BUILDMIND_MCP_ENABLED: "0",
  BUILDMIND_MCP_ISSUER_ISOLATED: "1",
  BUILDMIND_MCP_ACCOUNT_LINK_ENABLED: "1",
  BUILDMIND_MCP_LINK_PUBLIC_SUBJECT_VERIFIED: "1",
  BUILDMIND_MCP_GRANT_LIFECYCLE_VERIFIED: "0",
  BUILDMIND_MCP_RESOURCE: "https://buildmind.example/api/mcp",
  BUILDMIND_MCP_ISSUER: "https://issuer.example/oauth",
  BUILDMIND_MCP_JWKS_URL: "https://issuer.example/oauth/jwks",
  BUILDMIND_MCP_CLIENT_ID: "mcp-fixture-client",
  BUILDMIND_MCP_LINK_CLIENT_ID: "link-fixture-client",
  BUILDMIND_MCP_LINK_CLIENT_SECRET: "fixture-secret-not-real",
  BUILDMIND_MCP_LINK_COOKIE_KEY: Buffer.alloc(32, 11).toString("base64url"),
  NEXT_PUBLIC_SUPABASE_URL: "https://db.example",
  SUPABASE_SERVICE_ROLE_KEY: "fixture-only",
};
const config = getLinkConfig(env)!;
const issuer = config.mcp.issuer;
const metadata = {
  issuer,
  authorization_endpoint: issuer + "/authorize",
  token_endpoint: issuer + "/token",
  jwks_uri: config.mcp.jwks.href,
  response_types_supported: ["code"],
  code_challenge_methods_supported: ["S256"],
  subject_types_supported: ["public"],
  id_token_signing_alg_values_supported: ["RS256"],
  token_endpoint_auth_methods_supported: ["client_secret_basic"],
  scopes_supported: ["openid"],
};
const cookieHeader = (value: string) => `${LINK_COOKIE}=${value}`;
const post = (intent: string, cookie?: string, extra: Record<string, string> = {}) => new Request(config.origin + "/api/mcp/connect", {
  method: "POST",
  headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: config.origin, ...(cookie ? { Cookie: cookieHeader(cookie) } : {}), ...extra },
  body: new URLSearchParams({ intent }),
});
const callback = (state: string, cookie: string) => new Request(config.redirectUri + "?" + new URLSearchParams({ code: "dummy-code", state, iss: issuer }), {
  headers: { Cookie: cookieHeader(cookie) },
});

const browserMocks = vi.hoisted(() => ({
  getUser: vi.fn(), getClaims: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: browserMocks }) }));

describe("link identity and configuration", () => {
  it("keeps data endpoint off during link qualification and requires explicit gates", () => {
    expect(getMcpConfig(env)).toBeNull();
    expect(getLinkConfig({ ...env, BUILDMIND_MCP_LINK_PUBLIC_SUBJECT_VERIFIED: "0" })).toBeNull();
    expect(getLinkConfig({ ...env, BUILDMIND_MCP_LINK_CLIENT_ID: env.BUILDMIND_MCP_CLIENT_ID })).toBeNull();
    expect(getLinkConfig({ ...env, BUILDMIND_MCP_LINK_COOKIE_KEY: "not-strong" })).toBeNull();
    expect(getMcpConfig({ ...env, BUILDMIND_MCP_ENABLED: "1", BUILDMIND_MCP_GRANT_LIFECYCLE_VERIFIED: "1" })).not.toBeNull();
  });
  it("requires a verified existing browser session and rejects OAuth client tokens", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://db.example");
    browserMocks.getUser.mockResolvedValue({ data: { user: { id: USER } }, error: null });
    const claims = { sub: USER, session_id: SESSION, iss: "https://db.example/auth/v1", aud: "authenticated", role: "authenticated", is_anonymous: false };
    browserMocks.getClaims.mockResolvedValue({ data: { claims }, error: null });
    expect(await getBrowserPrincipal()).toEqual(principal);
    browserMocks.getClaims.mockResolvedValue({ data: { claims: { ...claims, client_id: "oauth-client" } }, error: null });
    expect(await getBrowserPrincipal()).toBeNull();
    browserMocks.getClaims.mockResolvedValue({ data: { claims: { ...claims, sub: OTHER } }, error: null });
    expect(await getBrowserPrincipal()).toBeNull();
    browserMocks.getClaims.mockResolvedValue({ data: { claims: { ...claims, iss: issuer } }, error: null });
    expect(await getBrowserPrincipal()).toBeNull();
    vi.unstubAllEnvs();
  });
  it("encrypts and binds state to the exact browser account/session/config and expiry", async () => {
    const now = new Date("2026-12-29T12:00:00Z");
    const { attempt, cookie } = await createAttempt(principal, config, now);
    expect(cookie).not.toContain(attempt.verifier);
    expect(await readAttempt(cookie, principal, config, now)).toEqual(attempt);
    expect(await readAttempt(cookie, { ...principal, userId: OTHER }, config, now)).toBeNull();
    expect(await readAttempt(cookie, { ...principal, sessionId: OTHER_SESSION }, config, now)).toBeNull();
    expect(await readAttempt(cookie, principal, { ...config, linkClientId: "different" }, now)).toBeNull();
    const tampered = cookie.slice(0, -10) + "AAAAAAAAAA";
    expect(await readAttempt(tampered, principal, config, now)).toBeNull();
    expect(await readAttempt(cookie, principal, config, new Date(now.getTime() + 301_000))).toBeNull();
  });
  it("uses the actual SDK for S256 PKCE, state/nonce, exact callback, signed ID proof and rejects wrong proof", async () => {
    const { privateKey, publicKey } = await generateKeyPair("RS256");
    const jwk = { ...await exportJWK(publicKey), kid: "fixture-key", alg: "RS256", use: "sig" };
    const wrongKey = await generateKeyPair("RS256");
    let wrongSignature = false;
    const { attempt } = await createAttempt(principal, config);
    let patch: Record<string, unknown> = {};
    let exchangeBody: URLSearchParams | null = null;
    const fetcher: oidc.CustomFetch = async (input, init) => {
      const url = String(input);
      if (url.includes("/.well-known/openid-configuration")) return Response.json(metadata);
      if (url === metadata.jwks_uri) return Response.json({ keys: [jwk] });
      if (url === metadata.token_endpoint) {
        exchangeBody = new URLSearchParams(String(init.body));
        if (exchangeBody.get("code_verifier") !== attempt.verifier) {
          return Response.json({ error: "invalid_grant" }, { status: 400 });
        }
        const now = Math.floor(Date.now() / 1000);
        const id_token = await new SignJWT({
          iss: issuer, sub: "verified-public-sub", aud: config.linkClientId, iat: now, exp: now + 120, auth_time: now, nonce: attempt.nonce, ...patch,
        }).setProtectedHeader({ alg: "RS256", kid: "fixture-key" }).sign(wrongSignature ? wrongKey.privateKey : privateKey);
        return Response.json({ access_token: "fixture-token-not-real", token_type: "Bearer", id_token });
      }
      throw Error("Unexpected network request");
    };
    const provider = await discoverLinkProvider(config, fetcher);
    const url = await buildLinkAuthorization(attempt, config, provider);
    expect(url.origin).toBe(new URL(issuer).origin);
    expect(url.searchParams.get("scope")).toBe("openid");
    expect(url.searchParams.get("state")).toBe(attempt.state);
    expect(url.searchParams.get("nonce")).toBe(attempt.nonce);
    expect(url.searchParams.get("max_age")).toBe("300");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("code_challenge")).toBe(await oidc.calculatePKCECodeChallenge(attempt.verifier));
    expect(url.searchParams.get("redirect_uri")).toBe(config.redirectUri);
    const cb = canonicalCallback(config.redirectUri + "?code=c&state=" + attempt.state, config, attempt)!;
    expect(await proveIssuerSubject(cb, attempt, config, provider)).toBe("verified-public-sub");
    expect(exchangeBody!.get("redirect_uri")).toBe(config.redirectUri);
    expect(exchangeBody!.get("code_verifier")).toBe(attempt.verifier);
    // Distinct provider instances guarantee nonce/aud negative tests run complete SDK proofs.
    patch = { nonce: "wrong-nonce" };
    await expect(proveIssuerSubject(cb, attempt, config, await discoverLinkProvider(config, fetcher))).rejects.toThrow();
    patch = { aud: config.mcp.clientId };
    await expect(proveIssuerSubject(cb, attempt, config, await discoverLinkProvider(config, fetcher))).rejects.toThrow();
    patch = { auth_time: Math.floor(Date.now() / 1000) - 900 };
    await expect(proveIssuerSubject(cb, attempt, config, await discoverLinkProvider(config, fetcher))).rejects.toThrow();
    patch = {};
    wrongSignature = true;
    await expect(proveIssuerSubject(cb, attempt, config, await discoverLinkProvider(config, fetcher))).rejects.toThrow();
    wrongSignature = false;
    await expect(proveIssuerSubject(cb, { ...attempt, verifier: oidc.randomPKCECodeVerifier() }, config, await discoverLinkProvider(config, fetcher))).rejects.toThrow();
    expect(canonicalCallback(config.redirectUri + "?code=c&state=wrong", config, attempt)).toBeNull();
    expect(canonicalCallback(config.redirectUri + "?code=c&code=d&state=" + attempt.state, config, attempt)).toBeNull();
  });
  it("rejects discovery that relocates endpoints or advertises pairwise-only/non-PKCE identity", async () => {
    for (const bad of [
      { ...metadata, token_endpoint: "https://elsewhere.example/token" },
      { ...metadata, code_challenge_methods_supported: ["plain"] },
      { ...metadata, subject_types_supported: ["pairwise"] },
    ]) await expect(discoverLinkProvider(config, async () => Response.json(bad))).rejects.toThrow();
  });
});

describe("account-link route lifecycle", () => {
  function fixture() {
    let attempt: LinkAttempt | null = null;
    let phase = "none", grant = false, revoked = false;
    let p: BrowserPrincipal | null = principal;
    const match = (a: LinkAttempt) => !!attempt && a.state === attempt.state && a.userId === attempt.userId && a.sessionId === attempt.sessionId;
    const st: LinkStore = {
      begin: vi.fn(async a => { attempt = a; phase = "started"; return true; }),
      claim: vi.fn(async a => { if (!match(a) || phase !== "started") return false; phase = "exchanging"; return true; }),
      verify: vi.fn(async (a, subject) => { if (!match(a) || phase !== "exchanging" || subject !== "verified-public-sub") return false; phase = "verified"; return true; }),
      approve: vi.fn(async a => { if (!match(a) || phase !== "verified" || revoked) return false; grant = true; phase = "none"; return true; }),
      cancel: vi.fn(async a => { if (!match(a)) return false; phase = "none"; return true; }),
      revoke: vi.fn(async () => { grant = false; revoked = true; phase = "none"; return true; }),
      verified: vi.fn(async a => !!match(a) && phase === "verified"),
      status: vi.fn(async () => ({ active: grant, revoked })),
    };
    const deps = {
      principal: async () => p, store: () => st, rate: async () => true,
      authorization: async (a: LinkAttempt) => new URL(issuer + "/authorize?" + new URLSearchParams({ state: a.state })),
      proof: vi.fn(async () => "verified-public-sub"),
    };
    async function begin() {
      const res = await handleLinkPost(post("begin"), config.origin, config, deps);
      expect(res.status).toBe(303);
      const raw = res.headers.get("set-cookie")!;
      expect(raw).toContain("HttpOnly");
      expect(raw).toContain("Secure");
      expect(raw.toLowerCase()).toContain("samesite=lax");
      const cookie = raw.split(";")[0].split("=")[1];
      return { cookie, state: new URL(res.headers.get("location")!).searchParams.get("state")! };
    }
    return { deps, st, begin, switchUser: (user: BrowserPrincipal | null) => { p = user; }, isGranted: () => grant };
  }
  it("requires exact origin and session; rejects injected bearer and unrelated user/session callback or consent", async () => {
    const f = fixture();
    expect((await handleLinkPost(post("begin", undefined, { Origin: "https://evil.example" }), config.origin, config, f.deps)).status).toBe(403);
    expect((await handleLinkPost(post("disconnect", undefined, { Authorization: "Bearer mcp-token" }), config.origin, config, f.deps)).status).toBe(403);
    expect((await handleLinkPost(post("begin", undefined, { Host: "evil.example" }), config.origin, config, f.deps)).status).toBe(403);
    const { cookie, state } = await f.begin();
    f.switchUser({ ...principal, userId: OTHER });
    expect((await handleLinkCallback(callback(state, cookie), config, f.deps)).headers.get("location")).toContain("connection_failed");
    expect(f.deps.proof).not.toHaveBeenCalled();
    expect((await handleLinkPost(post("approve", cookie), config.origin, config, f.deps)).headers.get("location")).toContain("connection_failed");
    f.switchUser({ ...principal, sessionId: OTHER_SESSION });
    expect((await handleLinkCallback(callback(state, cookie), config, f.deps)).headers.get("location")).toContain("connection_failed");
    expect(f.deps.proof).not.toHaveBeenCalled();
  });
  it("creates no grant on GET or before explicit approval, claims callback once and revokes independently", async () => {
    const f = fixture();
    const { cookie, state } = await f.begin();
    expect(f.isGranted()).toBe(false);
    expect((await handleLinkPost(post("approve", cookie), config.origin, config, f.deps)).headers.get("location")).toContain("connection_failed");
    expect(f.isGranted()).toBe(false);
    expect((await handleLinkCallback(callback(state, cookie), config, f.deps)).headers.get("location")).toContain("review");
    expect(f.isGranted()).toBe(false);
    expect((await handleLinkCallback(callback(state, cookie), config, f.deps)).headers.get("location")).toContain("connection_failed");
    expect(f.deps.proof).toHaveBeenCalledTimes(1);
    expect((await handleLinkPost(post("approve", cookie), config.origin, config, f.deps)).headers.get("location")).toContain("connected");
    expect(f.isGranted()).toBe(true);
    expect((await handleLinkPost(post("approve", cookie), config.origin, config, f.deps)).headers.get("location")).toContain("connection_failed");
    expect((await handleLinkPost(post("disconnect"), config.origin, null, f.deps)).headers.get("location")).toContain("disconnected");
    expect(f.isGranted()).toBe(false);
    const again = await f.begin();
    expect((await handleLinkCallback(callback(again.state, again.cookie), config, f.deps)).headers.get("location")).toContain("review");
    expect((await handleLinkPost(post("approve", again.cookie), config.origin, config, f.deps)).headers.get("location")).toContain("connection_failed");
    expect(f.isGranted()).toBe(false);
  });
  it("fails closed on revocation racing callback and when no session", async () => {
    const f = fixture();
    const { cookie, state } = await f.begin();
    await handleLinkPost(post("disconnect"), config.origin, null, f.deps);
    expect((await handleLinkCallback(callback(state, cookie), config, f.deps)).headers.get("location")).toContain("connection_failed");
    expect(f.deps.proof).not.toHaveBeenCalled();
    f.switchUser(null);
    expect((await handleLinkPost(post("disconnect"), config.origin, null, f.deps)).status).toBe(401);
  });
});
