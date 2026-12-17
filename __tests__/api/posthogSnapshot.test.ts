import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({
  user: "2524eade-1942-46de-9018-763e287ed397" as string | null,
  owner: true,
  dbUnavailable: false,
  writesRejected: false,
  fetch: vi.fn(),
  save: vi.fn(),
  remove: vi.fn(),
  eq: vi.fn(),
  gate: vi.fn(),
  existing: false,
}));
const PROJECT = "5912e0a3-511f-4945-8f36-bb21ce698a5d";
const key = "phx_TEST_ONLY_NEVER_A_REAL_KEY";
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: h.user ? { id: h.user } : null } }) } }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ from: (table: string) => {
    const q = {
      select: () => q,
      eq: (field: string, value: string) => { h.eq(table, field, value); return q; },
      maybeSingle: async () => table === "projects"
        ? { data: h.owner ? { id: PROJECT } : null, error: null }
        : { data: null, error: h.dbUnavailable ? {} : null },
      upsert: async (value: unknown) => { h.save(value); return { error: h.writesRejected ? {} : null }; },
      delete: () => { h.remove(table); return q; },
    };
    if (h.existing && table === "posthog_project_snapshots") {
      Object.assign(q, {
        order: () => q,
        limit: async () => ({ data: [{ project: { id: PROJECT, name: "Calico Books" } }], error: null }),
      });
    }
    return q;
  } }),
}));
vi.mock("@/lib/server/rateLimit", () => ({ rateLimitAsync: h.gate }));
import { GET, POST, DELETE } from "@/app/api/integrations/posthog/snapshot/route";

const url = "https://buildmind.example/api/integrations/posthog/snapshot";
const req = (origin = "https://buildmind.example", extra = {}) => new Request(url, {
  method: "POST", headers: { origin, "content-type": "application/json" },
  body: JSON.stringify({ buildmindProjectId: PROJECT, project: "12", region: "us", token: key, ...extra }),
});
beforeEach(() => {
  h.user = "2524eade-1942-46de-9018-763e287ed397"; h.owner = true; h.dbUnavailable = false; h.writesRejected = false; h.existing = false;
  vi.resetAllMocks();
  h.gate.mockResolvedValue({ ok: true });
  vi.stubEnv("POSTHOG_SNAPSHOT_ENABLED", "1");
  h.fetch.mockImplementation(async () => new Response(JSON.stringify({ results: [[12, 6]] })));
  vi.stubGlobal("fetch", h.fetch);
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("PostHog project snapshot HTTP boundary", () => {
  it("persists only aggregate snapshot metadata, never a token or raw provider fields", async () => {
    const r = await POST(req());
    expect(r.status).toBe(200);
    expect(h.save).toHaveBeenCalledTimes(1);
    expect(h.save).toHaveBeenCalledWith({ user_id: h.user, project_id: PROJECT, snapshot: expect.objectContaining({ region: "us", posthogProjectId: "12", pageviews: 12, distinctPageviewIds: 6 }), updated_at: expect.any(String) });
    expect(h.eq).toHaveBeenCalledWith("projects", "user_id", h.user);
    expect(JSON.stringify(h.save.mock.calls)).not.toContain(key);
    expect(await r.text()).not.toContain(key);
  });
  it.each([["missing auth", 401],["other owner's project", 404],["unavailable storage", 503],["cross origin", 403],["injected source", 400],["feature off",404]])("refuses %s before calling provider", async (condition, code) => {
    if (condition === "missing auth") h.user = null;
    if (condition === "other owner's project") h.owner = false;
    if (condition === "unavailable storage") h.dbUnavailable = true;
    if (condition === "feature off") vi.stubEnv("POSTHOG_SNAPSHOT_ENABLED", "0");
    const r = await POST(req(condition === "cross origin" ? "https://other.example" : undefined, condition === "injected source" ? { query: "select * from persons" } : {}));
    expect(r.status).toBe(code);
    expect(h.fetch).not.toHaveBeenCalled();
    expect(h.save).not.toHaveBeenCalled();
  });
  it("blocks a parallel import attempt before provider access even if the first request fails", async () => {
    h.gate.mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce({ ok: false });
    h.fetch.mockResolvedValueOnce(new Response(null, { status: 503 }));
    const results = await Promise.all([POST(req()), POST(req())]);
    expect(results.map(r => r.status).sort()).toEqual([429, 502]);
    expect(h.gate).toHaveBeenCalledTimes(2);
    expect(h.gate).toHaveBeenCalledWith(`posthog-snapshot:${h.user}:${PROJECT}`, 1, 300_000, { failClosed: true });
    expect(h.fetch).toHaveBeenCalledTimes(1);
    expect(h.save).not.toHaveBeenCalled();
  });
  it("fails closed before provider access when the attempt gate rejects", async () => {
    h.gate.mockResolvedValue({ ok: false });
    expect((await POST(req())).status).toBe(429);
    expect(h.fetch).not.toHaveBeenCalled();
    expect(h.save).not.toHaveBeenCalled();
  });
  it("denied key does not replace saved snapshot, and a failed write is not success", async () => {
    h.fetch.mockResolvedValueOnce(new Response(key, { status: 403 }));
    const denied = await POST(req());
    expect(denied.status).toBe(422);
    expect(await denied.text()).not.toContain(key);
    expect(h.save).not.toHaveBeenCalled();
    h.writesRejected = true;
    expect((await POST(req())).status).toBe(503);
  });
  it("exposes disabled Settings management only when an owned saved snapshot exists", async () => {
    vi.stubEnv("POSTHOG_SNAPSHOT_ENABLED", "0");
    h.existing = true;
    expect(await (await GET(new Request(url))).json()).toEqual({
      projects: [{ id: PROJECT, name: "Calico Books" }], importsEnabled: false,
    });
    expect(h.eq).toHaveBeenCalledWith("posthog_project_snapshots", "user_id", h.user);
    expect(h.eq).toHaveBeenCalledWith("posthog_project_snapshots", "project.user_id", h.user);
    expect(h.fetch).not.toHaveBeenCalled();
  });
  it("scopes reads and removals to both user and project, even if the flag is off for removal", async () => {
    const target = url + "?projectId=" + PROJECT;
    expect((await GET(new Request(target))).status).toBe(200);
    expect(h.eq).toHaveBeenCalledWith("posthog_project_snapshots", "user_id", h.user);
    expect(h.eq).toHaveBeenCalledWith("posthog_project_snapshots", "project_id", PROJECT);
    h.eq.mockClear();
    vi.stubEnv("POSTHOG_SNAPSHOT_ENABLED", "0");
    expect((await DELETE(new Request(target,{method: "DELETE", headers:{origin:"https://buildmind.example"}}))).status).toBe(200);
    expect(h.eq).toHaveBeenCalledWith("posthog_project_snapshots", "user_id", h.user);
    expect(h.eq).toHaveBeenCalledWith("posthog_project_snapshots", "project_id", PROJECT);
    expect(h.fetch).not.toHaveBeenCalled();
  });
});
