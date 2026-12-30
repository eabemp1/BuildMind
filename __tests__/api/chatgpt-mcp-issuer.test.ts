import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFileSync, readdirSync } from "node:fs";
import { AddressInfo } from "node:net";
import { createLocalJWKSet, decodeProtectedHeader, exportJWK, generateKeyPair, jwtVerify } from "jose";
import * as oidc from "openid-client";
import { PGlite } from "@electric-sql/pglite";
import type Provider from "oidc-provider";
import type { SupabaseClient } from "@supabase/supabase-js";
import { makeIssuerStorage, familyDigest } from "@/lib/server/mcp/issuer/store";
import { makeIssuerHandler } from "@/lib/server/mcp/issuer/http";
import { getIssuerRuntime } from "@/lib/server/mcp/issuer/runtimeConfig";
import { createIssuerProvider, type IssuerPolicy } from "@/lib/server/mcp/issuer/provider";
import { findMcpPrincipal, verifyMcpIdentity } from "@/lib/server/mcp/auth";
import { MCP_SCOPE, type McpConfig } from "@/lib/server/mcp/config";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const mongo = new PGlite();
let subjectA: string, subjectB: string;
let selected: string | null = A;
let browserSession = "aaaaaaaa-0000-4000-8000-000000000001";
let handler: ReturnType<typeof makeIssuerHandler>;
let provider: Provider;
let server: ReturnType<typeof createServer>;
let policy: IssuerPolicy;
let store: ReturnType<typeof makeIssuerStorage>;
let publicKeys: ReturnType<typeof createLocalJWKSet>;
let resourceConfig: McpConfig;
const mount = "/api/mcp-issuer";

// Same SQL RPCs the Supabase adapter uses, against isolated embedded PostgreSQL.
async function rpc(name: string, parameters: Record<string, unknown>): Promise<unknown> {
  if (!/^mcp_issuer_[a-z_]+$/.test(name)) throw Error("Unexpected RPC");
  const pairs = Object.entries(parameters);
  const args = pairs.map(([key], i) => {
    if (!/^p_[a-z_]+$/.test(key)) throw Error("Unexpected argument");
    return key + "=>$" + (i + 1);
  }).join(",");
  const query = name === "mcp_issuer_find" ? `SELECT * FROM public.${name}(${args})` : `SELECT public.${name}(${args}) as result`;
  const result = await mongo.query(query, pairs.map(([, v]) => v));
  return name === "mcp_issuer_find" ? result.rows : (result.rows[0] as { result: unknown }).result;
}
async function consent(userId: string, subject: string) {
  await mongo.query("INSERT INTO public.chatgpt_mcp_grants(issuer,subject,client_id,user_id,granted_at) VALUES($1,$2,$3,$4,clock_timestamp()-interval '2 seconds')",
    [policy.issuer, subject, policy.mcpClientId, userId]);
}
function fakeSupabase(): SupabaseClient {
  return {
    from(table: string) {
      if (table !== "chatgpt_mcp_grants") throw Error("unexpected data read");
      const filter: Record<string, unknown> = {};
      const query = {
        select: () => query,
        eq: (k: string, v: unknown) => { filter[k] = v; return query; },
        is: (k: string, v: unknown) => { filter[k] = v; return query; },
        async maybeSingle() {
          const result = await mongo.query("SELECT user_id,granted_at::text FROM public.chatgpt_mcp_grants WHERE issuer=$1 AND subject=$2 AND client_id=$3 AND revoked_at IS NULL",
            [filter.issuer, filter.subject, filter.client_id]);
          return { data: result.rows[0] ?? null, error: null };
        },
      };
      return query;
    },
    async rpc(name: string, args: Record<string, unknown>) {
      try { return { data: await rpc(name, args), error: null }; }
      catch { return { data: null, error: "unavailable" }; }
    },
  } as unknown as SupabaseClient;
}
async function principalFor(token: string) {
  const identity = await verifyMcpIdentity(token, resourceConfig, publicKeys);
  return identity ? findMcpPrincipal(fakeSupabase(), identity) : null;
}
function mountHandler() {
  const runtime = {
    policy,
    storage: { issuer: policy.issuer, mcpClientId: policy.mcpClientId, linkClientId: policy.linkClientId, encryptionKey: Buffer.alloc(32, 7) },
    csrfKey: Buffer.alloc(32, 8), trustHttpsProxy: false,
  };
  handler = makeIssuerHandler(runtime, {
    provider,
    principal: async () => selected ? { userId: selected, sessionId: browserSession } : null,
    subject: store.subject,
    claim: store.claimInteraction,
    granted: async (userId, subject) => !!(await mongo.query(
      "SELECT 1 FROM public.chatgpt_mcp_grants WHERE issuer=$1 AND client_id=$2 AND user_id=$3 AND subject=$4 AND revoked_at IS NULL",
      [policy.issuer, policy.mcpClientId, userId, subject])).rows.length,
    rate: async () => true,
  }, true);
}
async function route(req: IncomingMessage, res: ServerResponse) {
  await handler(req, res);
}
function request(method: string, url: string, params?: URLSearchParams, cookie?: string) {
  return fetch(url, {
    method, redirect: "manual",
    headers: { ...(params ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
      ...(cookie ? { cookie } : {}), ...(method === "POST" && new URL(url).pathname.startsWith(mount + "/interaction/") ? { Origin: new URL(policy.issuer).origin } : {}) },
    body: params,
  });
}
function cookieJar() {
  const values = new Map<string, { value: string; path: string }>();
  return {
    apply(response: Response) {
      for (const entry of response.headers.getSetCookie()) {
        const [head, ...attrs] = entry.split(";");
        const index = head.indexOf("=");
        const name = head.slice(0, index), value = head.slice(index + 1);
        const path = attrs.find(x => /^\s*path=/i.test(x))?.trim().split("=")[1] ?? "/";
        if (!value) values.delete(name);
        else values.set(name, { value, path });
      }
    },
    for(url: string) {
      const p = new URL(url).pathname;
      return [...values].filter(([, v]) => p.startsWith(v.path)).map(([k, v]) => k + "=" + v.value).join("; ");
    },
  };
}
async function authorize(client = policy.mcpClientId) {
  const verifier = oidc.randomPKCECodeVerifier();
  const state = oidc.randomState();
  const url = new URL(policy.issuer + "/authorize");
  const redirect = client === policy.mcpClientId ? policy.mcpRedirectUri : policy.linkRedirectUri;
  const nonce = oidc.randomNonce();
  const params = {
    client_id: client, redirect_uri: redirect, response_type: "code",
    scope: client === policy.mcpClientId ? `openid offline_access ${MCP_SCOPE}` : "openid",
    state, nonce, prompt: "login consent",
    code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
    code_challenge_method: "S256",
    ...(client === policy.mcpClientId ? { resource: policy.resource } : {}),
  };
  url.search = new URLSearchParams(params).toString();
  const jar = cookieJar();
  let next = url.href, interactions = 0;
  for (let i = 0; i < 12; i++) {
    let res = await request("GET", next, undefined, jar.for(next));
    jar.apply(res);
    if (new URL(next).pathname.startsWith(mount + "/interaction/")) {
      expect(res.status).toBe(200);
      const html = await res.text();
      const proof = /name='csrf' value='([A-Za-z0-9_-]+)'/.exec(html)?.[1];
      expect(proof).toBeTruthy();
      interactions++;
      // Explicitly approve the synthetic interaction rather than letting a GET mint a grant.
      res = await request("POST", next, new URLSearchParams({ action: "approve", csrf: proof! }), jar.for(next));
      jar.apply(res);
    }
    const location = res.headers.get("location");
    if (!location) throw Error("issuer did not continue unexpected status " + res.status + " path " + new URL(next).pathname);
    next = new URL(location, policy.issuer).href;
    if (next.startsWith(redirect + "?")) {
      const callback = new URL(next);
      expect(callback.searchParams.get("error")).toBeNull();
      expect(callback.searchParams.get("state")).toBe(state);
      expect(callback.searchParams.get("code")).toBeTruthy();
      expect(interactions).toBeGreaterThan(1);
      return { code: callback.searchParams.get("code")!, verifier, nonce };
    }
    expect(new URL(next).origin).toBe(new URL(policy.issuer).origin);
  }
  throw Error("interaction did not finish");
}
async function startInteraction(prompt = "login consent") {
  const start = new URL(policy.issuer + "/authorize");
  start.search = new URLSearchParams({
    client_id: policy.mcpClientId, redirect_uri: policy.mcpRedirectUri, response_type: "code",
    scope: "openid offline_access " + MCP_SCOPE, resource: policy.resource, state: "fixture-state",
    nonce: oidc.randomNonce(), prompt,
    code_challenge: await oidc.calculatePKCECodeChallenge(oidc.randomPKCECodeVerifier()), code_challenge_method: "S256",
  }).toString();
  const jar = cookieJar();
  const response = await request("GET", start.href);
  jar.apply(response);
  return { jar, response, next: new URL(response.headers.get("location")!, policy.issuer).href };
}
async function browserGet(flow: Awaited<ReturnType<typeof startInteraction>>) {
  const response = await request("GET", flow.next, undefined, flow.jar.for(flow.next));
  flow.jar.apply(response);
  const html = await response.text();
  return { response, html, proof: /name='csrf' value='([A-Za-z0-9_-]+)'/.exec(html)?.[1] };
}
async function browserPost(flow: Awaited<ReturnType<typeof startInteraction>>, proof: string, action = "approve", origin = new URL(policy.issuer).origin) {
  const response = await fetch(flow.next, { method: "POST", redirect: "manual",
    headers: { cookie: flow.jar.for(flow.next), Origin: origin, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ action, csrf: proof }),
  });
  flow.jar.apply(response);
  return response;
}
async function nextInteraction(flow: Awaited<ReturnType<typeof startInteraction>>, response: Response) {
  flow.next = new URL(response.headers.get("location")!, policy.issuer).href;
  const resume = await request("GET", flow.next, undefined, flow.jar.for(flow.next));
  flow.jar.apply(resume);
  expect(resume.status).toBe(303);
  flow.next = new URL(resume.headers.get("location")!, policy.issuer).href;
  return browserGet(flow);
}
async function codeToken(code: string, verifier: string) {
  return request("POST", policy.issuer + "/token", new URLSearchParams({
    grant_type: "authorization_code", client_id: policy.mcpClientId,
    code, code_verifier: verifier, redirect_uri: policy.mcpRedirectUri, resource: policy.resource,
  }));
}
async function refresh(refreshToken: string) {
  return request("POST", policy.issuer + "/token", new URLSearchParams({
    grant_type: "refresh_token", client_id: policy.mcpClientId, refresh_token: refreshToken, resource: policy.resource,
  }));
}
async function freshTokens() {
  const auth = await authorize();
  const response = await codeToken(auth.code, auth.verifier);
  const tokens = await response.json();
  expect(tokens.error, tokens.error_description).toBeUndefined();
  expect(response.status).toBe(200);
  expect(tokens.access_token).toBeTruthy();
  expect(tokens.refresh_token).toBeTruthy();
  return tokens as { access_token: string; refresh_token: string; expires_in: number };
}
beforeAll(async () => {
  await mongo.exec("CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY); CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;");
  await mongo.query("INSERT INTO auth.users VALUES($1),($2)", [A, B]);
  for (const migration of [
    "20260510000000_ip_rate_limits.sql",
    "20261229000000_chatgpt_mcp_grants.sql",
    "20261229001000_chatgpt_mcp_account_link.sql",
    "20261229002000_chatgpt_mcp_issuer_store.sql",
    "20261229003000_chatgpt_mcp_issuer_interactions.sql",
    "20261229004000_chatgpt_mcp_issuer_prune_bounded.sql",
    "20261229005000_mcp_shared_rate_limit_service_role.sql",
  ]) await mongo.exec(readFileSync("supabase/migrations/" + migration, "utf8"));
  server = createServer((req, res) => { void route(req, res); });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const root = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const { privateKey } = await generateKeyPair("RS256", { extractable: true });
  const jwk = { ...await exportJWK(privateKey), use: "sig", alg: "RS256", kid: "fixture-key" };
  const second = await generateKeyPair("RS256", { extractable: true });
  const nextKey = { ...await exportJWK(second.privateKey), use: "sig", alg: "RS256", kid: "fixture-next-key" };
  policy = {
    issuer: root + mount, resource: root + "/api/mcp", mcpClientId: "fixture-chatgpt-client",
    mcpRedirectUri: "https://chatgpt.com/connector_platform_oauth_redirect",
    linkClientId: "fixture-link-client", linkRedirectUri: root + "/api/mcp/connect/callback",
    linkClientSecret: "test-only-fixture-link-client-secret-not-real",
    jwks: { keys: [jwk, nextKey] }, cookieKeys: ["fixture-only-cookie-signing-key-long-enough-abcdef123456789"],
  };
  resourceConfig = { issuer: policy.issuer, resource: policy.resource, metadata: root + "/.well-known/oauth-protected-resource/api/mcp",
    jwks: new URL(policy.issuer + "/jwks"), clientId: policy.mcpClientId, allowedOrigins: new Set([root]),
    firstPartyIssuer: true };
  store = makeIssuerStorage({ issuer: policy.issuer, mcpClientId: policy.mcpClientId, linkClientId: policy.linkClientId, encryptionKey: Buffer.alloc(32, 7) }, rpc);
  subjectA = await store.subject(A); subjectB = await store.subject(B);
  await consent(A, subjectA); await consent(B, subjectB);
  provider = createIssuerProvider(policy, store, true);
  mountHandler();
  const jwksResponse = await request("GET", policy.issuer + "/jwks");
  const keys = await jwksResponse.json();
  publicKeys = createLocalJWKSet(keys);
}, 20000);
afterAll(async () => {
  if (server) await new Promise<void>(resolve => { server.closeAllConnections?.(); server.close(() => resolve()); });
  await mongo.close();
});
describe.sequential("first-party SDK issuer protocol and durable lifecycle", () => {
  it("publishes mounted discovery/JWKS, no private key, no dynamic registration or client credentials", async () => {
    const res = await request("GET", policy.issuer + "/.well-known/openid-configuration");
    expect(res.status).toBe(200);
    const meta = await res.json();
    expect(meta.issuer).toBe(policy.issuer);
    expect(meta.authorization_endpoint).toBe(policy.issuer + "/authorize");
    for (const path of ["/.well-known/oauth-authorization-server/api/mcp-issuer", "/.well-known/openid-configuration/api/mcp-issuer"]) {
      const alias = await request("GET", new URL(path, policy.issuer).href);
      expect(alias.status).toBe(200);
      expect((await alias.json()).issuer).toBe(policy.issuer);
    }
    expect(meta.token_endpoint).toBe(policy.issuer + "/token");
    expect(meta.jwks_uri).toBe(policy.issuer + "/jwks");
    expect(meta.code_challenge_methods_supported).toEqual(["S256"]);
    expect(meta.authorization_response_iss_parameter_supported).toBe(true);
    expect(meta.token_endpoint_auth_methods_supported).toContain("none");
    expect(meta.scopes_supported).toContain("offline_access");
    expect(meta.scopes_supported).toContain(MCP_SCOPE);
    expect(meta.response_modes_supported).toEqual(["query"]);
    // All rendered UI remains App Router. The Pages API route must not
    // introduce a rendered page relying on nullable Pages navigation hooks.
    expect(readdirSync("pages")).toEqual(["api"]);
    expect(meta.grant_types_supported).not.toContain("client_credentials");
    expect(meta.registration_endpoint).toBeUndefined();
    const jwks = await (await request("GET", policy.issuer + "/jwks")).json();
    expect(jwks.keys).toHaveLength(2);
    for (const key of jwks.keys) for (const field of ["d", "p", "q", "dp", "dq", "qi"]) expect(key).not.toHaveProperty(field);
    expect(jwks.keys[0].kid).toBe("fixture-key");
    expect((await request("POST", policy.issuer + "/token", new URLSearchParams({ client_id: policy.mcpClientId, grant_type: "client_credentials" }))).status).toBe(400);
  });
  it("requires independent first-party release flags and separate secrets for a canonical HTTPS mount", () => {
    const origin = "https://buildmind.example";
    const env = {
      BUILDMIND_MCP_FIRST_PARTY_ISSUER_ENABLED: "1", BUILDMIND_MCP_ISSUER_ISOLATED: "1",
      BUILDMIND_MCP_ACCOUNT_LINK_ENABLED: "1", BUILDMIND_MCP_LINK_PUBLIC_SUBJECT_VERIFIED: "1",
      NEXT_PUBLIC_SUPABASE_URL: "https://db.example", NEXT_PUBLIC_SUPABASE_ANON_KEY: "fixture",
      SUPABASE_SERVICE_ROLE_KEY: "fixture", BUILDMIND_MCP_ISSUER: origin + mount,
      BUILDMIND_MCP_JWKS_URL: origin + mount + "/jwks", BUILDMIND_MCP_RESOURCE: origin + "/api/mcp",
      BUILDMIND_MCP_CLIENT_ID: policy.mcpClientId, BUILDMIND_MCP_CLIENT_REDIRECT_URI: policy.mcpRedirectUri,
      BUILDMIND_MCP_LINK_CLIENT_ID: policy.linkClientId, BUILDMIND_MCP_LINK_CLIENT_SECRET: policy.linkClientSecret,
      BUILDMIND_MCP_ISSUER_STORE_KEY: Buffer.alloc(32, 1).toString("base64url"),
      BUILDMIND_MCP_ISSUER_CSRF_KEY: Buffer.alloc(32, 2).toString("base64url"),
      BUILDMIND_MCP_LINK_COOKIE_KEY: Buffer.alloc(32, 3).toString("base64url"),
      BUILDMIND_MCP_ISSUER_COOKIE_KEYS_JSON: JSON.stringify([Buffer.alloc(32, 4).toString("base64url")]),
      BUILDMIND_MCP_ISSUER_JWKS_JSON: JSON.stringify(policy.jwks)
    };
    expect(getIssuerRuntime(env)?.policy.issuer).toBe(origin + mount);
    for (const patch of [
      { BUILDMIND_MCP_FIRST_PARTY_ISSUER_ENABLED: "0" },
      { BUILDMIND_MCP_CLIENT_REDIRECT_URI: "https://attacker.invalid/callback" },
      { BUILDMIND_MCP_ISSUER: "https://other.example/api/mcp-issuer" },
      { BUILDMIND_MCP_ISSUER_CSRF_KEY: env.BUILDMIND_MCP_ISSUER_STORE_KEY },
      { BUILDMIND_MCP_ISSUER_JWKS_JSON: "{}" },
    ]) expect(getIssuerRuntime({ ...env, ...patch })).toBeNull();
  });
  it("stores only encrypted protocol payloads; denies role access and raw-ID lookup", async () => {
    const grant = new provider.Grant({ accountId: subjectA, clientId: policy.mcpClientId });
    grant.addOIDCScope("openid offline_access"); grant.addResourceScope(policy.resource, MCP_SCOPE);
    const id = await grant.save();
    const row = (await mongo.query("SELECT object_hash,payload_cipher FROM public.chatgpt_mcp_issuer_objects WHERE model='Grant' AND object_hash=$1", [familyDigest(id)])).rows[0] as Record<string, string>;
    expect(row.object_hash).not.toBe(id);
    expect(row.payload_cipher).not.toContain(id);
    expect(row.payload_cipher).not.toContain(subjectA);
    for (const role of ["anon", "authenticated"]) {
      await mongo.exec("SET ROLE " + role);
      try {
        await expect(mongo.query("SELECT * FROM public.chatgpt_mcp_issuer_objects")).rejects.toThrow();
        await expect(mongo.query("SELECT public.mcp_issuer_family_active($1,$2,$3,$4)", [policy.issuer, familyDigest(id), subjectA, policy.mcpClientId])).rejects.toThrow();
        await expect(mongo.query("SELECT public.mcp_issuer_revoke_family($1,$2)", [policy.issuer, familyDigest(id)])).rejects.toThrow();
        await expect(mongo.query("SELECT public.mcp_issuer_subject($1)", [A])).rejects.toThrow();
        await expect(mongo.query("SELECT public.mcp_issuer_claim_interaction($1,$2,false)", [policy.issuer, familyDigest(id)])).rejects.toThrow();
      } finally { await mongo.exec("RESET ROLE"); }
    }
    await grant.destroy();
  });
  it("keeps shared limiter service-only without changing its successful counter contract", async () => {
    for (const role of ["anon","authenticated"]) {
      await mongo.exec("SET ROLE " + role);
      try {
        await expect(mongo.query("SELECT public.rate_limit_check_and_increment('mcp-issuer:global',60,1)")).rejects.toThrow();
        await expect(mongo.query("SELECT * FROM public.ip_rate_limits")).rejects.toThrow();
        await expect(mongo.query("SELECT public.mcp_issuer_prune_expired($1,1)",[policy.issuer])).rejects.toThrow();
      } finally { await mongo.exec("RESET ROLE"); }
    }
    await mongo.exec("SET ROLE service_role");
    try {
      for (const expected of [1,2,-1]) {
        const result = await mongo.query("SELECT public.rate_limit_check_and_increment('mcp-fixture:acl',3600,2) AS n");
        expect(result.rows[0]).toEqual({n:expected});
      }
    } finally { await mongo.exec("RESET ROLE"); }
  });
  it("prunes bounded total rows, retains tombstones and never cascades extra payloads", async () => {
    const cleanup = policy.issuer + "/cleanup-fixture", other = cleanup + "/other";
    const f = "a".repeat(64), recent = "b".repeat(64);
    for (const [hash,expiry] of [[f,"4 days"],[recent,"36 hours"]]) {
      await mongo.query("INSERT INTO public.chatgpt_mcp_issuer_families(issuer,family_hash,user_id,subject,client_id,requires_consent,created_at,expires_at,revoked_at) VALUES($1,$2,$3,$4,$5,false,clock_timestamp()-interval '5 days',clock_timestamp()-$6::interval,clock_timestamp()-$6::interval)",[cleanup,hash,A,subjectA,policy.linkClientId,expiry]);
    }
    for (const hash of ["c","d","e"].map(x=>x.repeat(64))) {
      await mongo.query("INSERT INTO public.chatgpt_mcp_issuer_objects(issuer,model,object_hash,payload_cipher,family_hash,user_id,expires_at) VALUES($1,'RefreshToken',$2,'fixture-encrypted-payload',$3,$4,clock_timestamp()-interval '4 days')",[cleanup,hash,f,A]);
    }
    await mongo.query("INSERT INTO public.chatgpt_mcp_issuer_objects(issuer,model,object_hash,payload_cipher,expires_at) VALUES($1,'Session',$2,'fixture-encrypted-payload',clock_timestamp()-interval '4 days'),($3,'Session',$4,'fixture-encrypted-payload',clock_timestamp()+interval '1 hour')",[other,"f".repeat(64),cleanup,"1".repeat(64)]);
    const prune = async (limit: number | null) => (await mongo.query("SELECT public.mcp_issuer_prune_expired($1,$2) AS n",[cleanup,limit])).rows[0];
    for (const invalid of [null,0,-1,501]) expect(await prune(invalid)).toEqual({n:0});
    expect(await prune(2)).toEqual({n:2});
    expect((await mongo.query("SELECT count(*)::int AS n FROM public.chatgpt_mcp_issuer_families WHERE issuer=$1 AND family_hash=$2",[cleanup,f])).rows[0]).toEqual({n:1});
    expect(await prune(2)).toEqual({n:2});
    expect(await prune(2)).toEqual({n:0});
    expect((await mongo.query("SELECT family_hash FROM public.chatgpt_mcp_issuer_families WHERE issuer=$1",[cleanup])).rows).toEqual([{family_hash:recent}]);
    expect((await mongo.query("SELECT object_hash FROM public.chatgpt_mcp_issuer_objects WHERE issuer=$1",[cleanup])).rows).toEqual([{object_hash:"1".repeat(64)}]);
    expect((await mongo.query("SELECT object_hash FROM public.chatgpt_mcp_issuer_objects WHERE issuer=$1",[other])).rows).toEqual([{object_hash:"f".repeat(64)}]);
  });
  it("forces native authentication and explicit consent, with no GET grant or prompt=none bypass", async () => {
    const before = (await mongo.query("SELECT COUNT(*)::int AS n FROM public.chatgpt_mcp_issuer_families")).rows;
    const flow = await startInteraction();
    selected = null;
    try {
      const signedOut = await browserGet(flow);
      expect(signedOut.response.status).toBe(401);
      expect(signedOut.html).toContain("/auth/login");
      expect(signedOut.proof).toBeUndefined();
    } finally { selected = A; }
    const login = await browserGet(flow);
    expect(login.response.status).toBe(200);
    expect(login.html).toContain("Confirm your BuildMind sign-in");
    expect((await browserPost(flow, "invalid-csrf")).status).toBe(403);
    expect((await browserPost(flow, login.proof!, "approve", "https://attacker.invalid")).status).toBe(403);
    const consentPage = await nextInteraction(flow, await browserPost(flow, login.proof!));
    expect(consentPage.response.status).toBe(200);
    expect(consentPage.html).toContain("Approve read-only ChatGPT access");
    expect((await mongo.query("SELECT COUNT(*)::int AS n FROM public.chatgpt_mcp_issuer_families")).rows).toEqual(before);
    const denied = await browserPost(flow, consentPage.proof!, "deny");
    const resume = new URL(denied.headers.get("location")!, policy.issuer).href;
    const rejected = await request("GET", resume, undefined, flow.jar.for(resume));
    expect(new URL(rejected.headers.get("location")!).searchParams.get("error")).toBe("access_denied");
    expect((await mongo.query("SELECT COUNT(*)::int AS n FROM public.chatgpt_mcp_issuer_families")).rows).toEqual(before);
    const silent = await startInteraction("none");
    const error = new URL(silent.response.headers.get("location")!);
    expect(error.searchParams.has("code")).toBe(false);
    expect(error.searchParams.get("error")).toBe("login_required");
  });
  it("rejects switched account, replaced session, concurrent approval and resumed POST replay", async () => {
    const flow = await startInteraction();
    const login = await browserGet(flow);
    selected = B;
    try { expect((await browserPost(flow, login.proof!)).status).toBe(403); }
    finally { selected = A; }
    const originalSession = browserSession;
    browserSession = "bbbbbbbb-0000-4000-8000-000000000001";
    try { expect((await browserPost(flow, login.proof!)).status).toBe(403); }
    finally { browserSession = originalSession; }
    const approvals = await Promise.all([browserPost(flow, login.proof!), browserPost(flow, login.proof!)]);
    expect(approvals.map(r => r.status).sort()).toEqual([303, 409]);
    const consentPage = await nextInteraction(flow, approvals.find(r => r.status === 303)!);
    selected = B;
    try { expect((await browserGet(flow)).response.status).toBe(403); }
    finally { selected = A; }
    browserSession = "bbbbbbbb-0000-4000-8000-000000000002";
    try { expect((await browserPost(flow, consentPage.proof!)).status).toBe(403); }
    finally { browserSession = originalSession; }
    const approved = await browserPost(flow, consentPage.proof!);
    expect(approved.status).toBe(303);
    const resume = new URL(approved.headers.get("location")!, policy.issuer).href;
    selected = B;
    try { expect((await request("GET", resume, undefined, flow.jar.for(resume))).status).toBe(403); }
    finally { selected = A; }
    const results = await Promise.all([request("GET", resume, undefined, flow.jar.for(resume)), request("GET", resume, undefined, flow.jar.for(resume))]);
    const codes = results.filter(r => r.status === 303 && r.headers.get("location")?.includes("code="));
    expect(codes).toHaveLength(1);
    expect(results.filter(r => r.status >= 400)).toHaveLength(1);
    expect((await browserPost(flow, consentPage.proof!)).status).toBeGreaterThanOrEqual(400);
  });
  it("refuses consent without a live app grant, even with a valid native session", async () => {
    await mongo.query("DELETE FROM public.chatgpt_mcp_grants WHERE user_id=$1", [B]);
    selected = B;
    try {
      const flow = await startInteraction();
      const login = await browserGet(flow);
      const denied = await nextInteraction(flow, await browserPost(flow, login.proof!));
      expect(denied.response.status).toBe(403);
      expect(denied.html).toContain("/settings/chatgpt");
      expect(denied.proof).toBeUndefined();
    } finally { selected = A; await consent(B, subjectB); }
  });
  it("requires S256 PKCE, exact registered redirect/resource, and issues a bounded resource token", async () => {
    const auth = await authorize();
    const bad = await codeToken(auth.code, oidc.randomPKCECodeVerifier());
    const badBody = await bad.json();
    expect(badBody.error, badBody.error_description).toBe("invalid_grant");
    const good = await codeToken(auth.code, auth.verifier);
    const token = await good.json();
    expect(good.status).toBe(200);
    const identity = await verifyMcpIdentity(token.access_token, resourceConfig, publicKeys);
    expect(identity).toMatchObject({ subject: subjectA, clientId: policy.mcpClientId, familyHash: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect(token.expires_in).toBeLessThanOrEqual(300);
    expect(await principalFor(token.access_token)).toEqual({ userId: A });
    // A consumed code cannot create a second grant; reuse revokes the family.
    const replay = await codeToken(auth.code, auth.verifier);
    expect((await replay.json()).error).toBe("invalid_grant");
    expect(await principalFor(token.access_token)).toBeNull();
    const base = { client_id: policy.mcpClientId, redirect_uri: policy.mcpRedirectUri, response_type: "code",
      scope: MCP_SCOPE, state: "fixture-state", resource: policy.resource,
      code_challenge: await oidc.calculatePKCECodeChallenge(oidc.randomPKCECodeVerifier()), code_challenge_method: "S256" };
    for (const patch of [
      { redirect_uri: "https://attacker.invalid" },
      { client_id: "unregistered" },
      { resource: "https://wrong-resource.invalid/api/mcp" },
      { code_challenge: "", code_challenge_method: "" },
      { code_challenge_method: "plain" },
    ]) {
      const badAuth = new URL(policy.issuer + "/authorize");
      badAuth.search = new URLSearchParams({ ...base, ...patch }).toString();
      const rejected = await request("GET", badAuth.href);
      const location = rejected.headers.get("location");
      expect(location === null || new URL(location).origin === new URL(policy.mcpRedirectUri).origin).toBe(true);
      if (location) {
        expect(new URL(location).searchParams.has("error")).toBe(true);
        expect(new URL(location).searchParams.has("code")).toBe(false);
      } else expect(rejected.status).toBeGreaterThanOrEqual(400);
    }
  });
  it("proves the two distinct fixed clients share the same pseudonymous public subject", async () => {
    const link = await authorize(policy.linkClientId);
    const response = await fetch(policy.issuer + "/token", {
      method: "POST", redirect: "manual",
      headers: { "Content-Type": "application/x-www-form-urlencoded",
        Authorization: "Basic " + Buffer.from(policy.linkClientId + ":" + policy.linkClientSecret).toString("base64") },
      body: new URLSearchParams({ grant_type: "authorization_code", code: link.code,
        code_verifier: link.verifier, redirect_uri: policy.linkRedirectUri }),
    });
    const proof = await response.json();
    expect(response.status, proof.error_description).toBe(200);
    expect(proof.refresh_token).toBeUndefined();
    const claims = await jwtVerify(proof.id_token, publicKeys, { issuer: policy.issuer, audience: policy.linkClientId, algorithms: ["RS256"] });
    expect(claims.payload.sub).toBe(subjectA);
    expect(claims.payload.nonce).toBe(link.nonce);
    const mcp = await freshTokens();
    expect((await verifyMcpIdentity(mcp.access_token, resourceConfig, publicKeys))?.subject).toBe(claims.payload.sub);
    expect(await principalFor(proof.access_token)).toBeNull();
  });
  it("keeps the old verification key while rotation and provider restart select the new signing key", async () => {
    const prior = await freshTokens();
    expect(decodeProtectedHeader(prior.access_token).kid).toBe("fixture-key");
    policy = { ...policy, jwks: { keys: [...policy.jwks.keys].reverse() } };
    provider = createIssuerProvider(policy, store, true);
  mountHandler();
    const keys = await (await request("GET", policy.issuer + "/jwks")).json();
    publicKeys = createLocalJWKSet(keys);
    expect(keys.keys.map((k: { kid: string }) => k.kid)).toEqual(expect.arrayContaining(["fixture-key", "fixture-next-key"]));
    expect(await principalFor(prior.access_token)).toEqual({ userId: A });
    const renewed = await refresh(prior.refresh_token);
    const tokens = await renewed.json();
    expect(renewed.status, tokens.error_description).toBe(200);
    expect(decodeProtectedHeader(tokens.access_token).kid).toBe("fixture-next-key");
    expect(await principalFor(tokens.access_token)).toEqual({ userId: A });
  });
  it("rotates refresh tokens and an old-token replay revokes the JWT family", async () => {
    const t1 = await freshTokens();
    expect(await principalFor(t1.access_token)).toEqual({ userId: A });
    const r = await refresh(t1.refresh_token);
    const t2 = await r.json();
    expect(r.status).toBe(200);
    expect(t2.refresh_token).not.toBe(t1.refresh_token);
    expect(await principalFor(t2.access_token)).toEqual({ userId: A });
    expect((await (await refresh(t1.refresh_token)).json()).error).toBe("invalid_grant");
    expect((await (await refresh(t2.refresh_token)).json()).error).toBe("invalid_grant");
    expect(await principalFor(t1.access_token)).toBeNull();
    expect(await principalFor(t2.access_token)).toBeNull();
  });
  it("concurrent refresh claims cannot spawn a surviving family; revoke is durable", async () => {
    const t = await freshTokens();
    const concurrent = await Promise.all([refresh(t.refresh_token), refresh(t.refresh_token)]);
    const successes = [];
    for (const r of concurrent) {
      const body = await r.json();
      if (r.ok) successes.push(body);
      else expect(body.error).toBe("invalid_grant");
    }
    expect(successes.length).toBeLessThanOrEqual(1);
    expect(await principalFor(t.access_token)).toBeNull();
    for (const result of successes) {
      expect(await principalFor(result.access_token)).toBeNull();
      expect((await (await refresh(result.refresh_token)).json()).error).toBe("invalid_grant");
    }
    const fresh = await freshTokens();
    const revoke = await request("POST", policy.issuer + "/revoke", new URLSearchParams({
      client_id: policy.mcpClientId, token: fresh.refresh_token, token_type_hint: "refresh_token",
    }));
    expect(revoke.status).toBe(200);
    expect(await principalFor(fresh.access_token)).toBeNull();
    expect((await (await refresh(fresh.refresh_token)).json()).error).toBe("invalid_grant");
  });
  it("disconnect and native account deletion immediately deny tokens and refresh", async () => {
    const t = await freshTokens();
    await mongo.query("SELECT public.revoke_chatgpt_mcp_links($1)", [A]);
    expect(await principalFor(t.access_token)).toBeNull();
    expect((await (await refresh(t.refresh_token)).json()).error).toBe("invalid_grant");
    selected = B;
    const other = await freshTokens();
    expect(await principalFor(other.access_token)).toEqual({ userId: B });
    await mongo.query("DELETE FROM auth.users WHERE id=$1", [B]);
    expect(await principalFor(other.access_token)).toBeNull();
    expect((await (await refresh(other.refresh_token)).json()).error).toBe("invalid_grant");
    expect(await store.accountActive(subjectB)).toBe(false);
  });
});
