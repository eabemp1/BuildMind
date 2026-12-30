import { describe, expect, it, vi } from "vitest";
import { commitAlternativeSwap } from "@/lib/today/swapCommit";

const requested = { projectId: "p1", dayKey: "2026-12-18", action: "Ask two owners", originalInstance: "original" };
const cache = {
  date: requested.dayKey, projectId: requested.projectId, instance: "fresh", stage: "MVP", generatedAt: "2026-12-18T12:00:00Z", source: "today-action",
  data: { action: requested.action, message: requested.action, why: "Chosen", time: "20 min", isAI: true },
};
const success = (confirmed: unknown = cache) => Response.json({ ok: true, cacheUpdated: true, cache: confirmed });
function deferred() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((ok) => { resolve = ok; });
  return { resolve, promise };
}

describe("alternative swap commit", () => {
  it("waits until a matching server commit and then adopts its exact date and instance", async () => {
    const server = deferred();
    const adopt = vi.fn();
    const run = commitAlternativeSwap(requested, () => server.promise, () => true, adopt);
    expect(adopt).not.toHaveBeenCalled();
    server.resolve(success());
    expect(await run).toBe("committed");
    expect(adopt).toHaveBeenCalledOnce();
    expect(adopt).toHaveBeenCalledWith(cache);
  });

  it.each([409, 500])("preserves the original on HTTP %s", async (status) => {
    const adopt = vi.fn();
    expect(await commitAlternativeSwap(requested, async () => Response.json({ ok: false }, { status }), () => true, adopt)).toBe("unconfirmed");
    expect(adopt).not.toHaveBeenCalled();
  });

  it("preserves the original on a network failure", async () => {
    const adopt = vi.fn();
    expect(await commitAlternativeSwap(requested, async () => { throw new Error("offline"); }, () => true, adopt)).toBe("unconfirmed");
    expect(adopt).not.toHaveBeenCalled();
  });

  it("ignores a successful response after concurrent generation changes the view", async () => {
    let stillCurrent = true;
    const server = deferred();
    const adopt = vi.fn();
    const run = commitAlternativeSwap(requested, () => server.promise, () => stillCurrent, adopt);
    stillCurrent = false;
    server.resolve(success());
    expect(await run).toBe("superseded");
    expect(adopt).not.toHaveBeenCalled();
  });

  it.each([
    { ...cache, projectId: "wrong" }, { ...cache, date: "2026-12-19" }, { ...cache, instance: "original" },
    { ...cache, data: { ...cache.data, log_row_id: "stale" } },
  ])("does not adopt an out-of-scope or previously bound receipt: %o", async (confirmed) => {
    const adopt = vi.fn();
    expect(await commitAlternativeSwap(requested, async () => success(confirmed), () => true, adopt)).toBe("unconfirmed");
    expect(adopt).not.toHaveBeenCalled();
  });
});
