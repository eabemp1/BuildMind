import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/ai/break-public/route";

const hooks = vi.hoisted(() => ({ rate: vi.fn(), gate: vi.fn(), model: vi.fn(), search: vi.fn(), user: vi.fn(), record: vi.fn() }));
vi.mock("@/lib/server/rateLimit", () => ({ getClientIp: () => "fixture", rateLimitAsync: hooks.rate }));
vi.mock("@/lib/server/aiBudget", () => ({ publicBreakAllowed: hooks.gate, recordCall: hooks.record }));
vi.mock("@/app/api/ai/_planCheck", () => ({ getRouteUser: hooks.user }));
vi.mock("@/app/api/ai/_utils", () => ({ groqJSON: hooks.model }));
vi.mock("@/lib/search", () => ({ webSearch: hooks.search }));

const request = (signal?: AbortSignal) => new Request("https://example.test/api/ai/break-public", {
  method: "POST", body: JSON.stringify({ idea: "A scheduling tool for independent barbers" }), signal,
});
const model = {
  verdict: "Independent barbers might need a clearer scheduling routine.",
  kill_reasons: ["It is unclear whether booking is painful enough."],
  survive_reasons: [],
  brutal_advice: "Ask two barbers what they do when a booking changes.",
  signals: { problem_severity: 2, target_clarity: 3, demand_evidence: 1, differentiation: 1, reachability: 2, monetization: 1, feasibility: 3 },
  differentiation_plan: [],
};
const links = { scraped: true, results: [{ title: "A public listing", url: "https://listing.example/" }] };

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  hooks.rate.mockResolvedValue({ ok: true });
  hooks.gate.mockResolvedValue({ live: true });
  hooks.user.mockResolvedValue({ userId: "fixture" });
  hooks.search.mockResolvedValue(links);
  hooks.model.mockResolvedValue(model);
  hooks.record.mockResolvedValue(undefined);
});
afterEach(() => { vi.useRealTimers(); });

describe("Break My Startup public quick request", () => {
  it("returns a genuine quick result with real search links", async () => {
    expect(await (await POST(request())).json()).toMatchObject({
      success: true, status: "complete", preview: false, competitors_scraped: true, data: { competitor_links: links.results },
    });
    expect(hooks.search).toHaveBeenCalledWith(expect.any(String), 4, expect.objectContaining({ sourcesOnly: true }));
  });
  it("labels a completed model assessment without real listings as partial", async () => {
    hooks.search.mockResolvedValue({ scraped: false, results: [{ title: "Generated placeholder", url: "https://placeholder.example" }] });
    const result = await (await POST(request())).json();
    expect(result).toMatchObject({ success: true, status: "partial", preview: false, competitors_scraped: false });
    expect(result.data.competitor_links).toBeUndefined();
  });
  it("returns a retry with no fallback result when the model answer is absent", async () => {
    hooks.model.mockResolvedValue(null);
    const response = await POST(request());
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ success: false, status: "retry", error: expect.any(String) });
  });
  it("remains a clearly identified wording-only preview without permission for a live run", async () => {
    hooks.gate.mockResolvedValue({ live: false });
    const result = await (await POST(request())).json();
    expect(result).toMatchObject({ success: true, status: "preview", preview: true, competitors_scraped: false });
    expect(result.data.survive_reasons).toEqual([]);
    expect(hooks.search).not.toHaveBeenCalled();
    expect(hooks.record).not.toHaveBeenCalled();
    expect(hooks.model).not.toHaveBeenCalled();
  });
  it("returns a real partial at the search sub-budget when only the search hangs", async () => {
    hooks.search.mockImplementation(() => new Promise(() => {}));
    const pending = POST(request());
    await vi.advanceTimersByTimeAsync(12_000);
    expect(await (await pending).json()).toMatchObject({ status: "partial" });
    expect(hooks.model).toHaveBeenCalledTimes(1);
  });
  it("returns retry at one 55s deadline even if the model ignores cancellation", async () => {
    let settle!: (value: typeof model) => void;
    hooks.model.mockImplementation(() => new Promise(resolve => { settle = resolve; }));
    const pending = POST(request());
    let returned = false;
    void pending.then(() => { returned = true; });
    await vi.advanceTimersByTimeAsync(54_999);
    expect(returned).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const result = await pending;
    expect(result.status).toBe(503);
    expect(await result.json()).toMatchObject({ status: "retry", success: false });
    settle(model);
    await vi.advanceTimersByTimeAsync(1);
    expect(hooks.model).toHaveBeenCalledTimes(1);
    expect(hooks.record).toHaveBeenCalledTimes(1);
  });
  it("does not start search or model when auth is still blocked at the deadline", async () => {
    let settle!: (value: { userId: string }) => void;
    hooks.user.mockImplementation(() => new Promise(resolve => { settle = resolve; }));
    const pending = POST(request());
    await vi.advanceTimersByTimeAsync(55_000);
    expect((await pending).status).toBe(503);
    settle({ userId: "fixture" });
    await vi.advanceTimersByTimeAsync(1);
    expect(hooks.search).not.toHaveBeenCalled();
    expect(hooks.model).not.toHaveBeenCalled();
    expect(hooks.record).not.toHaveBeenCalled();
  });
});
