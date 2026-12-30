import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ getUser: vi.fn(), from: vi.fn() }));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ auth: { getUser: db.getUser }, from: db.from }) }));

import { GET, POST } from "@/app/api/ai/embed-tags/route";

const url = "https://stage.example.invalid/api/ai/embed-tags";
function get(token?: string) {
  return new NextRequest(url, { headers: token ? { authorization: "Bearer " + token } : {} });
}
function post(userId: string, token?: string) {
  return new NextRequest(url, { method: "POST", headers: token ? { authorization: "Bearer " + token } : {}, body: JSON.stringify({ userId }) });
}

describe("embedding cost switch retains auth and never mutates when unavailable", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://fixture.example.invalid");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "fixture-admin");
    vi.stubEnv("CRON_SECRET", "fixture-cron");
    vi.stubEnv("OPENAI_API_KEY", "fixture-key");
    vi.stubEnv("OPENAI_EMBEDDINGS_API_KEY", "separate-fixture-key");
    vi.stubEnv("OPENAI_FIRST", "off");
    vi.stubEnv("OPENAI_EMBEDDINGS", "");
    delete process.env.OPENAI_EMBEDDINGS;
    vi.stubGlobal("fetch", vi.fn());
    db.getUser.mockResolvedValue({ data: { user: { id: "owner-a" } }, error: null });
    db.from.mockImplementation(() => { throw Error("Unexpected founder-memory query"); });
  });
  afterEach(() => {
    vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.resetAllMocks();
  });

  it("still returns unauthorized to anonymous GET, POST and invalid cron sweep", async () => {
    for (const res of [await GET(get()), await POST(post("owner-a")), await GET(get("wrong-cron"))]) {
      expect(res.status).toBe(401);
    }
    expect(db.getUser).not.toHaveBeenCalled();
    expect(db.from).not.toHaveBeenCalled();
  });

  it("checks session ownership before returning the disabled outcome", async () => {
    expect((await POST(post("owner-b", "session"))).status).toBe(403);
    const response = await POST(post("owner-a", "session"));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ skipped: true, reason: "OpenAI embeddings disabled", processed: 0 });
    expect(db.getUser).toHaveBeenCalledTimes(2);
    expect(db.from).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("skips authorized cron and scoped coach requests without Auth or DB work", async () => {
    for (const request of [get("fixture-cron"), post("owner-a", "fixture-cron")]) {
      const response = request.method === "GET" ? await GET(request) : await POST(request);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ skipped: true, processed: 0 });
    }
    expect(db.getUser).not.toHaveBeenCalled();
    expect(db.from).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects malformed scoped cron requests without widening to an all-founder sweep", async () => {
    vi.stubEnv("OPENAI_EMBEDDINGS", "on");
    for (const body of ["{", "null", "[]", '{"userId":null}', '{"userId":0}', '{"userId":""}']) {
      const request = new NextRequest(url, {
        method: "POST", headers: { authorization: "Bearer fixture-cron" }, body,
      });
      expect((await POST(request)).status).toBe(400);
    }
    expect(db.from).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("never clears vectors if explicitly enabled but the provider key is missing", async () => {
    vi.stubEnv("OPENAI_EMBEDDINGS", "on");
    vi.stubEnv("OPENAI_EMBEDDINGS_API_KEY", "");
    delete process.env.OPENAI_EMBEDDINGS_API_KEY;
    const response = await GET(get("fixture-cron"));
    expect(await response.json()).toMatchObject({ skipped: true, reason: "OpenAI embeddings unavailable", processed: 0 });
    expect(db.from).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("never uses the gated primary key as the embeddings key", async () => {
    vi.stubEnv("OPENAI_EMBEDDINGS", "on");
    vi.stubEnv("OPENAI_EMBEDDINGS_API_KEY", "fixture-key");
    expect(await (await GET(get("fixture-cron"))).json()).toMatchObject({ skipped: true, reason: "OpenAI embeddings unavailable", processed: 0 });
    expect(db.from).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("explicit on overrides inherited off and continues the existing authorized stale query", async () => {
    vi.stubEnv("OPENAI_EMBEDDINGS", "on");
    const chain = { select: vi.fn(() => chain), or: vi.fn(async () => ({ count: 0, error: null })) };
    db.from.mockReturnValue(chain);
    const response = await GET(get("fixture-cron"));
    expect(await response.json()).toMatchObject({ skipped: true, reason: "no records", processed: 0 });
    expect(db.from).toHaveBeenCalledWith("founder_memory");
    expect(db.getUser).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
});
