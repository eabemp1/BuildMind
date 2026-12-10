import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { FakeDb } from "../helpers/fakeAdmin";

const A = "0b328401-d620-482e-87b6-a2ad032cd683";
const B = "22222222-2222-4222-8222-222222222222";
const P1 = "aaaaaaaa-0000-4000-8000-000000000001";
const PB = "bbbbbbbb-0000-4000-8000-000000000002";
const P2 = "aaaaaaaa-0000-4000-8000-000000000002";
const EX = "eeeeeeee-0000-4000-8000-000000000001";
const TODAY = new Date().toISOString().slice(0, 10);
const APPROVAL = "ffffffff-0000-4000-8000-000000000001";

const h = vi.hoisted(() => ({ db: null as unknown, uid: "0b328401-d620-482e-87b6-a2ad032cd683" as string | null, gather: (async () => []) as (q: string[]) => Promise<unknown[]>, extract: (async () => ({ claims: [] })) as (p: string) => Promise<unknown> }));
vi.mock("@/app/api/ai/_planCheck", () => ({ getRouteUser: async () => (h.uid ? { ok: true, userId: h.uid, plan: "free" } : null) }));
vi.mock("@/app/api/ai/_utils", () => ({ hasAdminEnv: () => true }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.db }));
vi.mock("@/app/api/ai/_usageGate", () => ({ gateAIUsage: async () => null, peekAIUsage: async () => null, chargeAIUsageGate: async () => ({ receipt: { charged: false, month: "2026-12", today: "2026-12-08" } }) }));
vi.mock("@/lib/discovery/deps", () => ({ createRealDeps: () => ({ deps: { gather: (q: string[]) => h.gather(q), extract: (p: string) => h.extract(p) }, receipt: () => null, extraction: "model" }) }));

import { POST as explore } from "@/app/api/discovery/explore/route";
import { POST as signal } from "@/app/api/discovery/signal/route";
import { POST as decide } from "@/app/api/discovery/decide/route";
import { POST as research } from "@/app/api/discovery/research/route";
import type { FakeDb as Db } from "../helpers/fakeAdmin";
import { buildCard } from "@/lib/discovery/card";
import { recommend } from "@/lib/discovery/recommend";
import type { Claim, MarketRoute } from "@/lib/discovery/types";

const db = () => h.db as Db;
const call = async (fn: (r: Request) => Promise<Response>, body: unknown) => {
  const r = await fn(new Request("http://x/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
  return { status: r.status, body: await r.json() };
};

beforeEach(() => {
  process.env.NEXT_PUBLIC_DISCOVERY_ENABLED = "1";
  delete process.env.DISCOVERY_LIVE_RESEARCH;
  process.env.TAVILY_API_KEY = "tvly-fixture"; // the provider itself is mocked below; the route only checks that a key exists
  h.uid = A;
  h.gather = async () => []; h.extract = async () => ({ claims: [] });
  h.db = new FakeDb({
    projects: [{ id: P1, user_id: A, title: "Project One", startup_stage: "Idea" }, { id: P2, user_id: A, title: "Project Two", startup_stage: "Idea" }, { id: PB, user_id: B, startup_stage: "Idea" }],
    discovery_explorations: [{ id: EX, user_id: A, input: {}, routes: [] }],
  });
});
afterEach(() => { delete process.env.NEXT_PUBLIC_DISCOVERY_ENABLED; delete process.env.DISCOVERY_LIVE_RESEARCH; delete process.env.TAVILY_API_KEY; });

describe("flag off", () => {
  it("every route answers 404 and writes nothing", async () => {
    delete process.env.NEXT_PUBLIC_DISCOVERY_ENABLED;
    expect((await call(explore, { idea: "x laundry in Accra" })).status).toBe(404);
    expect((await call(signal, { questionKey: "geography:x" })).status).toBe(404);
    expect((await call(decide, { explorationId: EX, decision: "hold" })).status).toBe(404);
    expect((await call(research, { explorationId: EX, routeId: "r" })).status).toBe(404);
    expect(db().rows("discovery_signals")).toHaveLength(0);
    expect(db().rows("discovery_explorations")).toHaveLength(1);
  });
  it.each([undefined, "", "0", "true", "yes", "on", " 1", "1 ", "01", "2"])("a flag value of %j is off: every route 404s, nothing is written, no provider is called", async (v) => {
    if (v === undefined) delete process.env.NEXT_PUBLIC_DISCOVERY_ENABLED; else process.env.NEXT_PUBLIC_DISCOVERY_ENABLED = v;
    process.env.DISCOVERY_LIVE_RESEARCH = "1";
    const gather = vi.fn(async () => []); h.gather = gather;
    const before = JSON.stringify(h.db);
    expect((await call(explore, { idea: "x laundry in Accra" })).status).toBe(404);
    expect((await call(signal, { questionKey: "geography:x" })).status).toBe(404);
    expect((await call(decide, { explorationId: EX, decision: "explore", approvedCheck: "Ask five hawkers how they get paid.", projectId: P1 })).status).toBe(404);
    expect((await call(research, { explorationId: EX, routeId: "r" })).status).toBe(404);
    expect(gather).not.toHaveBeenCalled();
    expect(JSON.stringify(h.db)).toBe(before);
  });
  it.each([undefined, "", "0", "true", "yes", " 1", "01"])("live research with DISCOVERY_LIVE_RESEARCH=%j stays off even when Discovery is on, and calls no provider", async (v) => {
    if (v === undefined) delete process.env.DISCOVERY_LIVE_RESEARCH; else process.env.DISCOVERY_LIVE_RESEARCH = v;
    const gather = vi.fn(async () => []); h.gather = gather;
    const r = await call(research, { explorationId: EX, routeId: "r" });
    expect(r.status).toBe(503);
    expect(gather).not.toHaveBeenCalled();
  });
  it("signed out is 401 when on", async () => {
    h.uid = null;
    expect((await call(explore, { idea: "laundry in Accra" })).status).toBe(401);
  });
});

describe("explore", () => {
  it("routes from the typed text, stores it for the caller, and creates no project", async () => {
    const r = await call(explore, { idea: "Laundry pickup for households", geography: "Accra" });
    expect(r.status).toBe(200);
    expect(r.body.routes[0].geography.place).toMatch(/Accra/i);
    const row = db().rows("discovery_explorations").find((x) => x.id === r.body.id)!;
    expect(row.user_id).toBe(A);
    expect(db().rows("projects")).toHaveLength(3);
  });
  it("rejects empty input", async () => {
    expect((await call(explore, {})).status).toBe(400);
  });
  it("a founder edit is kept and answers the open question", async () => {
    const first = await call(explore, { idea: "Shopify merchants shipping overseas with a 3PL" });
    const route = first.body.routes[0];
    const q = route.question?.key as string | undefined;
    const second = await call(explore, { id: first.body.id, idea: "Shopify merchants shipping overseas with a 3PL", edits: [{ routeId: route.id, key: "geography", value: "US to UK lane" }] });
    expect(second.status).toBe(200);
    const edited = second.body.routes.find((x: { id: string }) => x.id === route.id);
    expect(edited.assumptions.some((a: { key: string; source: string }) => a.key === "geography" && a.source === "founder")).toBe(true);
    if (q === "geography") expect(edited.question).toBeNull();
  });
  it("cannot update someone else's exploration", async () => {
    h.uid = B;
    expect((await call(explore, { id: EX, idea: "laundry in Accra" })).status).toBe(404);
  });
});

describe("signal", () => {
  it("counts once per person per question, and separately per person", async () => {
    expect((await call(signal, { questionKey: "geography:shopify" })).body.alreadyCounted).toBe(false);
    expect((await call(signal, { questionKey: "geography:shopify" })).body.alreadyCounted).toBe(true);
    h.uid = B;
    expect((await call(signal, { questionKey: "geography:shopify" })).body.alreadyCounted).toBe(false);
    expect(db().rows("discovery_signals")).toHaveLength(2);
  });
  it("rejects a malformed key", async () => {
    expect((await call(signal, { questionKey: "Has Spaces!" })).status).toBe(400);
  });
});

describe("decide", () => {
  const cacheRow = () => db().rows("user_behavior_state").find((r) => r.key === "today_action_cache");
  const task = () => (cacheRow()?.value as { data?: { action?: string } } | undefined)?.data?.action;
  const seedCache = (action: string, projectId = P1) => db().rows("user_behavior_state").push({ user_id: A, key: "today_action_cache", value: { date: TODAY, projectId, data: { action } }, updated_at: new Date(Date.now() - 1000).toISOString() });
  const approve = (extra: Record<string, unknown> = {}) => ({ explorationId: EX, decision: "explore", approvedCheck: "Ask five hawkers how they get paid today.", projectId: P1, approvalId: APPROVAL, dayKey: TODAY, ...extra });

  it("hold, narrow and dismiss store the decision and touch no Today task", async () => {
    seedCache("Existing task");
    for (const d of ["hold", "narrow", "dismissed"]) expect((await call(decide, { explorationId: EX, decision: d })).status).toBe(200);
    expect(task()).toBe("Existing task");
    expect(db().rows("discovery_explorations")[0].decision).toBe("dismissed");
  });
  it("an approved check becomes the Today task when nothing is there", async () => {
    const r = await call(decide, approve());
    expect(r.status).toBe(200);
    expect(task()).toBe("Ask five hawkers how they get paid today.");
    expect(db().rows("discovery_explorations")[0].project_id).toBe(P1);
    expect(db().rows("discovery_explorations")[0].decision).toBe("explore");
  });
  it("another account's project or exploration is refused", async () => {
    expect((await call(decide, approve({ projectId: PB }))).status).toBe(404);
    h.uid = B;
    expect((await call(decide, { explorationId: EX, decision: "hold" })).status).toBe(404);
  });
  it("explore without an approved check stores the choice but creates no task", async () => {
    await call(decide, { explorationId: EX, decision: "explore" });
    expect(task()).toBeUndefined();
    // Choosing a problem to check is recorded as exactly that. It is not interest, a pilot or payment, and no outcome is created.
    const row = db().rows("discovery_explorations")[0];
    expect(row.chose_problem_at).toBeTruthy();
    expect(Object.keys(row).filter((k) => /interest|pilot|paid|money|outcome|demand/i.test(k))).toEqual([]);
  });
  it("putting a task on Today needs an approval id", async () => {
    expect((await call(decide, approve({ approvalId: undefined }))).status).toBe(400);
    expect(cacheRow()).toBeUndefined();
  });
  it("a day key far from the server's date is not trusted: the server's day is used", async () => {
    await call(decide, approve({ dayKey: "2099-01-01" }));
    expect((cacheRow()!.value as { date: string }).date).toBe(TODAY);
  });
});

describe("decide: replacing a task is bound to the exact task, project, day and replacement", () => {
  const cacheRow = () => db().rows("user_behavior_state").find((r) => r.key === "today_action_cache");
  const task = () => (cacheRow()?.value as { data?: { action?: string } } | undefined)?.data?.action;
  const seed = (action: string, projectId = P1) => db().rows("user_behavior_state").push({ user_id: A, key: "today_action_cache", value: { date: TODAY, projectId, data: { action } }, updated_at: new Date(Date.now() - 1000).toISOString() });
  const approve = (extra: Record<string, unknown> = {}) => ({ explorationId: EX, decision: "explore", approvedCheck: "Ask five hawkers how they get paid today.", projectId: P1, approvalId: APPROVAL, dayKey: TODAY, ...extra });
  /** The prompt: what the founder is shown, and what the confirmation echoes back. */
  const prompt = async (extra: Record<string, unknown> = {}) => { const r = await call(decide, approve(extra)); expect(r.status).toBe(409); return r.body; };

  it("the prompt names the project and the task it would replace, and carries the binding", async () => {
    seed("Existing task", P2);
    const b = await prompt();
    expect(b).toMatchObject({ needsConfirm: true, existingTask: "Existing task", existingProjectName: "Project Two", targetProjectName: "Project One" });
    expect(b.existing).toMatchObject({ existingProjectId: P2, targetProjectId: P1, day: TODAY, replacement: "Ask five hawkers how they get paid today." });
    expect(task()).toBe("Existing task");
  });
  it("replacement succeeds only with the binding from the prompt", async () => {
    seed("Existing task", P2);
    const b = await prompt();
    const ok = await call(decide, approve({ confirmReplace: b.existing }));
    expect(ok.status).toBe(200);
    expect(ok.body.replacedTask).toBe("Existing task");
    expect(task()).toBe("Ask five hawkers how they get paid today.");
    expect((cacheRow()!.value as { projectId: string }).projectId).toBe(P1);
  });
  it.each([
    ["a different task id", { taskId: "a:0000000000000000" }],
    ["a different revision", { revision: "2020-01-01T00:00:00.000Z" }],
    ["a different existing project", { existingProjectId: P1 }],
    ["a different day", { day: "2020-01-01" }],
    ["a different target project", { targetProjectId: P2 }],
    ["a different replacement", { replacement: "Something else entirely here." }],
  ])("a confirmation with %s is refused and nothing changes", async (_n, change) => {
    seed("Existing task", P2);
    const b = await prompt();
    const r = await call(decide, approve({ confirmReplace: { ...b.existing, ...change } }));
    expect(r.status).toBe(409);
    expect(r.body.needsConfirm).toBe(true);
    expect(task()).toBe("Existing task");
    expect(db().rows("discovery_explorations")[0].decision ?? null).toBeNull();
  });
  it("identical wording on two projects is not the same task: P2's confirmation cannot replace P1's task", async () => {
    const SAME = "Message three founders about how they pick what to drop";
    seed(SAME, P2); // P2 holds the wording
    const forP2 = await prompt({ approvedCheck: "Ask five hawkers how they get paid today." });
    // The same wording sits on P1 instead: the old confirmation (for P2's task) must not apply.
    cacheRow()!.value = { date: TODAY, projectId: P1, data: { action: SAME } };
    cacheRow()!.updated_at = forP2.existing.revision;
    const r = await call(decide, approve({ confirmReplace: forP2.existing }));
    expect(r.status).toBe(409);
    expect(task()).toBe(SAME);
    expect((cacheRow()!.value as { projectId: string }).projectId).toBe(P1);
    // And approving for P1 the very wording P1 already holds changes nothing; it is not mistaken for P2's.
    const same = await call(decide, approve({ approvedCheck: SAME, approvalId: "99999999-0000-4000-8000-000000000009" }));
    expect(same.status).toBe(200);
    expect(same.body.replacedTask).toBeNull();
  });
  it("a task that changes between the prompt and the confirmation is not replaced; the founder is asked again about the new one", async () => {
    seed("Task the founder saw");
    const b = await prompt();
    cacheRow()!.value = { date: TODAY, projectId: P1, data: { action: "A newer task saved a moment ago" } };
    cacheRow()!.updated_at = new Date().toISOString();
    const r = await call(decide, approve({ confirmReplace: b.existing }));
    expect(r.status).toBe(409);
    expect(r.body.existingTask).toBe("A newer task saved a moment ago");
    expect(task()).toBe("A newer task saved a moment ago");
    // The same wording re-saved (new revision) is also a change: the founder confirms the revision they actually saw.
    const again = await prompt();
    cacheRow()!.updated_at = new Date(Date.now() + 50).toISOString();
    expect((await call(decide, approve({ confirmReplace: again.existing }))).status).toBe(409);
    expect(task()).toBe("A newer task saved a moment ago");
  });
  it("a task written in the last moment before the write is not lost: the founder is asked again", async () => {
    seed("Task the founder saw");
    const b = await prompt();
    db().beforeUpdate = { table: "user_behavior_state", run: (d) => { const row = d.rows("user_behavior_state").find((r) => r.key === "today_action_cache")!; row.value = { date: TODAY, projectId: P1, data: { action: "Saved in the same instant" } }; row.updated_at = new Date(Date.now() + 5).toISOString(); } };
    const r = await call(decide, approve({ confirmReplace: b.existing }));
    expect(r.status).toBe(409);
    expect(r.body.needsConfirm).toBe(true);
    expect(task()).toBe("Saved in the same instant");
    expect(db().rows("discovery_explorations")[0].decision ?? null).toBeNull();
  });
  it("a Break test the founder chose for the project is never replaced, including one chosen between prompt and confirmation", async () => {
    seed("Existing task");
    const b = await prompt();
    db().rows("break_predictions" as never).push({ id: "dddddddd-0000-4000-8000-000000000001", user_id: A, project_id: P1, created_at: new Date().toISOString(), tests: [{ id: "t1", status: "open", assumption: "Hawkers want it", test: "Pinned Break test", provenWrongIf: "none", chosenAt: new Date().toISOString() }] });
    const r = await call(decide, approve({ confirmReplace: b.existing }));
    expect(r.status).toBe(409);
    expect(r.body.pinned).toBe(true);
    expect(task()).toBe("Existing task");
    expect(db().rows("discovery_explorations")[0].decision ?? null).toBeNull();
  });
  it("a pinned test with nothing else on Today also refuses, and writes nothing", async () => {
    db().rows("break_predictions" as never).push({ id: "dddddddd-0000-4000-8000-000000000001", user_id: A, project_id: P1, created_at: new Date().toISOString(), tests: [{ id: "t1", status: "open", assumption: "x", test: "Pinned Break test", provenWrongIf: "none", chosenAt: new Date().toISOString() }] });
    const r = await call(decide, approve());
    expect(r.body.pinned).toBe(true);
    expect(cacheRow()).toBeUndefined();
  });
  it("approving the task Today already has for that project changes nothing and records no change", async () => {
    seed("Ask five hawkers how they get paid today.");
    const before = JSON.stringify(cacheRow());
    const r = await call(decide, approve());
    expect(r.status).toBe(200);
    expect(r.body.replacedTask).toBeNull();
    expect(JSON.stringify(cacheRow())).toBe(before);
    expect(db().rows("discovery_explorations")[0].changed_next_step).toBe(false);
  });
});

describe("decide: Today, the decision and the receipt are saved together", () => {
  const cacheRow = () => db().rows("user_behavior_state").find((r) => r.key === "today_action_cache");
  const task = () => (cacheRow()?.value as { data?: { action?: string } } | undefined)?.data?.action;
  const exploration = () => db().rows("discovery_explorations")[0];
  const approve = (extra: Record<string, unknown> = {}) => ({ explorationId: EX, decision: "explore", approvedCheck: "Ask five hawkers how they get paid today.", projectId: P1, approvalId: APPROVAL, dayKey: TODAY, ...extra });
  const seed = (action: string) => db().rows("user_behavior_state").push({ user_id: A, key: "today_action_cache", value: { date: TODAY, projectId: P1, data: { action } }, updated_at: new Date(Date.now() - 1000).toISOString() });

  it("a failed save changes nothing and says so; the same approval id then works", async () => {
    seed("Existing task");
    const prev = JSON.stringify(cacheRow());
    const first = await call(decide, approve());
    db().failWrites = { table: "discovery_explorations", times: 1 };
    const r = await call(decide, approve({ confirmReplace: first.body.existing }));
    expect(r.status).toBe(500);
    expect(r.body.error).toBe("We couldn't confirm the save. Try again to check.");
    expect(r.body.error).not.toMatch(/Nothing was changed/);
    expect(JSON.stringify(cacheRow())).toBe(prev);
    expect(exploration().decision ?? null).toBeNull();
    expect(db().rows("discovery_approvals")).toHaveLength(0);
    const ok = await call(decide, approve({ confirmReplace: first.body.existing }));
    expect(ok.status).toBe(200);
    expect(task()).toBe("Ask five hawkers how they get paid today.");
    expect(exploration().decision).toBe("explore");
    expect(db().rows("discovery_approvals")).toHaveLength(1);
  });
  it("the first request commits but its response is lost: the retry confirms the original approval, adds no receipt and leaves newer work alone", async () => {
    db().loseNextRpcResponse = true;
    const first = await call(decide, approve());
    expect(first.status).toBe(500);
    expect(first.body.error).toBe("We couldn't confirm the save. Try again to check.");
    expect(db().rows("discovery_approvals")).toHaveLength(1); // it DID commit
    const decidedAt = exploration().decided_at;
    cacheRow()!.value = { date: TODAY, projectId: P1, data: { action: "A newer task" } };
    cacheRow()!.updated_at = new Date(Date.now() + 50).toISOString();
    const newer = JSON.stringify([cacheRow(), exploration()]);
    const retry = await call(decide, approve()); // same id, same payload
    expect(retry.status).toBe(200);
    expect(retry.body.alreadyApplied).toBe(true);
    expect(db().rows("discovery_approvals")).toHaveLength(1);
    expect(JSON.stringify([cacheRow(), exploration()])).toBe(newer);
    expect(exploration().decided_at).toBe(decidedAt);
  });
  it("the first request commits before midnight, its response is lost, and the retry after midnight returns the original receipt", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-12-05T23:59:30Z"));
      const sent = approve({ dayKey: "2026-12-05" });
      db().loseNextRpcResponse = true;
      expect((await call(decide, sent)).status).toBe(500);
      expect(db().rows("discovery_approvals")).toHaveLength(1);
      vi.setSystemTime(new Date("2026-12-06T00:00:30Z"));
      cacheRow()!.value = { date: "2026-12-06", projectId: P1, data: { action: "A newer task" } };
      cacheRow()!.updated_at = new Date(Date.now() + 50).toISOString();
      exploration().decision = "hold"; exploration().decided_at = new Date(Date.now() + 50).toISOString(); // a newer decision
      const newer = JSON.stringify([cacheRow(), exploration()]);
      const retry = await call(decide, sent); // the same request, byte for byte
      expect(retry.status).toBe(200);
      expect(retry.body.alreadyApplied).toBe(true);
      expect(db().rows("discovery_approvals")).toHaveLength(1);
      expect(JSON.stringify([cacheRow(), exploration()])).toBe(newer);
      // Why the page must keep the day: the same id with the new day is a different request and is refused.
      const other = await call(decide, approve({ dayKey: "2026-12-06" }));
      expect(other.status).toBe(409);
      expect(other.body.approvalMismatch).toBe(true);
      expect(JSON.stringify([cacheRow(), exploration()])).toBe(newer);
    } finally { vi.useRealTimers(); }
  });
  it("a retry after the reply was lost returns the receipt and never overwrites a newer task", async () => {
    expect((await call(decide, approve())).status).toBe(200);
    cacheRow()!.value = { date: TODAY, projectId: P1, data: { action: "A newer task" } };
    cacheRow()!.updated_at = new Date(Date.now() + 50).toISOString();
    const lost = await call(decide, approve());
    expect(lost.status).toBe(200);
    expect(lost.body.alreadyApplied).toBe(true);
    expect(task()).toBe("A newer task");
  });
  it("an approval id cannot be reused for a different check", async () => {
    expect((await call(decide, approve())).status).toBe(200);
    const r = await call(decide, approve({ approvedCheck: "A completely different check text." }));
    expect(r.status).toBe(409);
    expect(r.body.approvalMismatch).toBe(true);
  });
  it("two simultaneous approvals with the same id write Today once", async () => {
    const [a, b] = await Promise.all([call(decide, approve()), call(decide, approve())]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(db().rows("user_behavior_state").filter((r) => r.key === "today_action_cache")).toHaveLength(1);
    expect(db().rows("discovery_approvals")).toHaveLength(1);
    expect(task()).toBe("Ask five hawkers how they get paid today.");
  });
});

describe("research", () => {
  it("is off unless the separate live-research switch is on", async () => {
    expect((await call(research, { explorationId: EX, routeId: "r" })).status).toBe(503);
  });
  it("refuses a route that still has an open question", async () => {
    process.env.DISCOVERY_LIVE_RESEARCH = "1";
    db().rows("discovery_explorations")[0].routes = [{ id: "r1", label: "x", segment: "", user: "", payer: "", geography: { place: null }, assumptions: [], question: { key: "geography", text: "Which market?" } }];
    const r = await call(research, { explorationId: EX, routeId: "r1" });
    expect(r.status).toBe(422);
  });
  it("no sources found is an honest empty result, not cached as evidence", async () => {
    process.env.DISCOVERY_LIVE_RESEARCH = "1";
    db().rows("discovery_explorations")[0].routes = [{ id: "r1", label: "x", segment: "tutors", user: "tutors", payer: "tutors", geography: { place: "Accra" }, assumptions: [], question: null }];
    const r = await call(research, { explorationId: EX, routeId: "r1" });
    expect(r.status).toBe(200);
    expect(r.body.result.claims).toEqual([]);
    expect(r.body.result.note).toMatch(/No readable sources/);
  });
  it("another account cannot research my exploration", async () => {
    process.env.DISCOVERY_LIVE_RESEARCH = "1";
    h.uid = B;
    expect((await call(research, { explorationId: EX, routeId: "r1" })).status).toBe(404);
  });
});

describe("research: saves are per route and never overwrite each other (D01)", () => {
  const CACHE = (process.env.DISCOVERY_LIVE_RESEARCH = "1");
  void CACHE;
  const seedRoutes = () => {
    const routes = [
      { id: "local:accra", label: "Local", geography: { kind: "local", place: "Accra" }, segment: "hawkers", user: "hawkers", payer: "hawkers", businessType: "service", workflow: "payments", assumptions: [], question: null },
      { id: "international:germany", label: "Intl", geography: { kind: "international", place: "Germany" }, segment: "merchants", user: "merchants", payer: "merchants", businessType: "software", workflow: "duties", assumptions: [], question: null },
    ];
    const ex = db().rows("discovery_explorations")[0];
    ex.routes = routes; ex.updated_at = new Date(Date.now() - 1000).toISOString();
    return routes;
  };
  beforeEach(() => { process.env.DISCOVERY_LIVE_RESEARCH = "1"; });
  const stored = () => (db().rows("discovery_explorations")[0].research ?? {}) as Record<string, unknown>;
  const src = (n: number) => ({ n, opened: true, title: "t", url: `https://s${n}.example.org/`, text: "Hawkers in Accra lose sales." });

  it("two routes researched at the same time both end up saved", async () => {
    seedRoutes();
    h.gather = async () => [src(1)];
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => { release = r; });
    h.extract = async () => { await gate; return { claims: [] }; };
    const a = call(research, { explorationId: EX, routeId: "local:accra" });
    const b = call(research, { explorationId: EX, routeId: "international:germany" });
    await new Promise((r) => setTimeout(r, 20));
    release();
    const [ra, rb] = await Promise.all([a, b]);
    expect(ra.body.saved && rb.body.saved).toBe(true);
    expect(Object.keys(stored()).sort()).toEqual(["international:germany", "local:accra"]);
  });
  it("a route edited while its search ran is not saved with the old result, and the edit stays", async () => {
    seedRoutes();
    h.gather = async () => [src(1)];
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => { release = r; });
    h.extract = async () => { await gate; return { claims: [] }; };
    const pending = call(research, { explorationId: EX, routeId: "local:accra" });
    await new Promise((r) => setTimeout(r, 20));
    const ex = db().rows("discovery_explorations")[0]; // the founder edits the assumptions meanwhile
    ex.routes = (ex.routes as Array<Record<string, unknown>>).map((r) => (r.id === "local:accra" ? { ...r, segment: "market traders" } : r));
    ex.updated_at = new Date(Date.now() + 5).toISOString();
    release();
    const r = await pending;
    expect(r.body.stale).toBe(true);
    expect(r.body.saved).toBe(false);
    expect(stored()["local:accra"]).toBeUndefined();
    expect((ex.routes as Array<{ segment: string }>)[0].segment).toBe("market traders");
  });
  it("a save that loses a race re-reads and still keeps the other route's result", async () => {
    seedRoutes();
    db().rows("discovery_explorations")[0].research = { "international:germany": { key: "k", at: new Date().toISOString(), result: { claims: [] } } };
    h.gather = async () => [src(1)];
    db().beforeUpdate = { table: "discovery_explorations", run: (d) => { const row = d.rows("discovery_explorations")[0]; row.research = { ...(row.research as object), "international:other": { key: "z", at: "", result: {} } }; row.updated_at = new Date(Date.now() + 5).toISOString(); } };
    const r = await call(research, { explorationId: EX, routeId: "local:accra" });
    expect(r.body.saved).toBe(true);
    expect(Object.keys(stored()).sort()).toEqual(["international:germany", "international:other", "local:accra"]);
  });
});

describe("research: a result cached under the old evidence rules cannot restore an invalid Explore", () => {
  const NOW = new Date("2026-12-04T12:00:00Z");
  const OPENED = { n: 1, opened: true, title: "Laundry habits report", url: "https://alpha.example.org/laundry", age: "2026-10-01", text: "In Accra, office workers lose hours each week on laundry. In Accra, they drop clothes at a dry cleaner on Saturdays instead. Interviews were held on 12 September 2026." };
  const FAILED = { n: 2, opened: false, title: "Dry cleaner hours survey", url: "https://beta.example.net/hours", age: "2026-10-05", text: "In Accra, dry cleaners close before six in the evening on weekdays, say customers surveyed on 20 September 2026." };
  const cl = (o: Record<string, unknown>) => ({ type: "current_demand", kind: "self_report", geography: "Accra", segment: "office workers", ...o });
  const EXTRACT = { claims: [
    cl({ source: 1, section: "who", text: "Office workers lose hours to laundry.", quote: "office workers lose hours each week on laundry", observedAt: "2026-09-12" }),
    cl({ source: 1, section: "do_now", text: "They use a dry cleaner on Saturdays.", quote: "they drop clothes at a dry cleaner on Saturdays", observedAt: "2026-09-12" }),
    cl({ source: 2, section: "who", text: "Dry cleaners close early on weekdays.", quote: "dry cleaners close before six in the evening on weekdays", observedAt: "2026-09-20" }),
  ] };
  // What the old code saved for this same search: the snippet counted as a second read source, so the claims stood.
  const oldClaims = [
    { id: "r1-0", section: "who", text: "Office workers lose hours to laundry.", type: "current_demand", kind: "self_report", sourceUrl: OPENED.url, publishedAt: "2026-10-01", observedAt: "2026-09-12", geography: "Accra", segment: "office workers", quote: "office workers lose hours each week on laundry" },
    { id: "r1-1", section: "do_now", text: "They use a dry cleaner on Saturdays.", type: "current_demand", kind: "self_report", sourceUrl: OPENED.url, publishedAt: "2026-10-01", observedAt: "2026-09-12", geography: "Accra", segment: "office workers", quote: "they drop clothes at a dry cleaner on Saturdays" },
    { id: "r2-2", section: "who", text: "Dry cleaners close early on weekdays.", type: "current_demand", kind: "self_report", sourceUrl: FAILED.url, publishedAt: "2026-10-05", observedAt: "2026-09-20", geography: "Accra", segment: "office workers", quote: "dry cleaners close before six in the evening on weekdays" },
  ];
  let accra: MarketRoute;
  const stored = () => (db().rows("discovery_explorations")[0].research ?? {}) as Record<string, { key: string; at: string; result: { rules?: number; sourcesRead: number; claims: Claim[] } }>;
  const verdict = (claims: Claim[]) => recommend(buildCard(accra, claims, NOW)).action;
  const seed = async (entry: (key: { old: string; current: string; v2: string; v3: string; v4: string; v5: string; v6: string }) => unknown) => {
    const { createHash } = await import("crypto");
    const { routeFingerprint } = await import("@/lib/discovery/edits");
    const { RESEARCH_RULES } = await import("@/lib/discovery/research");
    const fp = routeFingerprint(accra);
    const sha = (s: string) => createHash("sha1").update(s).digest("hex").slice(0, 12);
    const ex = db().rows("discovery_explorations")[0];
    ex.routes = [accra]; ex.updated_at = new Date(Date.now() - 1000).toISOString();
    ex.research = { [accra.id]: entry({ old: sha(fp), current: sha(`${fp}|rules${RESEARCH_RULES}`), v2: sha(`${fp}|rules2`), v3: sha(`${fp}|rules3`), v4: sha(`${fp}|rules4`), v5: sha(`${fp}|rules5`), v6: sha(`${fp}|rules6`) }) };
  };
  beforeEach(async () => {
    process.env.DISCOVERY_LIVE_RESEARCH = "1";
    accra = (await import("@/lib/discovery/markets")).inferMarkets({ idea: "laundry service in Accra for office workers" })[0] as MarketRoute;
    h.gather = vi.fn(async () => [OPENED, FAILED]); h.extract = async () => EXTRACT;
  });

  it("precondition: the old result really would have shown Explore", () => {
    expect(verdict(oldClaims as unknown as Claim[])).toBe("explore");
  });

  it("a pre-fix cached result (same assumptions, under 24 hours old) is not served; the search is redone and the answer is Hold", async () => {
    await seed(({ old }) => ({ key: old, at: new Date().toISOString(), result: { claims: oldClaims, sourcesRead: 2, partial: false, note: null, queries: [] } }));
    const r = await call(research, { explorationId: EX, routeId: accra.id });
    expect(r.status).toBe(200);
    expect(r.body.cached).toBe(false);
    expect(h.gather).toHaveBeenCalledTimes(1);
    expect(r.body.result.sourcesRead).toBe(1);
    expect(r.body.result.rules).toBe(7);
    expect(r.body.result.claims.some((c: Claim) => c.sourceUrl === FAILED.url)).toBe(false);
    expect(r.body.result.leads).toHaveLength(1);
    expect(verdict(r.body.result.claims)).toBe("hold");
    // The old entry is replaced, so it cannot come back later.
    expect(stored()[accra.id].result.rules).toBe(7);
    expect(stored()[accra.id].result.claims.some((c) => c.sourceUrl === FAILED.url)).toBe(false);
  });

  it("an old result that carries the new key but not the new rules marker is not served either", async () => {
    await seed(({ current }) => ({ key: current, at: new Date().toISOString(), result: { claims: oldClaims, sourcesRead: 2, partial: false, note: null, queries: [] } }));
    const r = await call(research, { explorationId: EX, routeId: accra.id });
    expect(r.body.cached).toBe(false);
    expect(verdict(r.body.result.claims)).toBe("hold");
  });

  it("a result saved under the previous rules (opened pages only, no support check) is not served either", async () => {
    await seed(({ v2 }) => ({ key: v2, at: new Date().toISOString(), result: { claims: oldClaims, sourcesRead: 2, partial: false, note: null, queries: [], leads: [], rules: 2 } }));
    const r = await call(research, { explorationId: EX, routeId: accra.id });
    expect(r.body.cached).toBe(false);
    expect(r.body.result.rules).toBe(7);
    expect(r.body.result.hypotheses).toEqual(expect.any(Array));
  });

  it("a result saved under rules 3 (before the opposite-meaning check) is not served either", async () => {
    await seed(({ v3 }) => ({ key: v3, at: new Date().toISOString(), result: { claims: oldClaims, sourcesRead: 2, partial: false, note: null, queries: [], leads: [], hypotheses: [], rules: 3 } }));
    const r = await call(research, { explorationId: EX, routeId: accra.id });
    expect(r.body.cached).toBe(false);
    expect(r.body.result.rules).toBe(7);
  });

  it("a result saved under rules 4 (before the same-group/product/place/date and same-survey checks) is not served either", async () => {
    await seed(({ v4 }) => ({ key: v4, at: new Date().toISOString(), result: { claims: oldClaims, sourcesRead: 2, partial: false, note: null, queries: [], leads: [], hypotheses: [], rules: 4 } }));
    const r = await call(research, { explorationId: EX, routeId: accra.id });
    expect(r.body.cached).toBe(false);
    expect(r.body.result.rules).toBe(7);
  });

  it("a result saved under rules 5 (before one-statement linking and same-finding support) is not served either", async () => {
    await seed(({ v5 }) => ({ key: v5, at: new Date().toISOString(), result: { claims: oldClaims, sourcesRead: 2, partial: false, note: null, queries: [], leads: [], hypotheses: [], rules: 5 } }));
    const r = await call(research, { explorationId: EX, routeId: accra.id });
    expect(r.body.cached).toBe(false);
    expect(r.body.result.rules).toBe(7);
  });

  it("a rules-6 result that said Explore is not reused under rules 7: the search is redone and the fresh answer is Hold", async () => {
    // Same assumptions, saved minutes ago, carrying the rules-6 key and marker, with claims that really did add up to Explore.
    await seed(({ v6 }) => ({ key: v6, at: new Date().toISOString(), result: { claims: oldClaims, sourcesRead: 2, partial: false, note: null, queries: [], leads: [], hypotheses: [], rules: 6 } }));
    const r = await call(research, { explorationId: EX, routeId: accra.id });
    expect(r.body.cached).toBe(false);
    expect(h.gather).toHaveBeenCalledTimes(1);
    expect(r.body.result.rules).toBe(7);
    expect(verdict(r.body.result.claims)).toBe("hold");
    expect(stored()[accra.id].result.rules).toBe(7); // the rules-6 entry is replaced
  });

  it("a rules-6 marker under today's key is not served either (the marker alone is enough)", async () => {
    await seed(({ current }) => ({ key: current, at: new Date().toISOString(), result: { claims: oldClaims, sourcesRead: 2, partial: false, note: null, queries: [], leads: [], hypotheses: [], rules: 6 } }));
    const r = await call(research, { explorationId: EX, routeId: accra.id });
    expect(r.body.cached).toBe(false);
    expect(r.body.result.rules).toBe(7);
  });

  it("if the redo cannot open any page, the old Explore is still not shown: the founder gets an honest retry state", async () => {
    await seed(({ old }) => ({ key: old, at: new Date().toISOString(), result: { claims: oldClaims, sourcesRead: 2, partial: false, note: null, queries: [] } }));
    h.gather = vi.fn(async () => [FAILED]);
    const r = await call(research, { explorationId: EX, routeId: accra.id });
    expect(r.body.result).toMatchObject({ sourcesRead: 0, claims: [], partial: true, rules: 7 });
    expect(verdict(r.body.result.claims)).toBe("hold");
  });

  it("a result saved under today's rules is still served from the cache, with no new search", async () => {
    // Two opened pages make a complete (non-partial) result, which is the kind that gets saved.
    h.gather = vi.fn(async () => [OPENED, { ...FAILED, opened: true }]);
    await seed(() => undefined); // the exploration holds this route, with nothing cached yet
    const first = await call(research, { explorationId: EX, routeId: accra.id });
    expect(first.body.saved).toBe(true);
    (h.gather as ReturnType<typeof vi.fn>).mockClear();
    const again = await call(research, { explorationId: EX, routeId: accra.id });
    expect(again.body.cached).toBe(true);
    expect(h.gather).not.toHaveBeenCalled();
    expect(again.body.result.sourcesRead).toBe(2);
    expect(again.body.result.rules).toBe(7);
  });
});
