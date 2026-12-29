// Disposable, local-only end-to-end smoke. Never point this at a real Supabase
// project or production domain. Build first with:
// NEXT_PUBLIC_SUPABASE_URL=https://localhost:38443 NEXT_PUBLIC_SUPABASE_ANON_KEY=fixture-public npm run build
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createServer as httpsServer, request as httpsRequest } from "node:https";
import { request as httpRequest } from "node:http";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { generateKeyPair, exportJWK, SignJWT, jwtVerify } from "jose";
import { PGlite } from "@electric-sql/pglite";

const dbUrl = "https://localhost:38443";
// Refuse any checkout which might load real env values or a non-fixture build.
assert.ok(!(await readdir(".")).some(name => /^\.env(?:$|\.)/.test(name) && ![".env.example", ".env.docker.example"].includes(name)), "Use a clean isolated checkout; no .env files");
const compiledIssuer = await readFile(".next/server/pages/api/mcp-issuer/[...path].js", "utf8");
assert.ok(compiledIssuer.includes(dbUrl) && compiledIssuer.includes("fixture-public"), "Build with fixture-only Supabase values first");
const origin = "https://localhost:38445";
const issuer = origin + "/api/mcp-issuer", resource = origin + "/api/mcp";
const redirect = "https://chatgpt.com/connector_platform_oauth_redirect";
const A = randomUUID(), B = randomUUID(), PA = randomUUID(), PB = randomUUID();
const clientId = "fixture-chatgpt", linkId = "fixture-link";
const key = () => randomBytes(32).toString("base64url");
const dir = await mkdtemp(join(tmpdir(), "bm-issuer-smoke-"));
const pg = new PGlite();
let dbServer, proxyServer, next;
const listen = (server, port, host = "127.0.0.1") => new Promise((resolve, reject) => {
  server.once("error", reject); server.listen(port, host, resolve);
});
const shutdown = server => server ? new Promise(resolve => { server.closeAllConnections?.(); server.close(resolve); }) : Promise.resolve();
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const user = id => ({ id, aud: "authenticated", role: "authenticated", email: id + "@fixture.invalid", app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString(), is_anonymous: false });

try {
  const certPath = join(dir, "cert.pem"), keyPath = join(dir, "key.pem");
  const tlsResult = spawnSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=localhost",
    "-addext", "subjectAltName=DNS:localhost", "-keyout", keyPath, "-out", certPath], { stdio: "ignore" });
  assert.equal(tlsResult.status, 0, "local TLS fixture certificate");
  const tls = { key: await readFile(keyPath), cert: await readFile(certPath) };
  await pg.exec("CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY); CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;");
  await pg.query("INSERT INTO auth.users VALUES($1),($2)", [A, B]);
  for (const migration of [
    "20261229000000_chatgpt_mcp_grants.sql", "20261229001000_chatgpt_mcp_account_link.sql",
    "20261229002000_chatgpt_mcp_issuer_store.sql", "20261229003000_chatgpt_mcp_issuer_interactions.sql",
  ]) await pg.exec(await readFile("supabase/migrations/" + migration, "utf8"));
  const subjects = {};
  for (const id of [A, B]) {
    subjects[id] = (await pg.query("SELECT public.mcp_issuer_subject($1) AS subject", [id])).rows[0].subject;
    // B is already connected. A must complete the real link-proof and approval
    // journey before ChatGPT can obtain usable access.
    if (id === B) await pg.query("INSERT INTO public.chatgpt_mcp_grants(issuer,subject,client_id,user_id,granted_at) VALUES($1,$2,$3,$4,clock_timestamp()-interval '2 seconds')", [issuer, subjects[id], clientId, id]);
  }
  const authKeys = await generateKeyPair("ES256", { extractable: true });
  const authJwk = { ...await exportJWK(authKeys.publicKey), kid: "fixture-supabase-key", alg: "ES256", use: "sig" };
  const providerKeys = await generateKeyPair("RS256", { extractable: true });
  const providerJwk = { ...await exportJWK(providerKeys.privateKey), kid: "fixture-issuer-key", alg: "RS256", use: "sig" };
  async function nativeCookie(id, sessionId = randomUUID(), patch = {}) {
    const now = Math.floor(Date.now() / 1000);
    const token = await new SignJWT({ role: "authenticated", session_id: sessionId, is_anonymous: false, ...patch })
      .setProtectedHeader({ alg: "ES256", kid: authJwk.kid }).setIssuer(dbUrl + "/auth/v1")
      .setAudience("authenticated").setSubject(id).setIssuedAt(now).setExpirationTime(now + 3600).sign(authKeys.privateKey);
    return "sb-localhost-auth-token=base64-" + Buffer.from(JSON.stringify({
      access_token: token, refresh_token: "fixture-not-a-live-refresh-token", expires_at: now + 3600,
      expires_in: 3600, token_type: "bearer", user: user(id),
    })).toString("base64url");
  }
  const cookies = { A: await nativeCookie(A), B: await nativeCookie(B), switched: await nativeCookie(A), oauth: await nativeCookie(A, randomUUID(), { client_id: "oauth-client" }) };
  const send = (res, status, data) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(data)); };
  const eq = (url, field) => url.searchParams.get(field)?.replace(/^eq\./, "");
  dbServer = httpsServer(tls, async (req, res) => {
    try {
      const url = new URL(req.url, dbUrl);
      if (url.pathname === "/auth/v1/.well-known/jwks.json") return send(res, 200, { keys: [authJwk] });
      if (url.pathname === "/auth/v1/user") {
        const bearer = req.headers.authorization?.replace(/^Bearer /, "");
        const claims = (await jwtVerify(bearer, authKeys.publicKey, { issuer: dbUrl + "/auth/v1", audience: "authenticated" })).payload;
        if (![A, B].includes(claims.sub)) return send(res, 401, { message: "fixture auth denied" });
        return send(res, 200, user(claims.sub));
      }
      if (req.headers.authorization !== "Bearer fixture-service") return send(res, 403, { message: "fixture service denied" });
      if (url.pathname.startsWith("/rest/v1/rpc/")) {
        const name = url.pathname.split("/").at(-1);
        const chunks = [];
        for await (const part of req) chunks.push(part);
        const args = JSON.parse(Buffer.concat(chunks).toString());
        if (name === "rate_limit_check_and_increment") return send(res, 200, 1);
        assert.match(name, /^(?:mcp_issuer_[a-z_]+|(?:begin|claim|verify|approve|cancel)_chatgpt_mcp_link|revoke_chatgpt_mcp_links)$/);
        const pairs = Object.entries(args);
        const parameters = pairs.map(([k], i) => { assert.match(k, /^p_[a-z_]+$/); return k + "=>$" + (i + 1); }).join(",");
        const result = await pg.query(name === "mcp_issuer_find" ? "SELECT * FROM public." + name + "(" + parameters + ")" : "SELECT public." + name + "(" + parameters + ") AS result", pairs.map(([, v]) => v));
        return send(res, 200, name === "mcp_issuer_find" ? result.rows : result.rows[0].result);
      }
      if (url.pathname === "/rest/v1/chatgpt_mcp_grants") {
        const result = await pg.query("SELECT user_id,granted_at::text FROM public.chatgpt_mcp_grants WHERE issuer=$1 AND subject=$2 AND client_id=$3 AND revoked_at IS NULL",
          [eq(url, "issuer"), eq(url, "subject"), eq(url, "client_id")]);
        return send(res, 200, result.rows.filter(r => !eq(url, "user_id") || r.user_id === eq(url, "user_id")));
      }
      if (url.pathname === "/rest/v1/projects") {
        const records = [
          { user_id: A, id: PA, name: "Founder A fixture project", title: null, startup_stage: "validation", current_mrr: 0 },
          { user_id: B, id: PB, name: "Founder B fixture project", title: null, startup_stage: "idea", current_mrr: 0 },
        ];
        return send(res, 200, records.filter(r => r.user_id === eq(url, "user_id") && (!eq(url, "id") || eq(url, "id") === r.id)));
      }
      return send(res, 404, { message: "unimplemented fixture endpoint" });
    } catch { return send(res, 400, { message: "fixture request failed" }); }
  });
  await listen(dbServer, 38443);
  proxyServer = httpsServer(tls, (req, res) => {
    const forwarded = Object.fromEntries(Object.entries(req.headers).filter(([n]) => !n.startsWith("x-forwarded-") && n !== "forwarded"));
    const upstream = httpRequest({ host: "127.0.0.1", port: 38444, path: req.url, method: req.method, headers: { ...forwarded, "x-forwarded-proto": "https" } }, result => {
      res.writeHead(result.statusCode, result.headers); result.pipe(res);
    });
    upstream.on("error", () => res.writeHead(503).end());
    req.pipe(upstream);
  });
  await listen(proxyServer, 38445);
  const base = {
    PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production", NODE_EXTRA_CA_CERTS: certPath,
    NEXT_PUBLIC_SUPABASE_URL: dbUrl, NEXT_PUBLIC_SUPABASE_ANON_KEY: "fixture-public",
    SUPABASE_SERVICE_ROLE_KEY: "fixture-service", GROQ_API_KEY: "fixture-never-used",
  };
  const enabled = {
    ...base,
    BUILDMIND_MCP_FIRST_PARTY_ISSUER_ENABLED: "1", BUILDMIND_MCP_ISSUER_HTTPS_PROXY_VERIFIED: "1",
    BUILDMIND_MCP_ISSUER_ISOLATED: "1", BUILDMIND_MCP_ACCOUNT_LINK_ENABLED: "1", BUILDMIND_MCP_LINK_PUBLIC_SUBJECT_VERIFIED: "1",
    BUILDMIND_MCP_ENABLED: "1", BUILDMIND_MCP_GRANT_LIFECYCLE_VERIFIED: "1",
    BUILDMIND_MCP_ISSUER: issuer, BUILDMIND_MCP_JWKS_URL: issuer + "/jwks", BUILDMIND_MCP_RESOURCE: resource,
    BUILDMIND_MCP_CLIENT_ID: clientId, BUILDMIND_MCP_CLIENT_REDIRECT_URI: redirect,
    BUILDMIND_MCP_LINK_CLIENT_ID: linkId, BUILDMIND_MCP_LINK_CLIENT_SECRET: key(),
    BUILDMIND_MCP_ISSUER_STORE_KEY: key(), BUILDMIND_MCP_ISSUER_CSRF_KEY: key(), BUILDMIND_MCP_LINK_COOKIE_KEY: key(),
    BUILDMIND_MCP_ISSUER_COOKIE_KEYS_JSON: JSON.stringify([key()]), BUILDMIND_MCP_ISSUER_JWKS_JSON: JSON.stringify({ keys: [providerJwk] }),
  };
  const jar = () => {
    const values = new Map();
    return {
      save(headers) {
        for (const cookie of headers["set-cookie"] ?? []) {
          const [raw, ...attrs] = cookie.split(";");
          const i = raw.indexOf("="), name = raw.slice(0, i), value = raw.slice(i + 1);
          const path = attrs.find(s => /^\s*path=/i.test(s))?.trim().slice(5) ?? "/";
          if (!value || attrs.some(s => /^\s*max-age=0$/i.test(s))) values.delete(name);
          else values.set(name, { value, path });
        }
      },
      cookie(url) { return [...values].filter(([, v]) => new URL(url).pathname.startsWith(v.path)).map(([n, v]) => n + "=" + v.value).join("; "); },
    };
  };
  function call(url, { method = "GET", headers = {}, body, browser, native } = {}) {
    const parsed = new URL(url, origin);
    assert.equal(parsed.origin, origin, "fixture will never contact external endpoints");
    const cookie = [browser?.cookie(parsed.href), native].filter(Boolean).join("; ");
    return new Promise((resolve, reject) => {
      const req = httpsRequest(parsed, { method, ca: tls.cert, servername: "localhost", headers: { ...headers, ...(cookie ? { cookie } : {}), ...(body ? { "content-length": Buffer.byteLength(body) } : {}) }, timeout: 15000 }, res => {
        const chunks = [];
        res.on("data", part => chunks.push(part));
        res.on("end", () => {
          browser?.save(res.headers);
          const text = Buffer.concat(chunks).toString();
          resolve({ status: res.statusCode, headers: res.headers, text, json: () => JSON.parse(text) });
        });
      });
      req.on("error", reject); req.on("timeout", () => req.destroy(new Error("fixture request timeout")));
      req.end(body);
    });
  }
  async function start(env) {
    next = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "38444"], { env, stdio: "ignore" });
    for (let i = 0; i < 80; i++) {
      if (next.exitCode !== null) throw Error("Next process failed to start");
      try { if ((await call(issuer + "/jwks")).status !== 503) return; } catch { /* wait */ }
      await delay(250);
    }
    throw Error("Next fixture failed to start");
  }
  async function stop() {
    if (!next) return;
    const child = next; next = undefined;
    if (child.exitCode === null) { child.kill(); await new Promise(resolve => child.once("exit", resolve)); }
  }
  function proof(page) { const value = /name='csrf' value='([A-Za-z0-9_-]+)'/.exec(page.text)?.[1]; assert.ok(value, "CSRF form rendered"); return value; }
  function location(response) { assert.ok(response.headers.location, "expected redirect, received HTTP " + response.status); return new URL(response.headers.location, origin).href; }
  const form = (url, params, browser, native, site = origin) => call(url, { method: "POST", browser, native, headers: { "content-type": "application/x-www-form-urlencoded", Origin: site }, body: new URLSearchParams(params).toString() });
  async function auth(native, browser = jar()) {
    const verifier = key();
    const url = new URL(issuer + "/authorize");
    url.search = new URLSearchParams({ client_id: clientId, redirect_uri: redirect, response_type: "code",
      scope: "openid offline_access buildmind:read", resource, state: key(), nonce: key(), prompt: "login consent",
      code_challenge_method: "S256", code_challenge: createHash("sha256").update(verifier).digest("base64url") }).toString();
    const loginUrl = location(await call(url, { browser, native }));
    return { browser, verifier, loginUrl };
  }
  async function finish(flow, native) {
    const login = await call(flow.loginUrl, { browser: flow.browser, native });
    assert.equal(login.status, 200);
    const loginResume = location(await form(flow.loginUrl, { action: "approve", csrf: proof(login) }, flow.browser, native));
    const consentUrl = location(await call(loginResume, { browser: flow.browser, native }));
    const consent = await call(consentUrl, { browser: flow.browser, native });
    assert.equal(consent.status, 200);
    const resume = location(await form(consentUrl, { action: "approve", csrf: proof(consent) }, flow.browser, native));
    const callback = new URL(location(await call(resume, { browser: flow.browser, native })));
    assert.equal(callback.origin + callback.pathname, redirect);
    const code = callback.searchParams.get("code"); assert.ok(code);
    const token = await call(issuer + "/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "authorization_code", code, code_verifier: flow.verifier, client_id: clientId, redirect_uri: redirect, resource }).toString() });
    assert.equal(token.status, 200, "token exchange"); return token.json();
  }
  const mcp = (token, name, args = {}) => call(resource, { method: "POST", headers: {
    "content-type": "application/json", accept: "application/json, text/event-stream", ...(token ? { authorization: "Bearer " + token } : {}),
  }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });

  await start(base);
  assert.equal((await call(issuer + "/jwks")).status, 404);
  assert.equal((await call("/.well-known/oauth-authorization-server/api/mcp-issuer")).status, 404);
  assert.equal((await mcp(null, "list_buildmind_projects")).status, 404);
  assert.equal((await form(origin + "/api/mcp/connect", { intent: "begin" })).status, 404);
  assert.equal((await call("/api/mcp/connect/callback")).status, 404);
  assert.equal((await call("/auth/login")).status, 200);
  const settingsOff = await call("/settings/chatgpt");
  assert.ok([307, 404].includes(settingsOff.status), "signed-out/default-off settings unavailable");
  if (settingsOff.status === 307) assert.equal(new URL(location(settingsOff)).pathname, "/auth/login");
  await stop();
  console.log("PASS: built Next default-off issuer, metadata, resource, link endpoints and native sign-in");
  await start(enabled);
  for (const path of [issuer + "/.well-known/openid-configuration", "/.well-known/oauth-authorization-server/api/mcp-issuer", "/.well-known/openid-configuration/api/mcp-issuer"]) {
    const discovery = await call(path);
    assert.equal(discovery.status, 200, "canonical OAuth discovery path " + new URL(path, origin).pathname);
    assert.equal(discovery.json().issuer, issuer);
    assert.equal(discovery.json().authorization_endpoint, issuer + "/authorize");
    assert.ok(discovery.json().scopes_supported.includes("buildmind:read"));
    assert.deepEqual(discovery.json().response_modes_supported, ["query"]);
  }
  assert.equal((await call(issuer + "/jwks", { headers: { host: "wrong.fixture.invalid" } })).status, 403);
  const directHttp = await new Promise((resolve, reject) => {
    const req = httpRequest({ host: "127.0.0.1", port: 38444, path: "/api/mcp-issuer/jwks", headers: { host: "localhost:38445" } }, res => { res.resume(); res.on("end", () => resolve(res.statusCode)); });
    req.on("error", reject); req.end();
  });
  assert.equal(directHttp, 403, "direct unforwarded HTTP rejected");
  const meta = (await call("/.well-known/oauth-protected-resource/api/mcp")).json();
  assert.equal(meta.resource, resource);
  assert.deepEqual(meta.authorization_servers, [issuer]);
  const keys = (await call(issuer + "/jwks")).json();
  assert.equal(keys.keys[0].kid, providerJwk.kid);
  assert.ok(!keys.keys[0].d);
  assert.equal((await mcp(null, "list_buildmind_projects")).status, 401);
  console.log("PASS: built Next canonical OAuth discovery/JWKS, no bearer challenge bypass");
  // Native link proof and explicit app-grant approval (not pre-seeded for A).
  const linkBrowser = jar();
  const linkStart = await form(origin + "/api/mcp/connect", { intent: "begin" }, linkBrowser, cookies.A);
  assert.equal(linkStart.status, 303, "link begin returned HTTP " + linkStart.status);
  const linkAuthorize = location(linkStart);
  assert.ok(linkAuthorize.startsWith(issuer + "/authorize?"), "native account-link begin");
  const linkLogin = location(await call(linkAuthorize, { browser: linkBrowser, native: cookies.A }));
  const firstPage = await call(linkLogin, { browser: linkBrowser, native: cookies.A });
  const proofResume = location(await form(linkLogin, { action: "approve", csrf: proof(firstPage) }, linkBrowser, cookies.A));
  const identityConsent = location(await call(proofResume, { browser: linkBrowser, native: cookies.A }));
  const identityPage = await call(identityConsent, { browser: linkBrowser, native: cookies.A });
  assert.ok(identityPage.text.includes("This only proves your BuildMind account identity"));
  const finalResume = location(await form(identityConsent, { action: "approve", csrf: proof(identityPage) }, linkBrowser, cookies.A));
  const linkCallback = location(await call(finalResume, { browser: linkBrowser, native: cookies.A }));
  assert.ok(linkCallback.startsWith(origin + "/api/mcp/connect/callback?"));
  const reviewed = location(await call(linkCallback, { browser: linkBrowser, native: cookies.A }));
  assert.equal(new URL(reviewed).searchParams.get("status"), "review");
  assert.equal((await pg.query("SELECT * FROM public.chatgpt_mcp_grants WHERE user_id=$1", [A])).rows.length, 0);
  const approved = location(await form(origin + "/api/mcp/connect", { intent: "approve" }, linkBrowser, cookies.A));
  assert.equal(new URL(approved).searchParams.get("status"), "connected");
  assert.equal((await pg.query("SELECT subject FROM public.chatgpt_mcp_grants WHERE user_id=$1", [A])).rows[0].subject, subjects[A]);
  // Existing grant timestamp guard is deliberately conservative to whole
  // second JWT issuance, so cross that boundary before the next connection.
  await delay(1100);
  console.log("PASS: built Next OIDC link proof creates no grant until separate explicit app approval");
  const flow = await auth(cookies.A, linkBrowser);
  assert.equal((await call(flow.loginUrl, { browser: flow.browser })).status, 401);
  assert.equal((await call(flow.loginUrl, { browser: flow.browser, native: cookies.oauth })).status, 401);
  const login = await call(flow.loginUrl, { browser: flow.browser, native: cookies.A });
  assert.equal(login.status, 200);
  assert.equal((await form(flow.loginUrl, { action: "approve", csrf: proof(login) }, flow.browser, cookies.A, "https://evil.invalid")).status, 403);
  assert.equal((await form(flow.loginUrl, { action: "approve", csrf: proof(login) }, flow.browser, cookies.B)).status, 403);
  assert.equal((await form(flow.loginUrl, { action: "approve", csrf: proof(login) }, flow.browser, cookies.switched)).status, 403);
  const ta = await finish(flow, cookies.A);
  const tb = await finish(await auth(cookies.B), cookies.B);
  assert.ok(ta.access_token && ta.refresh_token && tb.access_token && tb.refresh_token);
  const pa = await mcp(ta.access_token, "list_buildmind_projects");
  const pb = await mcp(tb.access_token, "list_buildmind_projects");
  assert.equal(pa.status, 200); assert.equal(pb.status, 200);
  assert.ok(pa.text.includes("Founder A fixture project") && !pa.text.includes("Founder B fixture project"));
  assert.ok(pb.text.includes("Founder B fixture project") && !pb.text.includes("Founder A fixture project"));
  const forbidden = await mcp(ta.access_token, "get_saved_today_recommendation", { projectId: PB });
  assert.equal(forbidden.status, 200); assert.ok(forbidden.text.includes("Project not found") && !forbidden.text.includes("Founder B fixture project"));
  const disconnected = location(await form(origin + "/api/mcp/connect", { intent: "disconnect" }, linkBrowser, cookies.A));
  assert.equal(new URL(disconnected).searchParams.get("status"), "disconnected");
  assert.equal((await mcp(ta.access_token, "list_buildmind_projects")).status, 401);
  assert.equal((await mcp(tb.access_token, "list_buildmind_projects")).status, 200);
  console.log("PASS: real native Supabase cookie verification, wrong origin/account/session and OAuth-cookie rejection; two separate consent/token/tool flows; tenant isolation, disconnect and unaffected peer");
} finally {
  if (next && next.exitCode === null) { next.kill(); await new Promise(resolve => next.once("exit", resolve)); }
  await shutdown(proxyServer); await shutdown(dbServer); await pg.close();
  await rm(dir, { recursive: true, force: true });
}
