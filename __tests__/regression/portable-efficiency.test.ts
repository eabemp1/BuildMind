import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readPages } from "@/lib/pageReader";

const db = vi.hoisted(() => ({ claims: vi.fn(), create: vi.fn(), push: vi.fn(), from: vi.fn() }));
vi.mock("@supabase/ssr", () => ({ createServerClient: db.create }));
vi.mock("@/lib/server/adminAuth", () => ({ isAdminUser: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({
  from: db.from,
  auth: { admin: { listUsers: async () => ({ data: { users: [
    { id: "a", user_metadata: { plan: "builder" } },
    { id: "b", user_metadata: { plan: "builder" } },
  ] } }) } },
}) }));
vi.mock("@/app/api/ai/_utils", () => ({ hasAdminEnv: () => true }));
vi.mock("@/lib/cronSendLog", () => ({ claimSendSlots: async (ids: string[]) => ids }));
vi.mock("@/lib/server/notificationPrefs", () => ({ filterByNotificationPref: async (_db: unknown, ids: string[]) => ids }));
vi.mock("@/lib/server/pmfLadder", () => ({ loadPmfVisual: vi.fn() }));
vi.mock("web-push", () => ({ default: { sendNotification: db.push, setVapidDetails: vi.fn() } }));
import { middleware } from "@/middleware";
import { GET } from "@/app/api/cron/weekly-report/route";

const origin = "https://example.invalid";
beforeEach(() => {
  vi.stubEnv("APP_URL", origin);
  vi.stubEnv("NEXT_PUBLIC_APP_URL", origin);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://test.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "fixture");
  db.claims.mockResolvedValue({ data: null, error: null });
  db.create.mockReturnValue({ auth: { getClaims: db.claims } });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("request work", () => {
  it("skips cookie-free API hydration and retains CSP and referral capture", async () => {
    const res = await middleware(new NextRequest(origin + "/api/health?ref=pilot"));
    expect(db.create).not.toHaveBeenCalled();
    expect(res.headers.get("content-security-policy")).toContain("default-src 'self'");
    expect(res.cookies.get("bm_ref")?.value).toBe("pilot");
  });
  it("passes session and bearer requests through auth and releases completed timers", async () => {
    vi.useFakeTimers();
    for (const headers of [new Headers({ cookie: "sb-test-auth-token.0=fixture" }), new Headers({ authorization: "Bearer test" })]) {
      await middleware(new NextRequest(origin + "/api/projects", { headers }));
    }
    expect(db.claims).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("still redirects anonymous private pages to sign-in", async () => {
    const res = await middleware(new NextRequest(origin + "/today"));
    expect(res.headers.get("location")).toBe(origin + "/auth/login");
  });
  it("reads every distinct source and keeps results isolated and in order", async () => {
    const fetcher = vi.fn(async () => new Response("<html><h1>Demo</h1></html>", { headers: { "content-type": "text/html" } }));
    vi.stubGlobal("fetch", fetcher);
    const urls = [origin + "/a", origin + "/b", origin + "/a", origin + "/a?v=2"];
    const result = await readPages(urls, 2);
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(result.map(r => r.url)).toEqual(urls);
    expect(result.every(r => r.ok)).toBe(true);
    result[0].prices.push("changed");
    expect(result[2].prices).toEqual([]);
    await readPages([urls[0]]);
    expect(fetcher).toHaveBeenCalledTimes(4);
  });
  it.each([false, true])("delivers to each device, scopes expired cleanup and writes one summary (expiry %s)", async (expired) => {
    vi.stubEnv("CRON_SECRET", "test-only");
    vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", "fixture");
    vi.stubEnv("VAPID_PRIVATE_KEY", "fixture");
    const writes: string[] = [];
    const counts: string[] = [];
    const deleted: Array<{ user: string; subscription: string }> = [];
    const subscriptions = [0, 1, 2].map(i => ({ endpoint: `${origin}/push/${i}`, keys: { auth: `auth-${i}`, p256dh: `key-${i}` } }));
    let contextBatches = 0;
    db.push.mockResolvedValue(undefined);
    if (expired) db.push.mockRejectedValueOnce({ statusCode: 410 });
    db.from.mockImplementation((table: string) => {
      let selected = "", user = "", subscription = "", deleting = false, head = false;
      const q = {
        select(fields: string, opts?: {head: boolean}) { selected = fields; head = !!opts?.head; return q; },
        eq(field: string, value: string) {
          if (field === "user_id") user = value;
          if (field === "subscription") subscription = value;
          return q;
        },
        delete() { deleting = true; return q; },
        in: () => q, gt: () => q, gte: () => q, lte: () => q, neq: () => q, order: () => q,
        limit: () => q, insert: () => q, update: () => q,
        then(resolve: (r: unknown) => void) {
          let data: unknown[] = [];
          if (table === "subscriptions" && !head) data = ["a","b"].map(user_id=>({user_id,plan:"builder",status:"active",current_period_end:"2099-01-01T00:00:00Z"}));
          if (table === "push_subscriptions") {
            if (deleting) deleted.push({ user, subscription });
            else data = ["a","a","b"].map((id, i) => ({ user_id: id, subscription: subscriptions[i] }));
          }
          if (table === "founder_context" && selected.includes("momentum_score")) {
            contextBatches++;
            data = ["a","b"].map(user_id => ({ user_id, momentum_score: 65, streak: 0 }));
          }
          if (table === "action_logs" && head) counts.push(user);
          if (table === "reflections") data = [{ outcome: "completed" }, { outcome: "blocked" }];
          if (table === "founder_memory") writes.push(user);
          resolve({ data, count: user === "b" ? 3 : 1 });
        },
      };
      return q;
    });
    const req = new Request(origin + "/api/cron/weekly-report", { headers: { authorization: "Bearer test-only" } });
    const res = await GET(req);
    expect((await res.json()).push_sent).toBe(expired ? 2 : 3);
    expect(deleted).toEqual(expired ? [{ user: "a", subscription: JSON.stringify(subscriptions[0]) }] : []);
    expect(db.push).toHaveBeenCalledTimes(3);
    expect(contextBatches).toBe(1);
    expect(counts.sort()).toEqual(["a", "b"]);
    expect(writes.sort()).toEqual(["a", "b"]);
    expect(JSON.parse(db.push.mock.calls.find(([sub]) => sub === subscriptions[2])![1]).body).toContain("3 tasks");
  });
});
