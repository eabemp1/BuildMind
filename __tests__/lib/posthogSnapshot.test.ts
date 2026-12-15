import { afterEach, describe, expect, it, vi } from "vitest";
import { getPostHogSnapshot } from "@/lib/integrations/posthogSnapshot";

const token = "phx_FAKE_TOKEN_FOR_OFFLINE_TESTS";
const now = new Date("2026-12-15T10:00:00Z");
const good = new Response(JSON.stringify({ results: [[101, 49]] }));
afterEach(() => vi.unstubAllGlobals());
describe("PostHog fixed aggregate query", () => {
  it("uses the selected project and region, rejects redirects and exposes no raw provider fields", async () => {
    const fetcher = vi.fn(async () => good.clone());
    vi.stubGlobal("fetch", fetcher);
    const result = await getPostHogSnapshot({ region: "eu", project: "1234", token }, now);
    expect(result).toEqual({ ok: true, snapshot: { region: "eu", posthogProjectId: "1234", importedAt: now.toISOString(), start: "2026-12-08", end: "2026-12-15", pageviews: 101, distinctPageviewIds: 49 } });
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://eu.posthog.com/api/projects/1234/query/");
    expect(init.redirect).toBe("error");
    expect(init.cache).toBe("no-store");
    expect(String(init.body)).toContain("uniqExact(distinct_id)");
    expect(String(init.body)).not.toMatch(/SELECT \*|persons|properties|JOIN/i);
  });
  it.each([["file:///tmp", "123"],["eu", "123?url=x"], ["us", "123/../../"], ["us", "0"]])("does not request invalid target %s %s", async (region, project) => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    expect(await getPostHogSnapshot({ region, project, token }, now)).toMatchObject({ ok: false, error: "invalid" });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it.each([401,403,404,429,500])("does not turn HTTP %s or the diagnostic body into zero or user-visible secrets", async status => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(token, { status })));
    const result = await getPostHogSnapshot({ region: "us", project: "12", token }, now);
    expect(result).toMatchObject({ ok: false });
    expect(JSON.stringify(result)).not.toContain(token);
    expect(result).not.toHaveProperty("snapshot");
  });
  it.each([[], [["0", 0]], [[5, 6]], [[1, 1, "private row"]], [[3, 2], [1, 1]]])("rejects ambiguous counts %j", async results => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ results }))));
    expect(await getPostHogSnapshot({ region: "us", project: "12", token }, now)).toMatchObject({ ok: false, error: "unknown" });
  });
  it("preserves actual zero as zero tracked pageviews, not zero users or conversions", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ results: [[0,0]] }))));
    expect(await getPostHogSnapshot({ region: "us", project: "12", token }, now)).toMatchObject({ ok: true, snapshot: { pageviews: 0, distinctPageviewIds: 0 } });
  });
});
