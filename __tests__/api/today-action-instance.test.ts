/**
 * Today's action has a persisted INSTANCE, and its saved draft is keyed by it, so wording never decides which draft opens.
 * Drives the real routes (Today's draft lookup, /api/ai/prep reopen and generate, the save route) and the real cache writer
 * against the in-memory FakeDb. The model is mocked; nothing else is.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { FakeDb } from "../helpers/fakeAdmin";

const U = "0b328401-d620-482e-87b6-a2ad032cd683";
const P = "3c952be8-0da3-4683-9ece-ce33257225ac";
const h = vi.hoisted(() => ({ db: null as unknown, model: vi.fn() }));
vi.mock("@/app/api/ai/_planCheck", () => ({ getRouteUser: async () => ({ ok: true, userId: "0b328401-d620-482e-87b6-a2ad032cd683", plan: "free" }) }));
vi.mock("@/app/api/ai/_usageGate", () => ({ gateAIUsage: async () => null }));
vi.mock("@/app/api/ai/_utils", () => ({ hasAdminEnv: () => true }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.db }));
vi.mock("@/lib/ai-providers", () => ({ callModelJSON: (...a: unknown[]) => h.model(...a) }));
vi.mock("@/lib/search", () => ({ webSearch: async () => ({ results: [], scraped: false, provider: "none" }) }));
vi.mock("@/lib/server/founderSnapshot", () => ({ getFounderSnapshot: async () => ({ streak: 0, activeDaysThisWeek: 0 }) }));

import { POST as prep } from "@/app/api/ai/prep/route";
import { POST as record } from "@/app/api/ai/prep/record/route";
import { GET as todayDraft } from "@/app/api/today/draft/route";
import { actionIdFor } from "@/lib/actionId";
import { upsertTodayActionCache, type TodayActionCache } from "@/lib/todayActionCache";
import type { FakeDb as Db } from "../helpers/fakeAdmin";

const TODAY = new Date().toISOString().slice(0, 10);
const TASK = "Message three founders about how they pick what to drop";
const db = () => h.db as Db;
const post = (fn: (r: Request) => Promise<Response>, body: unknown) => fn(new Request("http://x/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).then(async (r) => ({ status: r.status, body: await r.json() }));
const lookup = () => todayDraft(new Request(`http://x/api/today/draft?task=${encodeURIComponent(TASK)}&day=${TODAY}&mk=outreach&project=${P}`)).then((r) => r.json());
const cache = () => db().rows("user_behavior_state").find((r) => r.key === "today_action_cache")!;
const setCache = (instance?: string) => { const c = cache(); c.value = { date: TODAY, projectId: P, stage: "Idea", data: { action: TASK }, ...(instance ? { instance } : {}) }; c.updated_at = new Date().toISOString(); };
/** What Today's button does: opens Work with the link it built (the draft id and instance only if its lookup found one). */
const clickFromToday = (link: { prepId?: string; instance?: string }) => post(prep, { task: TASK, missionKind: "outreach", projectId: P, expectProject: P, fromToday: true, dayKey: TODAY, ...(link.prepId ? { prepId: link.prepId } : {}), ...(link.instance ? { instance: link.instance } : {}) });
const rowById = (id: string) => db().rows("prepared_work").find((r) => r.id === id)!;

beforeEach(() => {
  h.model.mockReset();
  h.model.mockResolvedValue({ kind: "outreach", title: "Outreach", summary: "s", sections: [], variants: [{ id: "v1", label: "Personal", text: "Hi, how do you pick what to drop when a week goes wrong?" }] });
  h.db = new FakeDb({
    projects: [{ id: P, user_id: U, name: "One", description: "d", problem: "p", target_users: "founders", startup_stage: "Growth" }],
    prepared_work: [],
    user_behavior_state: [{ user_id: U, key: "today_action_cache", updated_at: "2026-12-07T08:00:00.000Z", value: { date: TODAY, projectId: P, stage: "Idea", data: { action: TASK }, instance: "inst-A" } }],
  });
});

describe("task A has a saved draft; task B replaces it with identical wording in the same project and day", () => {
  it("B never gets A's draft: not from Today's lookup, not from the stale link, not after B's own lookup finishes", async () => {
    // A: opened from Today, generated, and edited by the founder.
    const a = await clickFromToday({});
    const A = a.body.prep.id as string;
    expect(A).toBeTruthy();
    await post(record, { id: A, event: "edited", variantId: "v1", finalText: "A's own edited words." });
    const seenByToday = await lookup();
    expect([seenByToday.draft.id, seenByToday.draft.instance]).toEqual([A, "inst-A"]);

    // B replaces A: same words, same project, same local day, a new persisted instance.
    setCache("inst-B");
    // B's lookup is still out, or finds nothing: Today offers no draft at all.
    expect((await lookup()).draft).toBeNull();

    // A click from the page that still holds A's link: the id is ignored and B gets its own draft.
    const click = await clickFromToday({ prepId: A, instance: "inst-A" });
    const B = click.body.prep.id as string;
    expect(B).toBeTruthy();
    expect(B).not.toBe(A);
    expect(click.body.prep.finalText).toBeNull();
    expect(JSON.stringify(click.body)).not.toContain("A's own edited words.");
    expect(rowById(A).final_text).toBe("A's own edited words."); // A's draft is untouched, not overwritten

    // After B's lookup finishes it is B's draft, and a stale link to A still gives B.
    const after = await lookup();
    expect([after.draft.id, after.draft.instance]).toEqual([B, "inst-B"]);
    const again = await clickFromToday({ prepId: A, instance: "inst-A" });
    expect(again.body.prep.id).toBe(B);
    expect(again.body.prep.finalText).toBeNull();
    expect(db().rows("prepared_work")).toHaveLength(2);

    // B's own link opens B.
    expect((await clickFromToday({ prepId: B, instance: "inst-B" })).body.prep.id).toBe(B);
  });

  it("a link that names A's draft with B's instance is refused too (the draft key carries A's instance)", async () => {
    const A = (await clickFromToday({})).body.prep.id as string;
    setCache("inst-B");
    const r = await clickFromToday({ prepId: A, instance: "inst-B" });
    expect(r.body.prep.id).not.toBe(A);
  });

  it("Work history still reopens A by its exact id, whatever Today holds now", async () => {
    const A = (await clickFromToday({})).body.prep.id as string;
    await post(record, { id: A, event: "edited", variantId: "v1", finalText: "A's own edited words." });
    setCache("inst-B");
    const hist = await post(prep, { task: TASK, projectId: P, expectProject: P, prepId: A, dayKey: TODAY });
    expect(hist.body.prep.id).toBe(A);
    expect(hist.body.prep.finalText).toBe("A's own edited words.");
    expect(h.model).toHaveBeenCalledTimes(1); // only A's original generation
  });
});

describe("a legacy, wording-only draft is never reopened from Today", () => {
  const legacyKey = () => `${actionIdFor({ projectId: P, dayKey: TODAY, task: TASK })}|outreach`;
  const addLegacy = () => db().rows("prepared_work").push({ id: "5b1f2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d", user_id: U, project_id: P, day: TODAY, task_hash: legacyKey(), task_text: TASK, kind: "outreach", platform: "other", payload: { title: "Old", summary: "", sections: [], facts: [], needs: [], learned: [], variants: [{ id: "v1", label: "Personal", text: "Legacy text." }] }, chosen_variant: null, final_text: "Legacy edit.", status: "edited", outcome: null });

  it("Today's lookup offers nothing for an action saved before instances, even though a wording match exists", async () => {
    addLegacy(); setCache(undefined);
    expect((await lookup()).draft).toBeNull();
  });

  it("the Today click ignores a legacy id and a legacy wording match: the action is stamped and gets its own draft; history still opens the legacy one", async () => {
    addLegacy(); setCache(undefined);
    const LEG = "5b1f2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
    const click = await clickFromToday({ prepId: LEG });
    expect(click.body.prep.id).not.toBe(LEG);
    expect(click.body.prep.finalText).toBeNull();
    expect((cache().value as { instance?: string }).instance).toBeTruthy(); // stamped, once
    expect((await lookup()).draft.id).toBe(click.body.prep.id);
    const hist = await post(prep, { task: TASK, projectId: P, expectProject: P, prepId: LEG, dayKey: TODAY });
    expect([hist.body.prep.id, hist.body.prep.finalText]).toEqual([LEG, "Legacy edit."]);
  });

  it("if the task moved on while the stamp was being written, nothing is opened", async () => {
    setCache(undefined);
    (cache().value as { data: { action: string } }).data.action = "A different task entirely";
    const r = await clickFromToday({});
    expect(r.body.prep).toBeNull();
    expect(r.body.reason).toBe("action_changed");
  });
});

describe("every Today action is stamped with its own instance when it is written", () => {
  const mk = (action: string, instance?: string): TodayActionCache => ({ date: TODAY, projectId: P, stage: "Idea", data: { action, message: "", why: "" } as TodayActionCache["data"], generatedAt: new Date().toISOString(), source: "today-action", ...(instance ? { instance } : {}) });
  it("a new action gets an instance; re-saving the same one keeps it; a replacement with identical wording gets a different one", async () => {
    h.db = new FakeDb({ user_behavior_state: [] });
    await upsertTodayActionCache(db() as never, U, mk(TASK));
    const first = (cache().value as { instance: string }).instance;
    expect(first).toBeTruthy();
    await upsertTodayActionCache(db() as never, U, { ...(cache().value as TodayActionCache) }); // re-save as read: instance kept
    expect((cache().value as { instance: string }).instance).toBe(first);
    await upsertTodayActionCache(db() as never, U, mk(TASK)); // replaced by a new action, identical words
    expect((cache().value as { instance: string }).instance).not.toBe(first);
  });
});
