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
vi.mock("@/app/api/ai/_usageGate", () => ({ gateAIUsage: async () => null }));
vi.mock("@/lib/discovery/deps", () => ({ realDeps: { gather: (q: string[]) => h.gather(q), extract: (p: string) => h.extract(p) } }));

import { POST as explore } from "@/app/api/discovery/explore/route";
import { POST as signal } from "@/app/api/discovery/signal/route";
import { POST as decide } from "@/app/api/discovery/decide/route";
import { POST as research } from "@/app/api/discovery/research/route";
import type { FakeDb as Db } from "../helpers/fakeAdmin";

const db = () => h.db as Db;
const call = async (fn: (r: Request) => Promise<Response>, body: unknown) => {
  const r = await fn(new Request("http://x/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
  return { status: r.status, body: await r.json() };
};

beforeEach(() => {
  process.env.NEXT_PUBLIC_DISCOVERY_ENABLED = "1";
  delete process.env.DISCOVERY_LIVE_RESEARCH;
  h.uid = A;
  h.gather = async () => []; h.extract = async () => ({ claims: [] });
  h.db = new FakeDb({
    projects: [{ id: P1, user_id: A, title: "Project One", startup_stage: "Idea" }, { id: P2, user_id: A, title: "Project Two", startup_stage: "Idea" }, { id: PB, user_id: B, startup_stage: "Idea" }],
    discovery_explorations: [{ id: EX, user_id: A, input: {}, routes: [] }],
  });
});
afterEach(() => { delete process.env.NEXT_PUBLIC_DISCOVERY_ENABLED; delete process.env.DISCOVERY_LIVE_RESEARCH; });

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
    expect(r.body.existingTask).toBe("Saved in the same instant");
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

describe("decide: Today and the decision are saved together, or recoverably", () => {
  const cacheRow = () => db().rows("user_behavior_state").find((r) => r.key === "today_action_cache");
  const task = () => (cacheRow()?.value as { data?: { action?: string } } | undefined)?.data?.action;
  const exploration = () => db().rows("discovery_explorations")[0];
  const approve = (extra: Record<string, unknown> = {}) => ({ explorationId: EX, decision: "explore", approvedCheck: "Ask five hawkers how they get paid today.", projectId: P1, approvalId: APPROVAL, dayKey: TODAY, ...extra });
  const seed = (action: string) => db().rows("user_behavior_state").push({ user_id: A, key: "today_action_cache", value: { date: TODAY, projectId: P1, data: { action } }, updated_at: new Date(Date.now() - 1000).toISOString() });

  it("a failed decision save is undone: Today is back as it was and the response says nothing was added", async () => {
    seed("Existing task");
    const prev = JSON.stringify(cacheRow()!.value);
    const first = await call(decide, approve());
    db().failWrites = { table: "discovery_explorations", times: 3 };
    const b = first.body.existing;
    const r = await call(decide, approve({ confirmReplace: b }));
    expect(r.status).toBe(500);
    expect(r.body.error).toMatch(/Nothing was added to Today/);
    expect(r.body.todayChanged).toBe(false);
    expect(JSON.stringify(cacheRow()!.value)).toBe(prev);
    expect(exploration().decision ?? null).toBeNull();
  });
  it("a failed decision save with nothing on Today before leaves no Today task behind", async () => {
    db().failWrites = { table: "discovery_explorations", times: 3 };
    const r = await call(decide, approve());
    expect(r.status).toBe(500);
    expect(cacheRow()).toBeUndefined();
    expect(exploration().decision ?? null).toBeNull();
  });
  it("retry after an undone failure works with the same approval id and applies exactly once", async () => {
    db().failWrites = { table: "discovery_explorations", times: 3 };
    expect((await call(decide, approve())).status).toBe(500);
    const ok = await call(decide, approve());
    expect(ok.status).toBe(200);
    expect(task()).toBe("Ask five hawkers how they get paid today.");
    expect(exploration().decision).toBe("explore");
    expect(db().rows("user_behavior_state").filter((r) => r.key === "today_action_cache")).toHaveLength(1);
    const again = await call(decide, approve());
    expect(again.status).toBe(200);
    expect(again.body.alreadyApplied).toBe(true);
    expect(db().rows("user_behavior_state").filter((r) => r.key === "today_action_cache")).toHaveLength(1);
  });
  it("a failed save whose undo also fails says the task IS on Today and is recoverable; the retry finishes without writing Today again or over a newer task", async () => {
    // Fail the decision save, then fail the undo (Today was empty before, so the undo is a delete of the cache row).
    let failToday = false;
    const d = db() as unknown as { from: (t: string) => Record<string, unknown> };
    const orig = d.from.bind(d);
    d.from = (t: string) => { const q = orig(t); if (t === "user_behavior_state") { const del = q.delete as (...a: unknown[]) => unknown; q.delete = (...a: unknown[]) => (failToday ? ({ eq: () => ({ eq: () => ({ eq: () => ({ select: async () => ({ data: null, error: { message: "connection reset" } }) }) }) }) }) : del.apply(q, a)); } return q; };
    db().failWrites = { table: "discovery_explorations", times: 3 };
    failToday = true;
    const r = await call(decide, approve());
    expect(r.status).toBe(503);
    expect(r.body).toMatchObject({ recoverable: true, todayChanged: true });
    expect(r.body.error).toMatch(/is on Today/);
    expect(task()).toBe("Ask five hawkers how they get paid today."); // reported, not hidden
    expect(exploration().decision ?? null).toBeNull();
    // Meanwhile a newer task is saved, then the founder retries.
    failToday = false;
    cacheRow()!.value = { date: TODAY, projectId: P1, data: { action: "A newer task" } };
    cacheRow()!.updated_at = new Date(Date.now() + 50).toISOString();
    const retry = await call(decide, approve());
    expect(retry.status).toBe(200);
    expect(retry.body.stillOnToday).toBe(false);
    expect(task()).toBe("A newer task"); // the retry never touched Today
    expect(exploration().decision).toBe("explore");
    expect(exploration().project_id).toBe(P1);
  });
  it("a retry after the server finished but the reply was lost does not duplicate or overwrite", async () => {
    expect((await call(decide, approve())).status).toBe(200);
    cacheRow()!.value = { date: TODAY, projectId: P1, data: { action: "A newer task" } };
    cacheRow()!.updated_at = new Date(Date.now() + 50).toISOString();
    const lost = await call(decide, approve());
    expect(lost.body.alreadyApplied).toBe(true);
    expect(lost.body.stillOnToday).toBe(false);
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
    expect([a.status, b.status].every((s) => s === 200 || s === 409 || s === 500)).toBe(true);
    expect(db().rows("user_behavior_state").filter((r) => r.key === "today_action_cache")).toHaveLength(1);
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
  const src = (n: number) => ({ n, title: "t", url: `https://s${n}.example.org/`, text: "Hawkers in Accra lose sales." });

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
