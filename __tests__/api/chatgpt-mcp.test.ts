import { describe, expect, it, vi } from "vitest";
import { generateKeyPair, SignJWT } from "jose";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getMcpConfig, protectedResourceMetadata, MCP_SCOPE } from "@/lib/server/mcp/config";
import { bearerToken, verifyMcpIdentity, findMcpPrincipal } from "@/lib/server/mcp/auth";
import { makeMcpData, type McpData } from "@/lib/server/mcp/data";
import { handleMcpPost } from "@/lib/server/mcp/http";

const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const P1 = "11111111-1111-4111-8111-111111111111";
const P2 = "22222222-2222-4222-8222-222222222222";
const P3 = "33333333-3333-4333-8333-333333333333";
const env = {
  BUILDMIND_MCP_ENABLED: "1",
  BUILDMIND_MCP_GRANT_LIFECYCLE_VERIFIED: "1",
  BUILDMIND_MCP_ACCOUNT_LINK_ENABLED: "1",
  BUILDMIND_MCP_LINK_PUBLIC_SUBJECT_VERIFIED: "1",
  BUILDMIND_MCP_LINK_CLIENT_ID: "fixture-link-client",
  BUILDMIND_MCP_LINK_CLIENT_SECRET: "fixture-link-secret-not-real",
  BUILDMIND_MCP_LINK_COOKIE_KEY: Buffer.alloc(32, 9).toString("base64url"),
  BUILDMIND_MCP_ISSUER_ISOLATED: "1",
  BUILDMIND_MCP_RESOURCE: "https://buildmind.example/api/mcp",
  BUILDMIND_MCP_ISSUER: "https://issuer.example/oauth",
  BUILDMIND_MCP_JWKS_URL: "https://issuer.example/oauth/jwks",
  BUILDMIND_MCP_CLIENT_ID: "test-client",
  NEXT_PUBLIC_SUPABASE_URL: "https://db.example",
  SUPABASE_SERVICE_ROLE_KEY: "fixture-only",
};
const config = getMcpConfig(env)!;
const req = (body: unknown, headers: Record<string, string> = {}, url = config.resource) => new Request(url, {
  method: "POST",
  headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers },
  body: JSON.stringify(body),
});
const rpc = (method: string, params?: object) => ({ jsonrpc: "2.0", id: 1, method, ...(params ? { params } : {}) });
const call = (name: string, args: object = {}) => rpc("tools/call", { name, arguments: args });
const tokenShape = "aaa.bbb.ccc";
const authHeader = { Authorization: `Bearer ${tokenShape}` };
const fixture = {
  projects: [
    { id: P1, user_id: USER, name: "Alpha", title: null, startup_stage: "Validation", current_mrr: 0 },
    { id: P2, user_id: USER, name: "Beta", title: null, startup_stage: "Idea", current_mrr: null },
    { id: P3, user_id: OTHER, name: "Secret third-party project", title: null, startup_stage: "Revenue", current_mrr: 50000 },
  ],
  user_behavior_state: [
    { user_id: USER, key: "today_action_cache", value: {
      projectId: P1, stage: "Validation", date: "2026-12-29", generatedAt: "2026-12-29T10:00:00.000Z",
      data: { action: "Interview two founders", why: "Validate the problem", time: "30 minutes", target_user: "SENSITIVE", message: "PRIVATE OUTREACH DRAFT" },
      intelligence: { internal: "HIDDEN" },
    } },
    { user_id: OTHER, key: "today_action_cache", value: { action: "LEAK" } },
  ],
  milestones: [
    { id: "m1", user_id: USER, project_id: P1, title: "Private milestone", status: "completed", stage: "Validation" },
    { id: "m2", user_id: USER, project_id: P2, title: "Beta milestone", status: "completed", stage: "Idea" },
    { id: "m3", user_id: OTHER, project_id: P1, title: "Other milestone", status: "completed", stage: "Validation" },
  ],
  tasks: [
    { user_id: USER, milestone_id: "m1", is_completed: true, milestones: { project_id: P1, user_id: USER } },
    { user_id: USER, milestone_id: "m2", is_completed: true, milestones: { project_id: P2, user_id: USER } },
    { user_id: OTHER, milestone_id: "m1", is_completed: false, milestones: { project_id: P1, user_id: USER } },
  ],
  reflections: [
    { user_id: USER, project_id: P1, confidence: 4, outcome: "completed", created_at: "2026-12-28T12:00:00Z" },
    { user_id: USER, project_id: P1, confidence: 4, outcome: "completed", created_at: "2026-12-28T12:00:00Z" },
    { user_id: USER, project_id: P1, confidence: 4, outcome: "completed", created_at: "2026-12-28T12:00:00Z" },
    { user_id: USER, project_id: P2, confidence: 1, outcome: "blocked", created_at: "2026-12-28T12:00:00Z" },
    { user_id: USER, project_id: null, confidence: 1, outcome: "blocked", created_at: "2026-12-28T12:00:00Z" },
    { user_id: OTHER, project_id: P1, confidence: 1, outcome: "blocked", created_at: "2026-12-28T12:00:00Z" },
  ],
  project_stage_evidence: [
    { user_id: USER, project_id: P1, from_stage: "Validation", to_stage: "MVP", evidence_type: "experiment", details: "Confidential numbers" },
    { user_id: USER, project_id: P1, from_stage: "Validation", to_stage: "MVP", evidence_type: "artifact" },
    { user_id: USER, project_id: P2, from_stage: "Validation", to_stage: "MVP", evidence_type: "experiment" },
  ],
  chatgpt_mcp_grants: [
    { user_id: USER, issuer: config.issuer, subject: "issuer-user-1", client_id: config.clientId, granted_at: "2026-12-28T08:00:00Z", revoked_at: null },
    { user_id: OTHER, issuer: config.issuer, subject: "issuer-user-2", client_id: config.clientId, granted_at: "2026-12-28T08:00:00Z", revoked_at: "2026-12-28T09:00:00Z" },
  ],
};
/** Query fixture deliberately returns extra columns even after select: output
 * projection tests catch leaks; filters run over all owners and projects. */
function dbFixture(tables: Record<string, any[]> = fixture, errorTable?: string) {
  const reads: string[] = [];
  const from = (table: string) => {
    reads.push(table);
    let rows = [...(tables[table] ?? [])];
    let error = table === errorTable ? { message: "sensitive upstream error" } : null;
    let head = false, cap = Infinity;
    const attr = (r: any, k: string) => k.split(".").reduce((obj, key) => obj?.[key], r);
    const response = () => ({ data: head ? null : rows.slice(0, cap), count: rows.length, error });
    const q: any = {
      select: (_: string, opt?: { head?: boolean }) => { head = opt?.head ?? false; return q; },
      eq: (k: string, v: unknown) => { rows = rows.filter(r => attr(r, k) === v); return q; },
      is: (k: string, v: unknown) => { rows = rows.filter(r => attr(r, k) === v); return q; },
      in: (k: string, vs: unknown[]) => { rows = rows.filter(r => vs.includes(attr(r, k))); return q; },
      gte: (k: string, v: string) => { rows = rows.filter(r => attr(r, k) >= v); return q; },
      order: () => q,
      limit: (n: number) => { cap = n; return q; },
      maybeSingle: () => Promise.resolve({ data: rows[0] ?? null, error }),
      then: (resolve: (v: ReturnType<typeof response>) => unknown, reject: (err: unknown) => unknown) => Promise.resolve(response()).then(resolve, reject),
    };
    return q;
  };
  return { db: { from } as unknown as SupabaseClient, reads };
}
const makeData = (db = dbFixture().db): McpData => makeMcpData(db, { userId: USER });

describe("MCP configuration and OAuth", () => {
  it("is deliberately off by default and refuses built-in session issuer", () => {
    expect(getMcpConfig({})).toBeNull();
    expect(getMcpConfig({ ...env, BUILDMIND_MCP_ISSUER_ISOLATED: "0" })).toBeNull();
    expect(getMcpConfig({ ...env, BUILDMIND_MCP_ISSUER: "https://buildmind.example/api/mcp-issuer", BUILDMIND_MCP_JWKS_URL: "https://buildmind.example/api/mcp-issuer/jwks" })).toBeNull();
    expect(getMcpConfig({ ...env, BUILDMIND_MCP_ISSUER: "https://db.example/auth/v1", BUILDMIND_MCP_JWKS_URL: "https://db.example/auth/v1/jwks" })).toBeNull();
    expect(getMcpConfig({ ...env, BUILDMIND_MCP_JWKS_URL: "https://attacker.example/jwks" })).toBeNull();
    expect(getMcpConfig({ ...env, SUPABASE_SERVICE_ROLE_KEY: undefined })).toBeNull();
    expect(protectedResourceMetadata(config)).toEqual({
      resource: config.resource, authorization_servers: [config.issuer], scopes_supported: [MCP_SCOPE], bearer_methods_supported: ["header"],
    });
  });
  it("validates actual JWT signatures, resource, client, scope, age and token type", async () => {
    const { privateKey, publicKey } = await generateKeyPair("ES256");
    const signing = (patch: Record<string, unknown> = {}, typ = "at+jwt") => {
      const now = Math.floor(Date.now() / 1000);
      return new SignJWT({
        iss: config.issuer, aud: config.resource, sub: "issuer-user-1", iat: now,
        exp: now + 600, jti: "fixture-jti", client_id: config.clientId, scope: MCP_SCOPE, ...patch,
      }).setProtectedHeader({ alg: "ES256", typ }).sign(privateKey);
    };
    const verify = async (patch?: Record<string, unknown>, typ?: string) => verifyMcpIdentity(await signing(patch, typ), config, async () => publicKey);
    expect(await verify()).toMatchObject({ subject: "issuer-user-1", issuer: config.issuer, clientId: config.clientId, issuedAt: expect.any(Number) });
    for (const bad of [
      { aud: "authenticated" }, { aud: [config.resource, "other"] },
      { client_id: "other-client" }, { scope: "openid" }, { iss: "https://wrong.example" },
      { exp: Math.floor(Date.now() / 1000) - 30 }, { exp: Math.floor(Date.now() / 1000) + 9999 },
    ]) expect(await verify(bad)).toBeNull();
    expect(await verify({}, "JWT")).toBeNull();
    const wrong = await generateKeyPair("ES256");
    expect(await verifyMcpIdentity(await signing(), config, async () => wrong.publicKey)).toBeNull();
    expect(bearerToken("Basic aaa.bbb.ccc")).toBeNull();
    expect(bearerToken("Bearer aaa.bbb.ccc")).toBe(tokenShape);
  });
  it("maps only an active exact issuer/client/subject grant, never a user ID supplied by the client", async () => {
    const { db } = dbFixture();
    const issuedAt = Date.parse("2026-12-29T09:00:00Z") / 1000;
    expect(await findMcpPrincipal(db, { subject: "issuer-user-1", issuer: config.issuer, clientId: config.clientId, issuedAt })).toEqual({ userId: USER });
    expect(await findMcpPrincipal(db, { subject: "issuer-user-2", issuer: config.issuer, clientId: config.clientId, issuedAt })).toBeNull();
    expect(await findMcpPrincipal(db, { subject: USER, issuer: config.issuer, clientId: config.clientId, issuedAt })).toBeNull();
    expect(await findMcpPrincipal(db, { subject: "issuer-user-1", issuer: config.issuer, clientId: "bad", issuedAt })).toBeNull();
    expect(await findMcpPrincipal(db, { subject: "issuer-user-1", issuer: config.issuer, clientId: config.clientId, issuedAt: Date.parse("2026-12-27T09:00:00Z") / 1000 })).toBeNull();
  });
});
describe("MCP founder intelligence", () => {
  it("lists only connected founder projects, and never exposes owner IDs or financial records", async () => {
    const result = await makeData().listProjects();
    expect(result.projects).toEqual([{ projectId: P1, name: "Alpha", stage: "Validation" }, { projectId: P2, name: "Beta", stage: "Idea" }]);
    expect(JSON.stringify(result)).not.toContain(OTHER);
    expect(JSON.stringify(result)).not.toContain("current_mrr");
  });
  it("shows only matching cached Today output and never drafts or internal state", async () => {
    const result = await makeData().getSavedRecommendation(P1);
    expect(result.recommendation).toMatchObject({ action: "Interview two founders", rationale: "Validate the problem", date: "2026-12-29" });
    expect(JSON.stringify(result)).not.toMatch(/SENSITIVE|PRIVATE OUTREACH DRAFT|HIDDEN/);
    expect((await makeData().getSavedRecommendation(P2)).recommendation).toBeNull();
    const changed = { ...fixture, projects: fixture.projects.map(p => p.id === P1 ? { ...p, startup_stage: "Launch" } : p) };
    expect((await makeData(dbFixture(changed).db).getSavedRecommendation(P1)).recommendation).toBeNull();
  });
  it("returns valid saved actions even when supporting fields are absent, never fabricates missing text or invalid dates", async () => {
    const base = fixture.user_behavior_state[0].value;
    const withCache = (cache: object) => makeData(dbFixture({...fixture,user_behavior_state:[{user_id:USER,key:"today_action_cache",value:cache}]}).db);
    const result=await withCache({...base,data:{action:"Test one assumption",why:null,time:"  "}}).getSavedRecommendation(P1);
    expect(result.recommendation).toMatchObject({action:"Test one assumption",rationale:null,estimatedTime:null});
    expect((await withCache({...base,date:"2026-02-30"}).getSavedRecommendation(P1)).recommendation).toBeNull();
    expect((await withCache({...base,data:{action:"   "}}).getSavedRecommendation(P1)).recommendation).toBeNull();
  });
  it("rejects another owner's project before any recommendation or evidence read", async () => {
    const { db, reads } = dbFixture();
    await expect(makeData(db).getSavedRecommendation(P3)).rejects.toThrow("Project not found");
    await expect(makeData(db).getStageReadiness(P3)).rejects.toThrow("Project not found");
    expect(reads).toEqual(["projects", "projects"]);
  });
  it("reuses project-scoped stage engine, excludes foreign/unassigned data and fails on upstream errors", async () => {
    const result = await makeData().getStageReadiness(P1, new Date("2026-12-29T12:00:00Z"));
    expect(result.stageProgress).toEqual({ milestones: 1, completedMilestones: 1, tasks: 1, completedTasks: 1, percent: 100 });
    expect(result.reflections).toMatchObject({ count: 3, confidenceCount: 3, avgConfidence: 4, overrides: 0, meetsBar: true });
    expect(result.nextStep.kind).toBe("review");
    expect(result.evidence?.gaps.some(g=>g.label==="The specific solution, and why")).toBe(true);
    expect(result.tier).toBe("ready");
    expect(JSON.stringify(result)).not.toMatch(/Confidential numbers|Private milestone|current_mrr/);
    await expect(makeData(dbFixture(fixture, "project_stage_evidence").db).getStageReadiness(P1)).rejects.toThrow("temporarily unavailable");
    const many = { ...fixture, milestones: Array.from({ length: 501 }, (_, i) => ({ ...fixture.milestones[0], id: String(i) })) };
    await expect(makeData(dbFixture(many).db).getStageReadiness(P1)).rejects.toThrow("Too many records");
  });
});
describe("real SDK Streamable HTTP endpoint", () => {
  const authorize = vi.fn(async () => ({ data: makeData() }));
  const deps = { authorize };
  it("provides static OAuth-required discovery without touching personal data", async () => {
    authorize.mockClear();
    const init = await handleMcpPost(req(rpc("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test", version: "1.0" } })), config, deps);
    expect(init.status).toBe(200);
    expect((await init.json()).result.serverInfo.name).toBe("BuildMind");
    const listing = await handleMcpPost(req(rpc("tools/list")), config, deps);
    expect(listing.status).toBe(200);
    expect(listing.headers.get("Cache-Control")).toBe("private, no-store");
    const body = await listing.json();
    expect(body.result.tools).toHaveLength(3);
    for (const tool of body.result.tools) {
      expect(tool.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false, openWorldHint: false });
      expect(tool._meta.securitySchemes).toEqual([{ type: "oauth2", scopes: [MCP_SCOPE] }]);
      expect(tool.securitySchemes).toEqual(tool._meta.securitySchemes);
      expect(tool.outputSchema).toMatchObject({ type: "object", additionalProperties: false });
    }
    expect(authorize).not.toHaveBeenCalled();
  });
  it("returns HTTP OAuth challenge without valid bearer and refuses revoked/missing grant", async () => {
    const denied = await handleMcpPost(req(call("list_buildmind_projects")), config, deps);
    expect(denied.status).toBe(401);
    expect(denied.headers.get("WWW-Authenticate")).toContain(config.metadata);
    const invalid = await handleMcpPost(req(call("list_buildmind_projects"), authHeader), config, { authorize: async () => null });
    expect(invalid.status).toBe(401);
    expect(invalid.headers.get("WWW-Authenticate")).toContain("invalid_token");
    const capped = await handleMcpPost(req(call("list_buildmind_projects"), authHeader), config, { authorize: async () => "limited" });
    expect(capped.status).toBe(429);
  });
  it("executes real SDK tools with scoped fixture and validates extra args/unknown writes", async () => {
    const valid = await handleMcpPost(req(call("get_saved_today_recommendation", { projectId: P1 }), authHeader), config, deps);
    expect(valid.status).toBe(200);
    expect((await valid.json()).result.structuredContent.recommendation.action).toBe("Interview two founders");
    for (const action of [
      call("get_saved_today_recommendation", { projectId: P3 }),
      call("get_saved_today_recommendation", { projectId: P1, userId: OTHER }),
      call("list_buildmind_projects", { userId: OTHER }),
      call("complete_recommendation", { projectId: P1 }),
    ]) {
      const rejected = await handleMcpPost(req(action, authHeader), config, deps);
      expect((await rejected.json()).result.isError).toBe(true);
    }
  });
  it("supports a real interoperable SDK client handshake, listing and scoped founder brief reads", async () => {
    let active = true;
    const transport = new StreamableHTTPClientTransport(new URL(config.resource), {
      requestInit: { headers: authHeader, redirect: "error" },
      fetch: async (url, init) => {
        const request = new Request(url, init);
        // No network or external authorization client: test the actual HTTP
        // handler's Web Request/Response boundary and negotiate SDK protocol.
        expect(request.url).toBe(config.resource);
        if (request.method !== "POST") return new Response(null, { status: 405 });
        return handleMcpPost(request, config, { authorize: async () => active ? { data: makeData() } : null });
      },
    });
    const client = new Client({ name: "independent-mcp-client-fixture", version: "1.0.0" });
    try {
      await client.connect(transport);
      expect(client.getServerVersion()?.name).toBe("BuildMind");
      const listing = await client.listTools();
      expect(listing.tools.map(t => t.name).sort()).toEqual([
        "get_project_stage_readiness", "get_saved_today_recommendation", "list_buildmind_projects",
      ]);
      const projects = await client.callTool({ name: "list_buildmind_projects", arguments: {} });
      expect(projects.structuredContent).toMatchObject({ projects: [{ projectId: P1 }, { projectId: P2 }] });
      const [saved, readiness] = await Promise.all([
        client.callTool({ name: "get_saved_today_recommendation", arguments: { projectId: P1 } }),
        client.callTool({ name: "get_project_stage_readiness", arguments: { projectId: P1 } }),
      ]);
      expect(saved.structuredContent).toMatchObject({ projectId: P1, stage: "Validation", recommendation: { action: "Interview two founders" } });
      expect(readiness.structuredContent).toMatchObject({ projectId: P1, currentStage: "Validation" });
      expect((await client.callTool({ name: "get_saved_today_recommendation", arguments: { projectId: P2 } })).structuredContent).toMatchObject({ recommendation: null });
      expect((await client.callTool({ name: "get_saved_today_recommendation", arguments: { projectId: P3 } })).isError).toBe(true);
      active = false;
      await expect(client.callTool({ name: "list_buildmind_projects", arguments: {} })).rejects.toThrow();
    } finally { await client.close(); }
  });
  it("validates structured result schemas and fails closed on unexpected output fields", async () => {
    const original = makeData();
    const overridden = { ...original, listProjects: async () => ({ ...await original.listProjects(), secret: "must not return" }) };
    const invalid = await handleMcpPost(req(call("list_buildmind_projects"), authHeader), config, {
      authorize: async () => ({ data: overridden }),
    });
    const body = await invalid.json();
    expect(body.result.isError).toBe(true);
    expect(JSON.stringify(body)).not.toContain("must not return");
    expect(JSON.stringify(body)).not.toContain("Invalid input");
  });
  it("rejects unsupported origins, hosts, oversized body and batches", async () => {
    expect((await handleMcpPost(req(rpc("tools/list"), { Origin: "https://evil.example" }), config, deps)).status).toBe(403);
    expect((await handleMcpPost(req(rpc("tools/list"), { Host: "evil.example" }), config, deps)).status).toBe(403);
    expect((await handleMcpPost(req([rpc("tools/list"), call("list_buildmind_projects")]), config, deps)).status).toBe(400);
    expect((await handleMcpPost(req(rpc("tools/list", { oversized: "x".repeat(20000) })), config, deps)).status).toBe(413);
    expect((await handleMcpPost(req(rpc("tools/list")), null, deps)).status).toBe(404);
  });
});
