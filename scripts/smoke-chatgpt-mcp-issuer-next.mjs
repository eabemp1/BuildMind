// Synthetic localhost smoke by default; gated --hosted mode is one isolated staging test only. Never use production. Build default fixture first with:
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
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { nativeFixture, issuerMigrations, fixtureSchema } from "./mcp-native-fixture.mjs";
import { founderFixture } from "./mcp-founder-fixture.mjs";
import { profileSpawn, observeRuntime, latencySummary } from "./mcp-runtime-profile.mjs";
import { inspectFixtureImage, startContainer } from "./mcp-cgroup-profile.mjs";
import { STAGING_URL, validateStagingEnvironment, createHostedFixture, HostedPreflightError, hostedPreflightCode } from "./mcp-hosted-staging-fixture.mjs";
const hosted=process.argv.includes("--hosted");
const twoConsents=hosted||process.argv.includes("--two-consents");
function failHostedPreinit(error){
  // This is before the main fixture try/finally. No raw error, stack, inputs,
  // environment values or upstream response can cross the log boundary.
  console.error("FAIL: hosted staging preflight: "+hostedPreflightCode(error));
  process.exit(1);
}
if(hosted)try {
  if(process.argv.length!==3)throw new HostedPreflightError("HOSTED_SMOKE_OPTIONS_INVALID");
  validateStagingEnvironment(process.env);
}catch(error){failHostedPreinit(error);}
const cgroup=process.argv.includes("--profile=cgroup");

const dbUrl = hosted ? STAGING_URL : "https://localhost:38443";
const publicKey = hosted ? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY : "fixture-public";
// Refuse any checkout which might load real env values or a non-fixture build.
let envFiles;
try{envFiles=await readdir(".");}catch(error){if(hosted)failHostedPreinit(new HostedPreflightError("HOSTED_BUILD_FILES_UNAVAILABLE"));throw error;}
const unwantedEnv=envFiles.some(name => /^\.env(?:$|\.)/.test(name) && ![".env.example", ".env.docker.example"].includes(name));
if(hosted&&unwantedEnv)failHostedPreinit(new HostedPreflightError("HOSTED_ENV_FILE_PRESENT"));
assert.ok(!unwantedEnv,"Use a clean isolated checkout; no .env files");
// The default-off issuer now lazy-loads its compiled server chunks, so
// verify the fixture-only public values in the compiled server bundle set.
const entry = ".next/server/pages/api/mcp-issuer/[...path].js";
let fixtureBuild = false;
try{
if(cgroup){inspectFixtureImage();fixtureBuild=true;} else {
for (const path of [entry, ...(await readdir(".next/server/chunks")).filter(n=>n.endsWith(".js")).map(n=>".next/server/chunks/"+n)]) {
  const compiled=await readFile(path,"utf8");
  if(compiled.includes(dbUrl)&&compiled.includes(publicKey)) {fixtureBuild=true;break;}
}
}
}catch(error){if(hosted)failHostedPreinit(new HostedPreflightError("HOSTED_BUILD_FILES_UNAVAILABLE"));throw error;}
if(hosted&&!fixtureBuild)failHostedPreinit(new HostedPreflightError("HOSTED_BUILD_PUBLIC_CONFIG_MISMATCH"));
assert.ok(fixtureBuild,"Build with fixture-only Supabase values first");
const origin = "https://localhost:38445";
const issuer = origin + "/api/mcp-issuer", resource = origin + "/api/mcp";
const redirect = "https://chatgpt.com/connector_platform_oauth_redirect";
let A = randomUUID(), B = randomUUID(), PA = randomUUID(), PB = randomUUID();
const clientId = "fixture-chatgpt", linkId = "fixture-link";
const sensitive = new Set();
const secret = value => { if(typeof value === "string" && value.length>=20) sensitive.add(value); return value; };
const key = () => secret(randomBytes(32).toString("base64url"));
const native = process.argv.includes("--native");
const founder = process.argv.includes("--founder");
const profile = process.argv.slice(2).find(a=>a.startsWith("--profile="))?.split("=")[1]??null;
assert.ok(process.argv.slice(2).every(a=>["--hosted","--two-consents","--native","--founder","--profile=baseline","--profile=low","--profile=cgroup","--phase=off","--phase=enabled"].includes(a)),"Unknown smoke option");
assert.ok(!hosted || process.argv.length===3,"Hosted staging mode is fixed");
assert.ok(!profile || (native && founder),"Runtime profiles require the full native founder fixture");
const phase=process.argv.includes("--phase=off")?"off":process.argv.includes("--phase=enabled")?"enabled":"both";
assert.ok(phase==="both"||cgroup);
let container;
const founderData = founder ? founderFixture(A,B,PA,PB) : null;
const profiles=[], latencies=[];
let monitor, completed=false;
let output = "", logOverflow = false;
let dir;
try{dir=await mkdtemp(join(tmpdir(),"bm-issuer-smoke-"));}catch(error){if(hosted)failHostedPreinit(new HostedPreflightError("HOSTED_TEMP_DIRECTORY_UNAVAILABLE"));throw error;}
const pg = hosted ? null : native ? await nativeFixture() : new PGlite();
let hostedFixture, failurePhase="setup", cancelled=false;
if(hosted){process.once("SIGTERM",()=>{cancelled=true;});process.once("SIGINT",()=>{cancelled=true;});}
const serviceQuery = (sql,args) => native ? pg.queryAsService(sql,args) : pg.query(sql,args);
let dbServer, proxyServer, next;
const listen = (server, port, host = "127.0.0.1") => new Promise((resolve, reject) => {
  server.once("error", reject); server.listen(port, host, resolve);
});
const shutdown = server => server ? new Promise(resolve => { server.closeAllConnections?.(); server.close(resolve); }) : Promise.resolve();
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const user = id => ({ id, aud: "authenticated", role: "authenticated", email: id + "@fixture.invalid", app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString(), is_anonymous: false });

try {
try {
  const certPath = join(dir, "cert.pem"), keyPath = join(dir, "key.pem");
  const tlsResult = spawnSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=localhost",
    "-addext", "subjectAltName=DNS:localhost", "-keyout", keyPath, "-out", certPath], { stdio: "ignore" });
  assert.equal(tlsResult.status, 0, "local TLS fixture certificate");
  const tls = { key: await readFile(keyPath), cert: await readFile(certPath) };
  const providerKeys = await generateKeyPair("RS256", { extractable: true });
  const providerJwk = { ...await exportJWK(providerKeys.privateKey), kid: "fixture-issuer-key", alg: "RS256", use: "sig" };
  for(const part of ["d","p","q","dp","dq","qi"]) secret(providerJwk[part]);
  const subjects = {};
  let cookies;
  if(hosted){hostedFixture=createHostedFixture(process.env,secret);({A,B,PA,PB,cookies}=await hostedFixture.setup());} else {
  await pg.exec(fixtureSchema);
  await pg.exec(await readFile("supabase/migrations/20260510000000_ip_rate_limits.sql","utf8"));
  await pg.query("INSERT INTO auth.users VALUES($1),($2)", [A, B]);
  for (const migration of issuerMigrations) await pg.exec(await readFile("supabase/migrations/" + migration, "utf8"));
  for (const id of [A, B]) {
    subjects[id] = (await pg.query("SELECT public.mcp_issuer_subject($1) AS subject", [id])).rows[0].subject;
    // B is already connected. A must complete the real link-proof and approval
    // journey before ChatGPT can obtain usable access.
    if (id === B && !twoConsents) await pg.query("INSERT INTO public.chatgpt_mcp_grants(issuer,subject,client_id,user_id,granted_at) VALUES($1,$2,$3,$4,clock_timestamp()-interval '2 seconds')", [issuer, subjects[id], clientId, id]);
  }
  const authKeys = await generateKeyPair("ES256", { extractable: true });
  const authJwk = { ...await exportJWK(authKeys.publicKey), kid: "fixture-supabase-key", alg: "ES256", use: "sig" };
  async function nativeCookie(id, sessionId = randomUUID(), patch = {}) {
    const now = Math.floor(Date.now() / 1000);
    const token = await new SignJWT({ role: "authenticated", session_id: sessionId, is_anonymous: false, ...patch })
      .setProtectedHeader({ alg: "ES256", kid: authJwk.kid }).setIssuer(dbUrl + "/auth/v1")
      .setAudience("authenticated").setSubject(id).setIssuedAt(now).setExpirationTime(now + 3600).sign(authKeys.privateKey);
    secret(token);
    return secret("sb-localhost-auth-token=base64-" + Buffer.from(JSON.stringify({
      access_token: token, refresh_token: "fixture-not-a-live-refresh-token", expires_at: now + 3600,
      expires_in: 3600, token_type: "bearer", user: user(id),
    })).toString("base64url"));
  }
  cookies = { A: await nativeCookie(A), B: await nativeCookie(B), switched: await nativeCookie(A), oauth: await nativeCookie(A, randomUUID(), { client_id: "oauth-client" }) };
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
        assert.match(name, /^(?:mcp_issuer_[a-z_]+|(?:begin|claim|verify|approve|cancel)_chatgpt_mcp_link|revoke_chatgpt_mcp_links|rate_limit_check_and_increment)$/);
        const pairs = Object.entries(args);
        const parameters = pairs.map(([k], i) => { assert.match(k, /^p_[a-z_]+$/); return k + "=>$" + (i + 1); }).join(",");
        const result = await serviceQuery(name === "mcp_issuer_find" ? "SELECT * FROM public." + name + "(" + parameters + ")" : "SELECT public." + name + "(" + parameters + ") AS result", pairs.map(([, v]) => v));
        return send(res, 200, name === "mcp_issuer_find" ? result.rows : result.rows[0].result);
      }
      if (url.pathname === "/rest/v1/chatgpt_mcp_grants") {
        const result = await serviceQuery("SELECT user_id,granted_at::text FROM public.chatgpt_mcp_grants WHERE issuer=$1 AND subject=$2 AND client_id=$3 AND revoked_at IS NULL",
          [eq(url, "issuer"), eq(url, "subject"), eq(url, "client_id")]);
        return send(res, 200, result.rows.filter(r => !eq(url, "user_id") || r.user_id === eq(url, "user_id")));
      }
      if (founderData && url.pathname.startsWith("/rest/v1/")) {
        const table=url.pathname.split("/").at(-1);
        const data=founderData.rows(table,url.searchParams);
        if(data) {
          // Real PostgREST sends Content-Range for HEAD exact counts.
          if(req.method==="HEAD") { res.writeHead(200,{"Content-Range":data.count?`0-${data.count-1}/${data.count}`:"*/0"});res.end();return; }
          return send(res,200,data.records);
        }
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
  }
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
    NEXT_PUBLIC_SUPABASE_URL: dbUrl, NEXT_PUBLIC_SUPABASE_ANON_KEY: publicKey,
    SUPABASE_SERVICE_ROLE_KEY: hosted ? secret(process.env.BM_STAGING_TEMP_SECRET) : "fixture-service",
    // Production startup requires a nonempty value. This is a fixed, invalid
    // fixture sentinel; never inherit or use a real provider credential.
    GROQ_API_KEY:"fixture-never-used",
    ...(hosted ? {BM_MCP_FIXTURE_EGRESS:"staging",NEXT_TELEMETRY_DISABLED:"1",NODE_OPTIONS:"--require="+join(process.cwd(),"scripts/mcp-hosted-staging-egress.cjs")} : {}),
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
  const jar = (values = new Map()) => {
    return {
      clone() { return jar(new Map(values)); },
      save(headers) {
        for (const cookie of headers["set-cookie"] ?? []) {
          const [raw, ...attrs] = cookie.split(";");
          const i = raw.indexOf("="), name = raw.slice(0, i), value = raw.slice(i + 1);
          secret(value);
          const path = attrs.find(s => /^\s*path=/i.test(s))?.trim().slice(5) ?? "/";
          if (!value || attrs.some(s => /^\s*max-age=0$/i.test(s))) values.delete(name);
          else values.set(name, { value, path });
        }
      },
      cookie(url) { return [...values].filter(([, v]) => new URL(url).pathname.startsWith(v.path)).map(([n, v]) => n + "=" + v.value).join("; "); },
    };
  };
  function call(url, { method = "GET", headers = {}, body, browser, native, cold = false } = {}) {
    if(cancelled)throw Error("staging test cancelled");
    const parsed = new URL(url, origin);
    assert.equal(parsed.origin, origin, "fixture will never contact external endpoints");
    const cookie = [browser?.cookie(parsed.href), native].filter(Boolean).join("; ");
    const startedAt=performance.now();
    return new Promise((resolve, reject) => {
      const req = httpsRequest(parsed, { method, ca: tls.cert, servername: "localhost", headers: { ...headers, ...(cookie ? { cookie } : {}), ...(body ? { "content-length": Buffer.byteLength(body) } : {}) }, timeout: cold ? 45000 : 15000 }, res => {
        const chunks = [];
        res.on("data", part => chunks.push(part));
        res.on("end", () => {
          browser?.save(res.headers);
          const text = Buffer.concat(chunks).toString();
          resolve({ status: res.statusCode, headers: res.headers, text, elapsedMs:performance.now()-startedAt, json: () => JSON.parse(text) });
        });
      });
      req.on("error", reject); req.on("timeout", () => req.destroy(new Error("fixture request timeout: " + method + " " + parsed.pathname.replace(/\/interaction\/[^/]+/,"/interaction/[fixture]").replace(/\/authorize\/[^/]+/,"/authorize/[fixture]"))));
      req.end(body);
    });
  }
  async function start(env,label="app") {
    const launchAt=performance.now();
    if(cgroup){container=await startContainer(env,dir,certPath,label);next=container.child;} else {
      const spec=profileSpawn(profile,env,["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "38444"]);
      next=spawn(spec.command,spec.args,{env:spec.env,detached:spec.detached,stdio:["ignore","pipe","pipe"]});
      monitor=observeRuntime(next,profile,label,spec.cpu);
    }
    const capture = chunk => { if(output.length+chunk.length>1024*1024) logOverflow=true; else output+=String(chunk); };
    next.stdout.on("data",capture); next.stderr.on("data",capture);
    for (let i = 0; i < 80 && performance.now()-launchAt<150000; i++) {
      if (next.exitCode !== null) throw Error("Next process failed to start");
      let first;
      try { first=await call(issuer + "/jwks",{cold:!!profile}); } catch { /* wait */ }
      if(first&&first.status!==503) {
        if(cgroup)container.sampleStartup();
        if(profile) {latencies.push(["app_start_ready",performance.now()-launchAt]);latencies.push(["cold_issuer_probe",first.elapsedMs]);}
        return;
      }
      await delay(250);
    }
    throw Error("Next fixture failed to start");
  }
  async function stop() {
    if (!next) return;
    const child = next; next = undefined;
    if(container){const info=await container.finish();container=undefined;profiles.push(info);assert.ok(info.preStop.running && !info.final.oomKilled && info.final.restartCount===0 && !info.beforeStop.metricError && /(?:^|;)oom_kill 0(?:;|$)/.test(info.beforeStop["memory.events"]),"container exited/OOM/restarted or cgroup metrics missing");return;}
    if(monitor){profiles.push(monitor.finish());monitor=undefined;}
    if (child.exitCode === null) {
      const finished=new Promise(resolve=>child.once("exit",resolve));
      if(profile) {try{process.kill(-child.pid,"SIGTERM");}catch{child.kill();}}
      else child.kill();
      await finished;
    }
  }
  function proof(page) { const value = /name='csrf' value='([A-Za-z0-9_-]+)'/.exec(page.text)?.[1]; assert.ok(value, "CSRF form rendered"); return value; }
  function location(response) { assert.ok(response.headers.location, "expected redirect, received HTTP " + response.status); return new URL(response.headers.location, origin).href; }
  const form = (url, params, browser, native, site = origin) => call(url, { method: "POST", browser, native, headers: { "content-type": "application/x-www-form-urlencoded", Origin: site }, body: new URLSearchParams(params).toString() });
  async function auth(native, browser = jar()) {
    const verifier = key(), state = key();
    const url = new URL(issuer + "/authorize");
    url.search = new URLSearchParams({ client_id: clientId, redirect_uri: redirect, response_type: "code",
      scope: "openid offline_access buildmind:read", resource, state, nonce: key(), prompt: "login consent",
      code_challenge_method: "S256", code_challenge: createHash("sha256").update(verifier).digest("base64url") }).toString();
    const loginUrl = location(await call(url, { browser, native }));
    return { browser, verifier, loginUrl, state };
  }
  async function raceStep(flow, action) {
    const attempts = await Promise.all([flow.browser.clone(),flow.browser.clone()].map(async browser => ({ browser, response: await action(browser) })));
    const winners = attempts.filter(a => a.response.status === 303);
    assert.equal(winners.length, 1, "parallel browser interaction must have one redirect winner");
    assert.equal(attempts.filter(a => [400,403,409].includes(a.response.status)).length,1);
    flow.browser = winners[0].browser;
    return winners[0].response;
  }
  async function exchange(code, verifier) {
    const token = await call(issuer + "/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "authorization_code", code, code_verifier: verifier, client_id: clientId, redirect_uri: redirect, resource }).toString() });
    if(token.status===200) { const t=token.json(); secret(t.access_token); secret(t.refresh_token); secret(t.id_token); }
    return token;
  }
  async function renew(refresh) {
    const token=await call(issuer + "/token",{ method:"POST",headers:{"content-type":"application/x-www-form-urlencoded"},
      body:new URLSearchParams({ grant_type:"refresh_token",client_id:clientId,resource,refresh_token:refresh }).toString() });
    if(token.status===200) { const t=token.json(); secret(t.access_token); secret(t.refresh_token); secret(t.id_token); }
    return token;
  }
  async function finish(flow, cookie, { parallel=false, codeOnly=false } = {}) {
    const login = await call(flow.loginUrl, { browser: flow.browser, native: cookie });
    assert.equal(login.status, 200);
    assert.equal(login.headers["referrer-policy"],"no-referrer");
    assert.match(login.headers["cache-control"],/no-store/);
    const approve = (url,csrf) => parallel ? raceStep(flow,browser=>form(url,{action:"approve",csrf},browser,cookie)) : form(url,{action:"approve",csrf},flow.browser,cookie);
    const resumeReq = url => parallel ? raceStep(flow,browser=>call(url,{browser,native:cookie})) : call(url,{browser:flow.browser,native:cookie});
    const loginResume = location(await approve(flow.loginUrl,proof(login)));
    const consentUrl = location(await resumeReq(loginResume));
    const consent = await call(consentUrl, { browser: flow.browser, native: cookie });
    assert.equal(consent.status, 200);
    const resume = location(await approve(consentUrl,proof(consent)));
    const callback = new URL(location(await resumeReq(resume)));
    assert.equal(callback.origin + callback.pathname, redirect);
    assert.equal(callback.searchParams.get("iss"),issuer,"RFC 9207 issuer identifier");
    assert.equal(callback.searchParams.get("state"),flow.state,"exact OAuth state echo");
    const code = secret(callback.searchParams.get("code")); assert.ok(code);
    if(codeOnly) return {code,verifier:flow.verifier};
    const token=await exchange(code,flow.verifier);
    assert.equal(token.status, 200, "token exchange"); return token.json();
  }
  const releaseSafety = async () => {
    // Approved existing release paths remain unchanged. These checks use no
    // provider keys, payment initialization, generation, or successful writes.
    const post=(path,body,native)=>call(path,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body),native});
    const paused=await post("/api/billing/paystack/verify",{reference:"fixture-never-a-payment"});
    assert.equal(paused.status,503);assert.match(paused.headers["cache-control"],/no-store/);
    assert.equal((await post("/api/billing/cancel",{mode:"cancel"})).status,401);
    const work={kind:"survey",inputs:{learn:"How founders validate assumptions",audience:"Founders"},projectId:PB};
    assert.equal((await post("/api/work/generate",work)).status,401);
    const foreign=await post("/api/work/generate",work,cookies.A);
    assert.equal(foreign.status,404,"owner-scoped Work release rejects foreign project before quota/model");
    assert.match(foreign.json().error,/Project not found/);
    console.log("PASS: combined release Paystack pause, protected cancellation and foreign/anonymous Work generation remain fail-closed");
  };
  const mcp = (token, name, args = {}) => call(resource, { method: "POST", headers: {
    "content-type": "application/json", accept: "application/json, text/event-stream", ...(token ? { authorization: "Bearer " + token } : {}),
  }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });

  failurePhase="default-off HTTP";
  if(phase!=="enabled"){
  await start(base,"default_off");
  assert.equal((await call(issuer + "/jwks")).status, 404);
  assert.equal((await call("/.well-known/oauth-authorization-server/api/mcp-issuer")).status, 404);
  assert.equal((await mcp(null, "list_buildmind_projects")).status, 404);
  assert.equal((await form(origin + "/api/mcp/connect", { intent: "begin" })).status, 404);
  assert.equal((await call("/api/mcp/connect/callback")).status, 404);
  const signIn=await call("/auth/login",{cold:!!profile});assert.equal(signIn.status,200);if(profile)latencies.push(["app_sign_in_html",signIn.elapsedMs]);
  const settingsOff = await call("/settings/chatgpt");
  assert.ok([307, 404].includes(settingsOff.status), "signed-out/default-off settings unavailable");
  if (settingsOff.status === 307) assert.equal(new URL(location(settingsOff)).pathname, "/auth/login");
  if(cgroup){
    await releaseSafety();
    for(const path of ["/","/today","/ocr/worker.min.js"]){const p=await call(path,{cold:true});assert.equal(p.status,path==="/today"?307:200);latencies.push(["native_"+path,p.elapsedMs]);}
    for(let n=0;n<2;n++)for(const p of await Promise.all(["/","/auth/login","/today"].map(async path=>({path,result:await call(path)})))){assert.equal(p.result.status,p.path==="/today"?307:200);latencies.push(["native_concurrent_"+p.path,p.result.elapsedMs]);}
  }
  await stop();
  console.log("PASS: built Next default-off issuer, metadata, resource, link endpoints and native sign-in");
  }
  if(phase!=="off"){
  failurePhase="enabled discovery and ingress";
  if(hosted)hostedFixture.markRuntimeStarted();
  await start(enabled,"issuer_and_mcp_enabled");
  if(cgroup)await releaseSafety();
  if(profile)for(let i=0;i<3;i++){const page=await call("/auth/login",{cold:i===0});assert.equal(page.status,200);latencies.push(["app_sign_in_html",page.elapsedMs]);}
  for (const path of [issuer + "/.well-known/openid-configuration", "/.well-known/oauth-authorization-server/api/mcp-issuer", "/.well-known/openid-configuration/api/mcp-issuer"]) {
    const discovery = await call(path);
    assert.equal(discovery.status, 200, "canonical OAuth discovery path " + new URL(path, origin).pathname);
    assert.equal(discovery.json().issuer, issuer);
    assert.equal(discovery.json().authorization_endpoint, issuer + "/authorize");
    assert.equal(discovery.json().authorization_response_iss_parameter_supported,true);
    assert.ok(discovery.json().token_endpoint_auth_methods_supported.includes("none"));
    assert.ok(discovery.json().scopes_supported.includes("offline_access"));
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
  const spoof = await call(issuer + "/.well-known/openid-configuration", {headers:{"x-forwarded-host":"evil.invalid","x-forwarded-proto":"http",forwarded:"host=evil.invalid;proto=http"}});
  assert.equal(spoof.json().issuer,issuer,"fixture ingress replaces injected forwarding headers");
  const keys = (await call(issuer + "/jwks")).json();
  assert.equal(keys.keys[0].kid, providerJwk.kid);
  assert.ok(!keys.keys[0].d);
  assert.equal((await mcp(null, "list_buildmind_projects")).status, 401);
  console.log("PASS: built Next canonical OAuth discovery/JWKS, no bearer challenge bypass");
  // Native link proof and explicit app-grant approval (not pre-seeded for A).
  failurePhase="explicit account consent";
  async function connectApp(cookie,userId){
  const linkBrowser = jar();
  const linkStart = await form(origin + "/api/mcp/connect", { intent: "begin" }, linkBrowser, cookie);
  assert.equal(linkStart.status, 303, "link begin returned HTTP " + linkStart.status);
  const linkAuthorize = location(linkStart);
  secret(new URL(linkAuthorize).searchParams.get("state"));
  assert.ok(linkAuthorize.startsWith(issuer + "/authorize?"), "native account-link begin");
  const linkLogin = location(await call(linkAuthorize, { browser: linkBrowser, native: cookie }));
  const firstPage = await call(linkLogin, { browser: linkBrowser, native: cookie });
  const proofResume = location(await form(linkLogin, { action: "approve", csrf: proof(firstPage) }, linkBrowser, cookie));
  const identityConsent = location(await call(proofResume, { browser: linkBrowser, native: cookie }));
  const identityPage = await call(identityConsent, { browser: linkBrowser, native: cookie });
  assert.ok(identityPage.text.includes("This only proves your BuildMind account identity"));
  const finalResume = location(await form(identityConsent, { action: "approve", csrf: proof(identityPage) }, linkBrowser, cookie));
  const linkCallback = location(await call(finalResume, { browser: linkBrowser, native: cookie }));
  assert.ok(linkCallback.startsWith(origin + "/api/mcp/connect/callback?"));
  secret(new URL(linkCallback).searchParams.get("code"));
  const reviewed = location(await call(linkCallback, { browser: linkBrowser, native: cookie }));
  assert.equal(new URL(reviewed).searchParams.get("status"), "review");
  assert.equal(hosted?await hostedFixture.grants(userId):(await pg.query("SELECT * FROM public.chatgpt_mcp_grants WHERE user_id=$1",[userId])).rows.length,0);
  const approved = location(await form(origin + "/api/mcp/connect", { intent: "approve" }, linkBrowser, cookie));
  assert.equal(new URL(approved).searchParams.get("status"), "connected");
  if(hosted){assert.equal(await hostedFixture.grants(userId),1);assert.ok(await hostedFixture.subject(userId));}
  else assert.equal((await pg.query("SELECT subject FROM public.chatgpt_mcp_grants WHERE user_id=$1",[userId])).rows[0].subject,subjects[userId]);
  return linkBrowser;
  }
  const linkBrowser=await connectApp(cookies.A,A);
  if(twoConsents)await connectApp(cookies.B,B);
  // Existing grant timestamp guard is deliberately conservative to whole
  // second JWT issuance, so cross that boundary before the next connection.
  await delay(1100);
  console.log("PASS: built Next OIDC link proof creates no grant until separate explicit app approval");
  failurePhase="session binding and MCP owner isolation";
  const flow = await auth(cookies.A, linkBrowser);
  assert.equal((await call(flow.loginUrl, { browser: flow.browser })).status, 401);
  if(!hosted)assert.equal((await call(flow.loginUrl,{browser:flow.browser,native:cookies.oauth})).status,401);
  const login = await call(flow.loginUrl, { browser: flow.browser, native: cookies.A });
  assert.equal(login.status, 200);
  assert.equal((await form(flow.loginUrl, { action: "approve", csrf: proof(login) }, flow.browser, cookies.A, "https://evil.invalid")).status, 403);
  assert.equal((await form(flow.loginUrl, { action: "approve", csrf: proof(login) }, flow.browser, cookies.B)).status, 403);
  assert.equal((await form(flow.loginUrl, { action: "approve", csrf: proof(login) }, flow.browser, cookies.switched)).status, 403);
  const ta = await finish(flow, cookies.A);
  const tb = await finish(await auth(cookies.B), cookies.B, {parallel:native||hosted});
  assert.ok(ta.access_token && ta.refresh_token && tb.access_token && tb.refresh_token);
  const pa = await mcp(ta.access_token, "list_buildmind_projects");
  const pb = await mcp(tb.access_token, "list_buildmind_projects");
  assert.equal(pa.status, 200); assert.equal(pb.status, 200);
  assert.ok(pa.text.includes("Founder A fixture project") && !pa.text.includes("Founder B fixture project"));
  assert.ok(pb.text.includes("Founder B fixture project") && !pb.text.includes("Founder A fixture project"));
  // Actual independent SDK client, not solely hand-crafted JSON-RPC: same built
  // HTTPS endpoint and a real issued resource-bound token. The custom fetch is
  // loopback-only TLS (no redirects/network fallback, no model/API use).
  const independent = new Client({name:"portable-mcp-client-fixture",version:"1.0.0"});
  try {
    const transport = new StreamableHTTPClientTransport(new URL(resource), {
      requestInit: {headers:{authorization:"Bearer "+tb.access_token},redirect:"error"},
      fetch: async (url,init) => {
        const request=new Request(url,init);
        assert.equal(request.url,resource);
        const r=await call(request.url,{method:request.method,headers:Object.fromEntries(request.headers),
          body:request.body?await request.text():undefined});
        const headers=new Headers();
        for(const [name,value] of Object.entries(r.headers)) if(value!==undefined) for(const v of Array.isArray(value)?value:[value]) headers.append(name,String(v));
        return new Response([202,204,205,304].includes(r.status)?null:r.text,{status:r.status,headers});
      },
    });
    await independent.connect(transport);
    assert.equal(independent.getServerVersion()?.name,"BuildMind");
    const listing=await independent.listTools();
    assert.deepEqual(listing.tools.map(t=>t.name).sort(),["get_project_stage_readiness","get_saved_today_recommendation","list_buildmind_projects"]);
    const result=await independent.callTool({name:"list_buildmind_projects",arguments:{}});
    assert.ok(!result.isError);
    assert.ok(result.structuredContent.projects.some(p=>p.projectId===PB));
    assert.ok(!result.structuredContent.projects.some(p=>p.projectId===PA));
    console.log("PASS: independent MCP SDK client initializes, negotiates, lists schemas and reads an issued-token owner scope over built Next HTTPS");
  } finally {await independent.close();}
  const forbidden = await mcp(ta.access_token, "get_saved_today_recommendation", { projectId: PB });
  assert.equal(forbidden.status, 200); assert.ok(forbidden.text.includes("Project not found") && !forbidden.text.includes("Founder B fixture project"));
  if(hosted){
    failurePhase="real hosted saved decision and evidence reads";
    const get=async(token,name,args)=>{const r=await mcp(token,name,args);assert.equal(r.status,200);const v=r.json().result;assert.ok(v&&!v.isError);return v.structuredContent;};
    const saved=await get(ta.access_token,"get_saved_today_recommendation",{projectId:PA});assert.equal(saved.recommendation.action,"Interview five consenting synthetic founders");assert.equal(saved.recommendation.rationale,"Test a synthetic hypothesis");
    assert.equal((await get(tb.access_token,"get_saved_today_recommendation",{projectId:PB})).recommendation,null);
    const readiness=await get(ta.access_token,"get_project_stage_readiness",{projectId:PA});assert.equal(readiness.currentStage,"Validation");assert.equal(readiness.nextStage,"MVP");assert.equal(readiness.stageProgress.milestones,1);assert.equal(readiness.stageProgress.completedMilestones,1);assert.ok(readiness.evidence.filledSlots>=1&&readiness.evidence.gaps.length>0);assert.equal(readiness.reflections.confidenceCount,0);assert.equal(readiness.reflections.avgConfidence,null);assert.ok(readiness.nextStep.guidance.length>20);
    const peer=await get(tb.access_token,"get_project_stage_readiness",{projectId:PB});assert.equal(peer.currentStage,"Idea");assert.equal(peer.stageProgress.milestones,0);assert.equal(peer.evidence.filledSlots,0);
    console.log("PASS: hosted saved action, missing recommendation, evidence readiness and peer isolation");
  }
  if(founderData) {
    const structured=(res,name)=>{
      assert.equal(res.status,200,name+" HTTP");
      const result=res.json().result;
      assert.ok(result&&!result.isError,name+" tool result");
      assert.ok(!res.text.includes("PRIVATE_FIXTURE_"),name+" must not return raw fixture records");
      assert.ok(!res.text.includes("987654"),name+" must not leak peer financial value");
      if(profile)latencies.push([name,res.elapsedMs]);
      return result.structuredContent;
    };
    const listing=structured(await mcp(ta.access_token,"list_buildmind_projects"),"mcp_list");
    assert.equal(listing.projects.length,founderData.examples.length);
    assert.deepEqual(new Set(listing.projects.map(p=>p.stage)),new Set(founderData.examples.map(e=>e.stage)));
    assert.ok(!listing.projects.some(p=>p.projectId===PB));
    for(const example of founderData.examples) {
      // Simulate a founder changing the saved Today snapshot in their normal
      // app. The MCP tool only reads the matching saved record; no AI call.
      founderData.setSaved(example);
      const decision=structured(await mcp(ta.access_token,"get_saved_today_recommendation",{projectId:example.id}),"mcp_saved_action");
      assert.equal(decision.stage,example.stage);assert.equal(decision.recommendation.action,example.action);
      assert.equal(decision.recommendation.rationale,example.why);assert.equal(decision.recommendation.estimatedTime,example.time);
      const readiness=structured(await mcp(ta.access_token,"get_project_stage_readiness",{projectId:example.id}),"mcp_readiness");
      assert.equal(readiness.currentStage,example.stage);assert.equal(readiness.nextStage,example.next);
      assert.equal(readiness.tier,example.tier,example.stage+" readiness");
      assert.equal(readiness.nextStep.kind,example.step,example.stage+" actionable guidance");
      assert.ok(readiness.nextStep.guidance.length>20);
      if(example.missing) {
        assert.ok(readiness.evidence.gaps.some(g=>example.missing.test(g.label)&&g.guidance.length>10&&g.acceptedTypes.length>0));
      } else assert.equal(readiness.evidence,null);
      if(example.stage==="Validation") {
        assert.deepEqual(readiness.reflections,{count:3,confidenceCount:2,avgConfidence:5,overrides:0,meetsBar:false});
        // The existing native Level Up API still uses legacy unassigned
        // rows as its documented compatibility path, but cannot invent a
        // score or count a different explicitly selected project.
        const lv=await call(origin+"/api/project/level-up",{method:"POST",native:cookies.A,headers:{"content-type":"application/json"},body:JSON.stringify({project_id:example.id})});
        assert.equal(lv.status,200);assert.equal(lv.json().readiness.tier,"checklist_only");
        assert.equal(lv.json().readiness.reflection.confidenceCount,2);assert.equal(lv.json().readiness.reflection.avgConfidence,5);
        if(profile)latencies.push(["native_level_up",lv.elapsedMs]);
      }
      if(example.stage==="Launch") assert.deepEqual(readiness.stageProgress,{milestones:120,completedMilestones:120,tasks:480,completedTasks:480,percent:100});
      if(example.stage==="Revenue") assert.match(readiness.headline,/final stage.*no forward transition/);
      console.log("PASS: synthetic founder journey:",example.stage,"→",example.next??"terminal",example.tier,example.step);
    }
    // Latest cache belongs only to Revenue; a different project receives
    // truthful missing recommendation rather than another venture's action.
    const absent=structured(await mcp(ta.access_token,"get_saved_today_recommendation",{projectId:PA}),"mcp_saved_action");
    assert.equal(absent.recommendation,null);
    // Warm concurrent reads for all stages, including the dense stage case.
    for(let i=0;i<founderData.examples.length;i+=3) {
      const batch=founderData.examples.slice(i,i+3);
      const results=await Promise.all(batch.map(e=>mcp(ta.access_token,"get_project_stage_readiness",{projectId:e.id})));
      results.forEach((r,j)=>assert.equal(structured(r,"mcp_readiness_concurrent").tier,batch[j].tier));
    }
    console.log("PASS: six canonical stages, five forward transitions, truthful missing data, 480-task dense case, native Level Up parity and parallel read-only readiness");
  }
  // Exercise the real shared limiter through a tool call, not merely an SQL
  // counter. Pre-fill only the disposable fixture's current rate window.
  if (native) {
    const readKey="mcp-read:"+A;
    const second=Number((await pg.query("SELECT mod(extract(epoch from clock_timestamp()),60) AS second")).rows[0].second);
    if(second>58) await delay(Math.ceil((60-second)*1000)+100);
    await pg.query("INSERT INTO public.ip_rate_limits(key,window_start,count) VALUES($1,floor(extract(epoch from now())/60)*60,30) ON CONFLICT(key,window_start) DO UPDATE SET count=30",[readKey]);
    assert.equal((await mcp(ta.access_token,"list_buildmind_projects")).status,429);
    await pg.query("DELETE FROM public.ip_rate_limits WHERE key=$1",[readKey]);
    assert.equal((await mcp(ta.access_token,"list_buildmind_projects")).status,200);
    console.log("PASS: built Next native shared limiter enforces HTTP 429 and permits unaffected account");
  }
  failurePhase="disconnect and refresh replay";
  const disconnected = location(await form(origin + "/api/mcp/connect", { intent: "disconnect" }, linkBrowser, cookies.A));
  assert.equal(new URL(disconnected).searchParams.get("status"), "disconnected");
  assert.equal((await mcp(ta.access_token, "list_buildmind_projects")).status, 401);
  assert.equal((await mcp(tb.access_token, "list_buildmind_projects")).status, 200);
  console.log(hosted?"PASS: hosted GoTrue sessions, wrong origin/account/session denied, separate consent/token flows, disconnect and peer unaffected":"PASS: real native Supabase cookie verification, wrong origin/account/session and OAuth-cookie rejection; two separate consent/token/tool flows; tenant isolation, disconnect and unaffected peer");
  if(native||hosted){
    if(native){assert.equal(pg.backendCount()>=2,true,"parallel HTTP RPCs use multiple native PostgreSQL backends");console.log("PASS: actual parallel browser approval/resume HTTP requests have one winner on native DB");}
    else console.log("PASS: actual hosted parallel approval/resume has one winner");
    const rotation=await renew(tb.refresh_token);
    assert.equal(rotation.status,200,"real native refresh rotation");
    const nextToken=rotation.json(); assert.notEqual(nextToken.refresh_token,tb.refresh_token);
    assert.equal((await mcp(nextToken.access_token,"list_buildmind_projects")).status,200);
    const replay=await Promise.all([renew(nextToken.refresh_token),renew(nextToken.refresh_token)]);
    assert.ok(replay.filter(r=>r.status===200).length<=1);
    assert.ok(replay.some(r=>r.status===400));
    for(const r of replay) if(r.status===400) assert.equal(r.json().error,"invalid_grant");
    for(const token of [tb.access_token,nextToken.access_token,...replay.filter(r=>r.status===200).map(r=>r.json().access_token)]) assert.equal((await mcp(token,"list_buildmind_projects")).status,401);
    const code=await finish(await auth(cookies.B),cookies.B,{codeOnly:true});
    const exchanges=await Promise.all([exchange(code.code,code.verifier),exchange(code.code,code.verifier)]);
    assert.ok(exchanges.filter(r=>r.status===200).length<=1);
    assert.ok(exchanges.some(r=>r.status===400));
    for(const r of exchanges) {
      if(r.status===200) assert.equal((await mcp(r.json().access_token,"list_buildmind_projects")).status,401);
      else assert.equal(r.json().error,"invalid_grant");
    }
    console.log("PASS: actual native HTTP refresh rotation/replay and code race leave no surviving family");
    if(native)console.log("Native HTTP fixture backend count:",pg.backendCount());
  }
  await stop();
  }
  assert.ok(!logOverflow,"bounded Next output capture exceeded");
  if(hosted)assert.ok(!output.includes("BM_FIXTURE_EGRESS_BLOCKED"),"fixture attempted forbidden external egress");
  for(const value of sensitive) assert.ok(!output.includes(value),"synthetic OAuth credential appeared in captured Next process output");
  console.log("PASS: no tracked synthetic OAuth credentials in captured Next process output");
  completed=true;
} finally {
  if(monitor){profiles.push(monitor.finish());monitor=undefined;}
  if(container){try{profiles.push(await container.finish())}catch{console.log("CGROUP_PROFILE cleanup/inspection failed")};container=undefined;next=undefined;}
  if(profile)console.log("RESOURCE_PROFILE "+JSON.stringify({completed,profiles,latencies:latencySummary(latencies),limitations:cgroup?"actual Docker cgroup app and portable supervisor only; host-loopback fixture DB/TLS; no production data, actual Hostless allocation or external PostgREST RTT":"app process tree only; local TLS and native auth/RPC fixture; project rows are mock HTTP data; no hosted quota, load benchmark or real PostgREST RTT"}));
  if (next && next.exitCode === null) {
    const child=next;const finished=new Promise(resolve=>child.once("exit",resolve));
    if(profile){try{process.kill(-child.pid,"SIGTERM");}catch{child.kill();}}
    else child.kill();
    await finished;
  }
  await shutdown(proxyServer); await shutdown(dbServer);
  try{if(hostedFixture)await hostedFixture.cleanup();else if(pg)await pg.close();}finally{await rm(dir,{recursive:true,force:true});}
}
}catch(error){if(!hosted)throw error;console.error("FAIL: hosted staging smoke or cleanup, phase: "+failurePhase+"; independently audit exact run.");process.exitCode=1;}
