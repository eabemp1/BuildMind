import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const providerVars = ["OPENAI_API_KEY", "GROQ_API_KEY", "OPENROUTER_API_KEY", "GEMINI_API_KEY", "MISTRAL_API_KEY", "CEREBRAS_API_KEY", "TAVILY_API_KEY", "SERPER_API_KEY", "BRAVE_SEARCH_API_KEY"];
beforeEach(() => {
  vi.useFakeTimers();
  vi.resetModules();
  for (const key of providerVars) vi.stubEnv(key, "");
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

function stalled(_url: unknown, init?: RequestInit): Promise<Response> {
  return new Promise((_, reject) => {
    const signal = init?.signal;
    if (!signal) return reject(new Error("missing request signal"));
    if (signal.aborted) return reject(signal.reason);
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
}

describe("Break Quick provider transport", () => {
  it("aborts the real search transport and admits no provider retry or fallback after the scope ends", async () => {
    vi.stubEnv("TAVILY_API_KEY", "fixture-search");
    vi.stubEnv("OPENAI_API_KEY", "fixture-model");
    const net = vi.fn(stalled);
    vi.stubGlobal("fetch", net);
    const { withinQuickBreakBudget } = await import("@/lib/server/breakQuickBudget");
    const { webSearch } = await import("@/lib/search");
    const done = withinQuickBreakBudget(12_000, scope => webSearch("synthetic abort fixture 1", 4, { sourcesOnly: true, scope }));
    const rejected = expect(done).rejects.toHaveProperty("name", "TimeoutError");
    await vi.advanceTimersByTimeAsync(12_000);
    await rejected;
    expect(net).toHaveBeenCalledTimes(1);
    expect(net.mock.calls[0][0]).toBe("https://api.tavily.com/search");
    expect(net.mock.calls[0][1]?.signal?.aborted).toBe(true);
  });
  it("aborts in-flight model transport rather than starting another provider after the deadline", async () => {
    vi.stubEnv("GROQ_API_KEY", "fixture-groq");
    vi.stubEnv("OPENROUTER_API_KEY", "fixture-router");
    const net = vi.fn(stalled);
    vi.stubGlobal("fetch", net);
    const { withinQuickBreakBudget } = await import("@/lib/server/breakQuickBudget");
    const { callModelJSON } = await import("@/lib/ai-providers");
    const pending = withinQuickBreakBudget(100, scope => callModelJSON([{ role: "user", content: "Synthetic fixture only; return JSON." }], { quickScope: scope }));
    const rejected = expect(pending).rejects.toHaveProperty("name", "TimeoutError");
    await vi.advanceTimersByTimeAsync(100);
    await rejected;
    expect(net).toHaveBeenCalledTimes(1);
    expect(net.mock.calls[0][1]?.signal?.aborted).toBe(true);
  });
  it("does not call a paid search or a model to fill in missing search links", async () => {
    vi.stubEnv("TAVILY_API_KEY", "fixture-search");
    vi.stubEnv("OPENAI_API_KEY", "fixture-model");
    const net = vi.fn(async (url: unknown) => {
      if (String(url) === "https://api.tavily.com/search") return Response.json({ results: [] });
      if (String(url).startsWith("https://lite.duckduckgo.com/")) return new Response("", { status: 404 });
      throw new Error("unexpected mocked destination");
    });
    vi.stubGlobal("fetch", net);
    const { withinQuickBreakBudget } = await import("@/lib/server/breakQuickBudget");
    const { webSearch } = await import("@/lib/search");
    const response = await withinQuickBreakBudget(12_000, scope => webSearch("synthetic no-evidence fixture", 4, { sourcesOnly: true, scope }));
    expect(response).toMatchObject({ results: [], provider: "none", scraped: false });
    expect(net.mock.calls.map(c => String(c[0])).some(url => url.includes("openai"))).toBe(false);
    expect(net).toHaveBeenCalledTimes(2);
  });
});
