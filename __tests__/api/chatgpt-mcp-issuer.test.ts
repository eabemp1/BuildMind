import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFileSync } from "node:fs";
import { AddressInfo } from "node:net";
import { createLocalJWKSet, decodeProtectedHeader, exportJWK, generateKeyPair, jwtVerify } from "jose";
import * as oidc from "openid-client";
import { PGlite } from "@electric-sql/pglite";
import type Provider from "oidc-provider";
import type { SupabaseClient } from "@supabase/supabase-js";
import { makeIssuerStorage, familyDigest } from "@/lib/server/mcp/issuer/store";
import { createIssuerProvider, type IssuerPolicy } from "@/lib/server/mcp/issuer/provider";
import { findMcpPrincipal, verifyMcpIdentity } from "@/lib/server/mcp/auth";
import { MCP_SCOPE, type McpConfig } from "@/lib/server/mcp/config";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const mongo = new PGlite();
let subjectA: string, subjectB: string;
let selected = A;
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
async function route(req: IncomingMessage, res: ServerResponse) {
  try {
    const url = new URL(req.url!, new URL(policy.issuer).origin);
    const p = url.pathname;
    // Synthetic-only host interaction. Deliberate explicit POSTs in test drive
    // the actual SDK login/consent helpers; no fixture interaction is shipped as
    // a production route or accepts an account ID from the request.
    if (p.startsWith(mount + "/interaction/")) {
      const details = await provider.interactionDetails(req, res);
      if (p !== mount + "/interaction/" + details.uid) { res.writeHead(404).end(); return; }
      if (req.method === "GET") {
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ prompt: details.prompt.name }));
        return;
      }
      if (req.method !== "POST" || req.headers.origin !== new URL(policy.issuer).origin) {
        res.writeHead(403).end(); return;
      }
      const subject = selected === A ? subjectA : subjectB;
      if (details.prompt.name === "login") {
        await provider.interactionFinished(req, res, { login: { accountId: subject, remember: false, ts: Math.floor(Date.now() / 1000) } }, { mergeWithLastSubmission: false });
        return;
      }
      if (details.prompt.name === "consent") {
        if (details.session?.accountId !== subject) { res.writeHead(403).end(); return; }
        const grant = new provider.Grant({ accountId: subject, clientId: String(details.params.client_id) });
        const scope = details.prompt.details.missingOIDCScope;
        if (Array.isArray(scope)) grant.addOIDCScope(scope.join(" "));
        const resources = details.prompt.details.missingResourceScopes;
        if (resources && typeof resources === "object") for (const [identifier, values] of Object.entries(resources)) {
          if (Array.isArray(values)) grant.addResourceScope(identifier, values.join(" "));
        }
        // Explicit test approval: always capture granted available/requested
        // scopes from the exact configured fixture policy only.
        if (details.params.client_id === policy.mcpClientId) {
          grant.addOIDCScope("openid offline_access");
          grant.addResourceScope(policy.resource, MCP_SCOPE);
        } else grant.addOIDCScope("openid");
        const grantId = await grant.save();
        await provider.interactionFinished(req, res, { consent: { grantId } }, { mergeWithLastSubmission: true });
        return;
      }
      res.writeHead(400).end();
      return;
    }
    if (!p.startsWith(mount + "/")) { res.writeHead(404).end(); return; }
    // Native Node mount shape used by Koa/Express and proposed Next pages API.
    (req as IncomingMessage & { originalUrl?: string }).originalUrl = req.url;
    req.url = req.url!.slice(mount.length);
    await provider.callback()(req, res);
  } catch (e) {
    // Fixture diagnostic deliberately only prints the class, not callback
    // params, codes, cookies, tokens, secrets or error payloads.
    if (!res.headersSent) res.writeHead(500).end((e as Error).name);
    else res.end();
  }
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
      expect(["login", "consent"]).toContain((await res.json()).prompt);
      interactions++;
      // Explicitly approve the synthetic interaction rather than letting a GET mint a grant.
      res = await request("POST", next, new URLSearchParams({ approve: "yes" }), jar.for(next));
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
    "20261229000000_chatgpt_mcp_grants.sql",
    "20261229001000_chatgpt_mcp_account_link.sql",
    "20261229002000_chatgpt_mcp_issuer_store.sql",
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
    expect(meta.token_endpoint).toBe(policy.issuer + "/token");
    expect(meta.jwks_uri).toBe(policy.issuer + "/jwks");
    expect(meta.code_challenge_methods_supported).toEqual(["S256"]);
    expect(meta.grant_types_supported).not.toContain("client_credentials");
    expect(meta.registration_endpoint).toBeUndefined();
    const jwks = await (await request("GET", policy.issuer + "/jwks")).json();
    expect(jwks.keys).toHaveLength(2);
    for (const key of jwks.keys) for (const field of ["d", "p", "q", "dp", "dq", "qi"]) expect(key).not.toHaveProperty(field);
    expect(jwks.keys[0].kid).toBe("fixture-key");
    expect((await request("POST", policy.issuer + "/token", new URLSearchParams({ client_id: policy.mcpClientId, grant_type: "client_credentials" }))).status).toBe(400);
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
      } finally { await mongo.exec("RESET ROLE"); }
    }
    await grant.destroy();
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
