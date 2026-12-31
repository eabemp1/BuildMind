import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/founder-context/swap-action/route";

const h = vi.hoisted(() => {
  const state = { ownProject: true, writeHit: true, day: "", action: "", cacheProject: "p1", instance: "old-instance", activePin: false, cacheDay: "", pinId: undefined as string | undefined };
  const update = vi.fn();
  const upsert = vi.fn();
  const repoint = vi.fn(async () => true);
  const recordSwap = vi.fn();
  const from = vi.fn((table: string) => {
    let writing = false;
    const self = {
      select: vi.fn(() => self),
      eq: vi.fn(() => self),
      is: vi.fn(() => self),
      maybeSingle: async () => {
        if (table === "projects") return { data: state.ownProject ? { id: "p1" } : null, error: null };
        if (table === "user_behavior_state") return { data: {
          updated_at: "2026-12-18T12:00:00.000Z",
          value: { projectId: state.cacheProject, date: state.cacheDay || state.day, instance: state.instance, stage: "MVP", source: "today-action", data: {
            action: state.action, platform: "Email", target_user: "Owners", time: "20 minutes",
            log_row_id: "old-shown", intelligence: { recommendation_id: "old-fI" }, pinId: state.pinId
          }}
        }, error: null };
        return { data: null, error: null };
      },
      update: (payload: unknown) => { writing = true; update(table, payload, self.eq); return self; },
      upsert,
      then: (resolve: (value: unknown) => void) => resolve({
        data: writing && state.writeHit ? [{ user_id: "founder" }] : [], error: null
      }),
    };
    return self;
  });
  return { state, from, update, upsert, repoint, recordSwap };
});

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "founder" } } }) }, from: h.from }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ from: h.from }),
}));
vi.mock("@/lib/server/actionPin", () => ({ resolveTodayAction: async () => h.state.activePin ? { actionId: "pin:server" } : null }));
vi.mock("@/lib/learningLoop", () => ({ swapPredictionCandidate: h.repoint }));
vi.mock("@/lib/today/swapStore", () => ({ recordSwap: h.recordSwap }));
vi.mock("@/lib/today/swap", () => ({
  isSwapMode: () => true, isSwapReason: () => true, swapProblems: () => [],
}));

function run() {
  return POST(new Request("http://localhost/api/founder-context/swap-action", { method: "POST", body: JSON.stringify({
    projectId: "p1", dayKey: h.state.day, originalInstance: "old-instance", recommendationId: "old-fI",
    candidate: { id: "contact", action: "Ask three new owners about their signup experience", expected_evidence: "untrusted supplied proof" },
    swap: { rejected: "Fix the broken signup form", reason: "no_motivation", mode: "alternative", minutes: 15 },
  }) }));
}

describe("Today alternative swap identity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(h.state, { ownProject: true, writeHit: true, day: new Date().toISOString().slice(0, 10), cacheProject: "p1", action: "Fix the broken signup form", instance: "old-instance", activePin: false, cacheDay: "", pinId: undefined });
  });
  it("preserves the old decision and uses a new, deliberately unbound action only in a scoped snapshot", async () => {
    const res = await run();
    expect(res.status).toBe(200);
    const receipt = await res.json();
    expect(receipt).toMatchObject({ ok: true, swapped: false, cacheUpdated: true, cache: { projectId: "p1", date: h.state.day } });
    expect(h.repoint).not.toHaveBeenCalled();
    expect(h.from).not.toHaveBeenCalledWith("founder_context");
    const [table, patch, match] = h.update.mock.calls[0];
    expect(table).toBe("user_behavior_state");
    expect(match).toHaveBeenCalledWith("updated_at", "2026-12-18T12:00:00.000Z");
    expect(patch.value).toMatchObject({ projectId: "p1", date: h.state.day, data: { action: "Ask three new owners about their signup experience" }});
    expect(patch.value.instance).not.toBe("old-instance");
    expect(receipt.cache).toEqual(patch.value);
    expect(patch.value.data.log_row_id).toBeUndefined();
    expect(patch.value.data.intelligence?.recommendation_id).toBeFalsy();
    expect(JSON.stringify(patch)).not.toContain("untrusted supplied proof");
    expect(h.recordSwap).toHaveBeenCalledOnce();
  });
  it.each([
    { ownProject: false }, { cacheProject: "p2" }, { action: "Already replaced" }, { instance: "newer-identical-wording" }, { cacheDay: "2000-01-01" },
    { pinId: "committed-experiment" }, { activePin: true },
  ])("refuses a wrong project, old action, or pinned action: %o", async (change) => {
    Object.assign(h.state, change);
    expect((await run()).status).toBeGreaterThanOrEqual(400);
    expect(h.repoint).not.toHaveBeenCalled();
    expect(h.update).not.toHaveBeenCalled();
    expect(h.upsert).not.toHaveBeenCalled();
    expect(h.recordSwap).not.toHaveBeenCalled();
  });
  it("reports a conflict instead of recording an alternative if a newer cache write wins", async () => {
    h.state.writeHit = false;
    expect((await run()).status).toBe(409);
    expect(h.recordSwap).not.toHaveBeenCalled();
  });
});
