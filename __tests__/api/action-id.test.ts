import { describe, it, expect, vi, beforeEach } from "vitest";
import { FakeDb } from "../helpers/fakeAdmin";
import { actionIdFor, acceptDayKey } from "@/lib/actionId";
import { taskHash } from "@/lib/prep/kinds";
import { briefingActionKey } from "@/lib/briefingScope";

const A = "0b328401-d620-482e-87b6-a2ad032cd683";
const P1 = "aaaaaaaa-0000-4000-8000-000000000001";
const P2 = "bbbbbbbb-0000-4000-8000-000000000002";
const PRED = "dddddddd-0000-4000-8000-000000000001";
const TASK = "Message three founders about how they pick what to drop";
const D = new Date().toISOString().slice(0, 10);
const nextDay = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

const h = vi.hoisted(() => ({ db: null as unknown, gen: vi.fn() }));
vi.mock("@/app/api/ai/_planCheck", () => ({ getRouteUser: async () => ({ ok: true, userId: "0b328401-d620-482e-87b6-a2ad032cd683", plan: "free" }) }));
vi.mock("@/app/api/ai/_usageGate", () => ({ gateAIUsage: async () => null }));
vi.mock("@/app/api/ai/_utils", () => ({ hasAdminEnv: () => true }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.db }));
vi.mock("@/lib/prep/engine", () => ({ generatePrep: (...a: unknown[]) => h.gen(...a), loadLearnRows: async () => [] }));

import { POST as prep } from "@/app/api/ai/prep/route";
import { POST as record } from "@/app/api/ai/prep/record/route";
import { GET as draft } from "@/app/api/today/draft/route";
import type { FakeDb as Db } from "../helpers/fakeAdmin";

const call = (fn: (r: Request) => Promise<Response>, body: unknown) => fn(new Request("http://x/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).then(async (r) => ({ status: r.status, body: await r.json() }));
const db = () => h.db as Db;
const open = (projectId: string, extra: Record<string, unknown> = {}) => call(prep, { task: TASK, projectId, dayKey: D, ...extra });
const rowById = (id: string) => db().rows("prepared_work").find((r) => r.id === id)!;
let n = 0;

beforeEach(() => {
  n = 0;
  h.gen.mockReset();
  h.gen.mockImplementation(async () => ({ kind: "outreach", platform: "whatsapp", prepared: { title: "Outreach", summary: "s", sections: [], variants: [{ id: "v1", label: "Personal", text: `Draft number ${++n}` }] } }));
  h.db = new FakeDb({ prepared_work: [], break_predictions: [], user_behavior_state: [], projects: [{ id: P1, user_id: A }, { id: P2, user_id: A }, { id: "cccccccc-0000-4000-8000-000000000003", user_id: "22222222-2222-4222-8222-222222222222" }] });
});

describe("one saved action ID", () => {
  it("is different per project, per local day and per task, and a chosen Break test keeps its own", () => {
    const base = { projectId: P1, dayKey: D, task: TASK };
    expect(actionIdFor(base)).toBe(actionIdFor({ ...base, task: `  ${TASK.toUpperCase()} ` }));
    expect(actionIdFor(base)).not.toBe(actionIdFor({ ...base, projectId: P2 }));
    expect(actionIdFor(base)).not.toBe(actionIdFor({ ...base, dayKey: nextDay(D, 1) }));
    expect(actionIdFor(base)).not.toBe(actionIdFor({ ...base, task: "Something else" }));
    expect(actionIdFor({ ...base, pinId: `${PRED}:t2` })).toBe(`pin:${PRED}:t2`);
  });
  it("is the key the briefing binds to, so Today, the briefing and Work agree", async () => {
    const prepared = (await open(P1)).body.prep;
    expect(briefingActionKey(P1, D, TASK)).toBe(prepared.actionId);
    expect(briefingActionKey(P1, D, TASK, `${PRED}:t2`)).toBe(`pin:${PRED}:t2`);
  });
  it("accepts a local day within a day of the server's, else falls back to the server's day", () => {
    expect(acceptDayKey(nextDay(D, 1))).toBe(nextDay(D, 1));
    expect(acceptDayKey(nextDay(D, -1))).toBe(nextDay(D, -1));
    expect(acceptDayKey(nextDay(D, 5))).toBe(D);
    expect(acceptDayKey("not a day")).toBe(D);
    expect(acceptDayKey(undefined)).toBe(D);
  });
});

describe("two projects, same task wording and draft type", () => {
  it("get different drafts, and an edit to the first survives opening, redoing and reloading the second", async () => {
    const first = (await open(P1)).body.prep;
    const second = (await open(P2)).body.prep;
    expect(first.id).not.toBe(second.id);
    expect(first.actionId).not.toBe(second.actionId);
    expect(second.cached).toBe(false);
    expect(h.gen).toHaveBeenCalledTimes(2);
    expect(rowById(first.id).task_hash).toContain(first.actionId);

    // Edit the first, "switch projects and refresh".
    const edited = "My own words for project one.";
    expect((await call(record, { id: first.id, seq: 100, event: "edited", variantId: "v1", originalText: "x", finalText: edited })).status).toBe(200);
    const reloaded2 = (await open(P2)).body.prep;
    expect(reloaded2.id).toBe(second.id);
    expect(reloaded2.cached).toBe(true);
    expect(reloaded2.finalText).toBeNull();

    // Redo the second, then confirm the first still has its edit, by task and by saved id.
    await open(P2, { regenerate: true });
    const again1 = (await open(P1)).body.prep;
    expect(again1.id).toBe(first.id);
    expect(again1.finalText).toBe(edited);
    expect((await call(prep, { task: TASK, projectId: P1, prepId: first.id })).body.prep.finalText).toBe(edited);
    expect(rowById(first.id).final_text).toBe(edited);
    expect(db().rows("prepared_work")).toHaveLength(2);
  });

  it("the same project on the same day reuses its draft without calling the model again", async () => {
    const a = (await open(P1)).body.prep;
    const b = (await open(P1)).body.prep;
    expect(b.id).toBe(a.id);
    expect(h.gen).toHaveBeenCalledTimes(1);
  });

  it("a different local day is a different draft (the day boundary)", async () => {
    const today = (await open(P1)).body.prep;
    const tomorrow = (await open(P1, { dayKey: nextDay(D, 1) })).body.prep;
    expect(tomorrow.id).not.toBe(today.id);
    expect(tomorrow.day).toBe(nextDay(D, 1));
    // Today's draft is still there, untouched, and still opens by its id.
    expect((await call(prep, { task: TASK, projectId: P1, prepId: today.id })).body.prep.id).toBe(today.id);
  });

  it("the Today button looks up the same row as Work does, per project", async () => {
    // Today holds a stamped action (it has its own instance); Work and Today then key its draft the same way.
    db().rows("user_behavior_state").push({ user_id: A, key: "today_action_cache", updated_at: "2026-12-07T08:00:00.000Z", value: { date: D, projectId: P1, stage: "Idea", data: { action: TASK }, instance: "inst-1" } });
    await open(P1);
    const get = (project: string) => draft(new Request(`http://x/api/today/draft?task=${encodeURIComponent(TASK)}&project=${project}&day=${D}`)).then((r) => r.json());
    expect((await get(P1)).draft).not.toBeNull();
    expect((await get(P2)).draft).toBeNull();
  });
});

describe("drafts saved before ids were project-scoped", () => {
  const legacy = () => ({ id: "99999999-0000-4000-8000-000000000009", user_id: A, project_id: P1, day: D, task_hash: taskHash(TASK, "outreach"), task_text: TASK, kind: "outreach", platform: "whatsapp", payload: { title: "Old", summary: "s", sections: [], variants: [{ id: "v1", label: "P", text: "Old draft" }] }, chosen_variant: "v1", final_text: "Old edited", status: "edited", outcome: null, corrections: 0 });
  it("still open by their saved id", async () => {
    db().rows("prepared_work").push(legacy());
    const r = await call(prep, { task: TASK, projectId: P2, prepId: legacy().id });
    expect(r.body.prep.finalText).toBe("Old edited");
    expect(h.gen).not.toHaveBeenCalled();
  });
  it("are served for their own project by task, never for another project", async () => {
    db().rows("prepared_work").push(legacy());
    expect((await open(P1)).body.prep.finalText).toBe("Old edited");
    const other = (await open(P2)).body.prep;
    expect(other.finalText).toBeNull();
    expect(other.id).not.toBe(legacy().id);
  });
});

describe("a chosen Break My Startup test", () => {
  const seedPin = (projectId: string) => db().rows("break_predictions").push({ id: PRED, user_id: A, project_id: projectId, created_at: new Date().toISOString(), tests: [{ id: "t2", status: "open", assumption: "Founders reply", test: TASK, provenWrongIf: "none", predictedHold: 0.4, chosenAt: new Date().toISOString() }] });
  it("uses the teardown's own id for its draft in that project, and a derived id elsewhere", async () => {
    seedPin(P1);
    const mine = (await open(P1)).body.prep;
    const other = (await open(P2)).body.prep;
    expect(mine.actionId).toBe(`pin:${PRED}:t2`);
    expect(other.actionId).toMatch(/^a:/);
    expect(rowById(mine.id).task_hash).toBe(`pin:${PRED}:t2|outreach`);
  });
});

describe("an older draft save cannot overwrite a newer one", () => {
  const save = (id: string, seq: number, text: string) => call(record, { id, seq, event: "edited", variantId: "v1", originalText: "x", finalText: text });
  it("a slow earlier save arriving last is refused and the newer text stays", async () => {
    const p = (await open(P1)).body.prep;
    expect((await save(p.id, 200, "newer")).status).toBe(200);
    const late = await save(p.id, 100, "older");
    expect(late.status).toBe(409);
    expect(late.body.superseded).toBe(true);
    expect(rowById(p.id).final_text).toBe("newer");
  });
  it("whichever order two saves arrive in, the later one wins", async () => {
    for (const order of [[1, 2], [2, 1]]) {
      db().rows("prepared_work").length = 0;
      const p = (await open(P1)).body.prep;
      await Promise.all(order.map((k) => save(p.id, k * 100, `text ${k}`)));
      expect(rowById(p.id).final_text).toBe("text 2");
    }
  });
  it("the same save sent twice is applied once and reported as fine", async () => {
    const p = (await open(P1)).body.prep;
    await save(p.id, 300, "once");
    const again = await save(p.id, 300, "once");
    expect(again.status).toBe(200);
    expect(again.body.alreadyApplied).toBe(true);
  });
  it("a save without a sequence (an older browser tab) still works", async () => {
    const p = (await open(P1)).body.prep;
    expect((await call(record, { id: p.id, event: "edited", variantId: "v1", finalText: "no seq" })).status).toBe(200);
  });
  it("when the save_seq column does not exist yet, saves still work unguarded", async () => {
    const p = (await open(P1)).body.prep;
    const real = db().from.bind(db());
    (db() as unknown as { from: (t: string) => unknown }).from = (t: string) => {
      const q = real(t) as { select: (c: string) => unknown };
      return new Proxy(q, { get: (o, k) => (k === "select" ? (c: string) => (/save_seq/.test(c) ? { eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: { message: "column prepared_work.save_seq does not exist" } }) }) }) } : o.select(c)) : (o as never)[k]) });
    };
    const r = await save(p.id, 500, "works");
    expect(r.status).toBe(200);
    expect(rowById(p.id).final_text).toBe("works");
  });
});

describe("Work says \"Today's task\" only when the server-verified action ID matches", () => {
  const cache = (projectId: string, date: string, action = TASK) => db().rows("user_behavior_state").push({ user_id: A, key: "today_action_cache", value: { date, projectId, data: { action } } });
  const pinFor = (project_id: string | null, test = TASK) => db().rows("break_predictions").push({ id: PRED, user_id: A, project_id, created_at: new Date().toISOString(), tests: [{ id: "t2", status: "open", assumption: "Founders reply", test, provenWrongIf: "none", predictedHold: 0.4, chosenAt: new Date().toISOString() }] });

  it("matches for the project and day Today's task belongs to", async () => {
    cache(P1, D);
    expect((await open(P1)).body.prep.matchesToday).toBe(true);
    expect((await open(P1)).body.prep.matchesToday).toBe(true); // reopened from the saved row
  });
  it("the same words in another project do not match", async () => {
    cache(P1, D);
    expect((await open(P2)).body.prep.matchesToday).toBe(false);
  });
  it("the same words with no Today task for the project do not match", async () => {
    expect((await open(P1)).body.prep.matchesToday).toBe(false);
  });
  it("a draft made yesterday is a saved plan even though the words and project match", async () => {
    const yesterday = nextDay(D, -1);
    const old = (await open(P1, { dayKey: yesterday })).body.prep;
    cache(P1, D);
    const reopened = await call(prep, { task: TASK, projectId: P1, prepId: old.id, dayKey: D });
    expect(reopened.body.prep.id).toBe(old.id);
    expect(reopened.body.prep.matchesToday).toBe(false);
    expect(reopened.body.prep.day).toBe(yesterday);
  });
  it("a chosen Break test of this project matches by its own id, and its draft from another day does not", async () => {
    pinFor(P1);
    const mine = (await open(P1)).body.prep;
    expect(mine.actionId).toBe(`pin:${PRED}:t2`);
    expect(mine.matchesToday).toBe(true);
    const yesterdayRow = (await open(P1, { dayKey: nextDay(D, -1) })).body.prep;
    expect(yesterdayRow.id).not.toBe(mine.id);
    expect((await call(prep, { task: TASK, projectId: P1, prepId: yesterdayRow.id, dayKey: D })).body.prep.matchesToday).toBe(false);
  });
  it("an unassigned Break analysis does not steer: no pin id, no match", async () => {
    pinFor(null);
    const r = (await open(P1)).body.prep;
    expect(r.actionId).toMatch(/^a:/);
    expect(r.matchesToday).toBe(false);
  });
  it("a draft saved before ids existed is never labelled Today's task, but still opens", async () => {
    cache(P1, D);
    const id = "99999999-0000-4000-8000-000000000009";
    db().rows("prepared_work").push({ id, user_id: A, project_id: P1, day: D, task_hash: taskHash(TASK, "outreach"), task_text: TASK, kind: "outreach", platform: "whatsapp", payload: { title: "Old", summary: "s", sections: [], variants: [{ id: "v1", label: "P", text: "Old" }] }, chosen_variant: null, final_text: null, status: "prepared", outcome: null, corrections: 0 });
    const r = await call(prep, { task: TASK, projectId: P1, prepId: id, dayKey: D });
    expect(r.body.prep.id).toBe(id);
    expect(r.body.prep.matchesToday).toBe(false);
  });
});

describe("local midnight", () => {
  // The server's day is D (UTC). A founder far ahead of UTC is already on D+1; one far behind is still on D-1.
  it.each([["ahead of UTC (already the next day)", 1], ["behind UTC (still the previous day)", -1]])("a founder %s gets their own day's draft and Today task", async (_n, delta) => {
    const local = nextDay(D, delta);
    db().rows("user_behavior_state").push({ user_id: A, key: "today_action_cache", value: { date: local, projectId: P1, data: { action: TASK } } });
    const r = (await open(P1, { dayKey: local })).body.prep;
    expect(r.day).toBe(local);
    expect(r.matchesToday).toBe(true);
    // The server's own day is a different day for this founder, so it is not their task.
    const other = (await open(P1, { dayKey: D })).body.prep;
    expect(other.id).not.toBe(r.id);
    expect(other.matchesToday).toBe(false);
  });
  it("a day crossing midnight starts a new draft and the old one stays openable by id", async () => {
    db().rows("user_behavior_state").push({ user_id: A, key: "today_action_cache", value: { date: D, projectId: P1, data: { action: TASK } } });
    const before = (await open(P1, { dayKey: D })).body.prep;
    const after = (await open(P1, { dayKey: nextDay(D, 1) })).body.prep;
    expect(after.id).not.toBe(before.id);
    expect(after.matchesToday).toBe(false); // Today's saved task is still yesterday's until Today refreshes it
    const old = await call(prep, { task: TASK, projectId: P1, prepId: before.id, dayKey: nextDay(D, 1) });
    expect(old.body.prep.id).toBe(before.id);
    expect(old.body.prep.matchesToday).toBe(false);
  });
});

describe("Redo of a saved draft stays on that draft's own project, day and key", () => {
  const redo = (prepId: string, active: string, extra: Record<string, unknown> = {}) => call(prep, { task: TASK, projectId: active, prepId, regenerate: true, dayKey: D, ...extra });
  const snapshot = (id: string) => JSON.stringify(rowById(id));
  const setup = async () => {
    const a = (await open(P1)).body.prep;
    const b = (await open(P2)).body.prep;
    await call(record, { id: a.id, seq: 10, event: "edited", variantId: "v1", originalText: "x", finalText: "A's own words." });
    await call(record, { id: b.id, seq: 10, event: "edited", variantId: "v1", originalText: "x", finalText: "B's own words." });
    return { a, b };
  };

  it("opening A's saved draft while B is active and tapping Redo regenerates A and leaves B untouched", async () => {
    const { a, b } = await setup();
    const bBefore = snapshot(b.id);
    const aBefore = { ...rowById(a.id), payload: JSON.stringify(rowById(a.id).payload) }; // a copy: rows are mutated in place
    const r = await redo(a.id, P2); // B is the active project, same wording
    expect(r.status).toBe(200);
    expect(r.body.prep.id).toBe(a.id);
    expect(r.body.prep.finalText).toBeNull();
    // A was regenerated in place: same row, same key, same project, same day, new content.
    const aAfter = rowById(a.id);
    expect(aAfter.project_id).toBe(P1);
    expect(aAfter.task_hash).toBe(aBefore.task_hash);
    expect(aAfter.day).toBe(aBefore.day);
    expect(aAfter.final_text).toBeNull();
    expect(JSON.stringify(aAfter.payload)).not.toBe(aBefore.payload);
    // B is byte-for-byte what it was, still with its edit, and no extra rows appeared.
    expect(snapshot(b.id)).toBe(bBefore);
    expect(rowById(b.id).final_text).toBe("B's own words.");
    expect(db().rows("prepared_work")).toHaveLength(2);
    // The model was asked about A's project, not B's.
    expect(h.gen.mock.calls.at(-1)![2]).toMatchObject({ projectId: P1, task: TASK });
  });

  it("the other direction too: Redo B's draft while A is active leaves A's edit alone", async () => {
    const { a, b } = await setup();
    const aBefore = snapshot(a.id);
    expect((await redo(b.id, P1)).body.prep.id).toBe(b.id);
    expect(snapshot(a.id)).toBe(aBefore);
    expect(rowById(a.id).final_text).toBe("A's own words.");
  });

  it("uses the saved row's day and task words, not the request's, even on another local day or with different words", async () => {
    const { a, b } = await setup();
    const bBefore = snapshot(b.id);
    const r = await redo(a.id, P2, { dayKey: nextDay(D, 1), task: "A completely different task from the URL" });
    expect(r.body.prep.id).toBe(a.id);
    expect(r.body.prep.day).toBe(D);
    expect(rowById(a.id).day).toBe(D);
    expect(rowById(a.id).task_text).toBe(TASK);
    expect(h.gen.mock.calls.at(-1)![2]).toMatchObject({ task: TASK, projectId: P1 });
    expect(snapshot(b.id)).toBe(bBefore);
    expect(db().rows("prepared_work")).toHaveLength(2);
  });

  it("a Redo that fails keeps the good draft and writes nothing", async () => {
    const { a, b } = await setup();
    h.gen.mockImplementation(async () => ({ kind: "outreach", platform: "other", prepared: { kind: "outreach", title: "x", summary: "s", sections: [], variants: [], facts: [], needs: [], learned: [], degraded: true } }));
    const before = [snapshot(a.id), snapshot(b.id)];
    const r = await redo(a.id, P2);
    expect(r.body.reason).toBe("redo_failed");
    expect(r.body.prep.id).toBe(a.id);
    expect([snapshot(a.id), snapshot(b.id)]).toEqual(before);
  });

  it("a saved draft that was only a starting structure is finished in place, on its own project, even when opened from another", async () => {
    const { a, b } = await setup();
    rowById(a.id).payload = { ...(rowById(a.id).payload as object), degraded: true };
    const bBefore = snapshot(b.id);
    const r = await call(prep, { task: TASK, projectId: P2, prepId: a.id, dayKey: D }); // no regenerate flag
    expect(r.body.prep.id).toBe(a.id);
    expect(rowById(a.id).project_id).toBe(P1);
    expect(snapshot(b.id)).toBe(bBefore);
    expect(db().rows("prepared_work")).toHaveLength(2);
  });

  it("a draft that is not found, or is another account's, is a clear error and nothing is written", async () => {
    const { b } = await setup();
    const other = { id: "77777777-0000-4000-8000-000000000007", user_id: "22222222-2222-4222-8222-222222222222", project_id: null, day: D, task_hash: "x|outreach", task_text: TASK, kind: "outreach", platform: "other", payload: { title: "theirs", variants: [] }, final_text: "theirs", status: "edited" };
    db().rows("prepared_work").push(other);
    const before = JSON.stringify(db().rows("prepared_work"));
    const calls0 = h.gen.mock.calls.length;
    for (const id of ["88888888-0000-4000-8000-000000000008", other.id]) {
      const r = await redo(id, P2);
      expect(r.status).toBe(404);
      expect(r.body.ok).toBe(false);
    }
    expect(JSON.stringify(db().rows("prepared_work"))).toBe(before);
    expect(h.gen.mock.calls.length).toBe(calls0); // no model call, no cost
    expect(rowById(b.id).final_text).toBe("B's own words.");
  });

  it("a draft whose project is not the founder's cannot be redone in place, and nothing is written", async () => {
    const { a } = await setup();
    rowById(a.id).project_id = "cccccccc-0000-4000-8000-000000000003"; // someone else's project
    const before = snapshot(a.id);
    const calls0 = h.gen.mock.calls.length;
    const r = await redo(a.id, P2);
    expect(r.status).toBe(409);
    expect(r.body.reason).toBe("redo_unsafe");
    expect(snapshot(a.id)).toBe(before);
    expect(h.gen.mock.calls.length).toBe(calls0);
  });

  it("a draft with no saved task words cannot be redone in place, and nothing is written", async () => {
    const { a } = await setup();
    rowById(a.id).task_text = null;
    const before = snapshot(a.id);
    const r = await redo(a.id, P2);
    expect(r.status).toBe(409);
    expect(snapshot(a.id)).toBe(before);
  });
});

describe("Redo takes part in the save-ordering guard (a Redo that started before a newer edit cannot clear it)", () => {
  const save = (id: string, seq: number, text: string) => call(record, { id, seq, event: "edited", variantId: "v1", originalText: "x", finalText: text });
  /** Pauses the model: returns a function that lets the pending generation finish. */
  const pauseNextGeneration = () => {
    let release: () => void = () => undefined;
    h.gen.mockImplementationOnce(() => new Promise((res) => { release = () => res({ kind: "outreach", platform: "whatsapp", prepared: { kind: "outreach", title: "Outreach", summary: "s", sections: [], facts: [], needs: [], learned: [], variants: [{ id: "v1", label: "Personal", text: "A brand new draft from Redo" }] } }); }));
    return () => release();
  };
  const waitForModel = (calls0: number) => vi.waitFor(() => expect(h.gen.mock.calls.length).toBeGreaterThan(calls0));
  const reloadById = (id: string) => call(prep, { task: TASK, projectId: P1, prepId: id, dayKey: D }).then((r) => r.body.prep);

  it.each([
    ["the saved-draft-ID path", (id: string, seq?: number) => call(prep, { task: TASK, projectId: P1, prepId: id, regenerate: true, dayKey: D, ...(seq ? { seq } : {}) })],
    ["Redo from Today (no draft id)", (_id: string, seq?: number) => call(prep, { task: TASK, projectId: P1, regenerate: true, dayKey: D, ...(seq ? { seq } : {}) })],
  ])("%s: pause generation, save a newer edit, let Redo finish: the edit survives and survives reload", async (_name, redo) => {
    const a = (await open(P1)).body.prep;
    const calls0 = h.gen.mock.calls.length;
    const release = pauseNextGeneration();
    const redoRequest = redo(a.id, 1000); // clicked at order 1000
    await waitForModel(calls0);
    expect((await save(a.id, 2000, "My newer edit, typed after clicking Redo.")).status).toBe(200);
    release();
    const r = await redoRequest;
    expect(r.status).toBe(200);
    expect(r.body.reason).toBe("redo_superseded");
    expect(r.body.prep.id).toBe(a.id);
    expect(r.body.prep.finalText).toBe("My newer edit, typed after clicking Redo.");
    // In the database: the edit and the OLD draft stand, nothing from the Redo, and the order did not go backwards.
    expect(rowById(a.id).final_text).toBe("My newer edit, typed after clicking Redo.");
    expect(JSON.stringify(rowById(a.id).payload)).not.toContain("brand new draft");
    expect(rowById(a.id).save_seq).toBe(2000);
    expect(db().rows("prepared_work")).toHaveLength(1);
    // Reload.
    expect((await reloadById(a.id)).finalText).toBe("My newer edit, typed after clicking Redo.");
    expect((await open(P1)).body.prep.finalText).toBe("My newer edit, typed after clicking Redo.");
  });

  it.each([
    ["the saved-draft-ID path", (id: string) => call(prep, { task: TASK, projectId: P1, prepId: id, regenerate: true, dayKey: D })],
    ["Redo from Today (no draft id)", () => call(prep, { task: TASK, projectId: P1, regenerate: true, dayKey: D })],
  ])("%s: an older tab that sends no sequence is still refused if an edit was saved while the model wrote", async (_name, redo) => {
    const a = (await open(P1)).body.prep;
    const calls0 = h.gen.mock.calls.length;
    const release = pauseNextGeneration();
    const redoRequest = redo(a.id);
    await waitForModel(calls0);
    await save(a.id, 500, "Edit saved during Redo.");
    release();
    expect((await redoRequest).body.reason).toBe("redo_superseded");
    expect(rowById(a.id).final_text).toBe("Edit saved during Redo.");
  });

  it("a Redo with no newer edit applies, and a late save from BEFORE the Redo cannot undo it", async () => {
    const a = (await open(P1)).body.prep;
    await save(a.id, 500, "Edit before clicking Redo.");
    const r = await call(prep, { task: TASK, projectId: P1, prepId: a.id, regenerate: true, dayKey: D, seq: 1000 });
    expect(r.body.reason).toBeUndefined();
    expect(r.body.prep.guarded).toBe(true);
    expect(r.body.prep.finalText).toBeNull();
    expect(rowById(a.id).save_seq).toBe(1000);
    const late = await save(a.id, 600, "A slow save made before the Redo.");
    expect(late.status).toBe(409);
    expect(rowById(a.id).final_text).toBeNull();
    expect(JSON.stringify(rowById(a.id).payload)).toContain("Draft number");
  });

  it("edits saved after a completed Redo apply normally", async () => {
    const a = (await open(P1)).body.prep;
    await call(prep, { task: TASK, projectId: P1, prepId: a.id, regenerate: true, dayKey: D, seq: 1000 });
    expect((await save(a.id, 1500, "After the Redo.")).status).toBe(200);
    expect(rowById(a.id).final_text).toBe("After the Redo.");
  });

  it("a refused Redo does not touch another project's draft either", async () => {
    const a = (await open(P1)).body.prep;
    const b = (await open(P2)).body.prep;
    await save(b.id, 50, "B's edit.");
    const bBefore = JSON.stringify(rowById(b.id));
    const calls0 = h.gen.mock.calls.length;
    const release = pauseNextGeneration();
    const redoRequest = call(prep, { task: TASK, projectId: P2, prepId: a.id, regenerate: true, dayKey: D, seq: 1000 });
    await waitForModel(calls0);
    await save(a.id, 2000, "A's newer edit.");
    release();
    expect((await redoRequest).body.reason).toBe("redo_superseded");
    expect(rowById(a.id).final_text).toBe("A's newer edit.");
    expect(JSON.stringify(rowById(b.id))).toBe(bBefore);
  });
});

describe("First-time creation is insert-only: a draft created and edited by another request is never overwritten", () => {
  const save = (id: string, seq: number, text: string) => call(record, { id, seq, event: "edited", variantId: "v1", originalText: "x", finalText: text });
  const pause = () => {
    let release: () => void = () => undefined;
    h.gen.mockImplementationOnce(() => new Promise((res) => { release = () => res({ kind: "outreach", platform: "whatsapp", prepared: { kind: "outreach", title: "Outreach", summary: "s", sections: [], facts: [], needs: [], learned: [], variants: [{ id: "v1", label: "Personal", text: "FIRST REQUEST DRAFT" }] } }); }));
    return () => release();
  };
  const waitForModel = (calls0: number) => vi.waitFor(() => expect(h.gen.mock.calls.length).toBeGreaterThan(calls0));

  it("ordinary open: request 1 pauses, request 2 creates and edits the same draft, request 1 resumes: the edit survives and request 1 is served it", async () => {
    const calls0 = h.gen.mock.calls.length;
    const release = pause();
    const first = call(prep, { task: TASK, projectId: P1, dayKey: D });
    await waitForModel(calls0);
    const b = (await call(prep, { task: TASK, projectId: P1, dayKey: D })).body.prep; // second request creates it
    expect((await save(b.id, 2000, "Edit made in the second request.")).status).toBe(200);
    release();
    const r = await first;
    expect(r.status).toBe(200);
    expect(r.body.prep.id).toBe(b.id);
    expect(r.body.prep.finalText).toBe("Edit made in the second request.");
    expect(db().rows("prepared_work")).toHaveLength(1);
    expect(rowById(b.id).final_text).toBe("Edit made in the second request.");
    expect(JSON.stringify(rowById(b.id).payload)).not.toContain("FIRST REQUEST DRAFT");
    expect(rowById(b.id).save_seq).toBe(2000);
    expect((await call(prep, { task: TASK, projectId: P1, prepId: b.id, dayKey: D })).body.prep.finalText).toBe("Edit made in the second request.");
  });

  it.each([["with a click-order seq", 1000], ["from an older tab with no seq", undefined]])("Redo (%s): request 1 pauses before any draft exists, request 2 creates and edits it, request 1 resumes: the edit survives", async (_n, seq) => {
    const calls0 = h.gen.mock.calls.length;
    const release = pause();
    const first = call(prep, { task: TASK, projectId: P1, regenerate: true, dayKey: D, ...(seq ? { seq } : {}) });
    await waitForModel(calls0);
    const b = (await call(prep, { task: TASK, projectId: P1, dayKey: D })).body.prep;
    await save(b.id, 2000, "Edit made in the second request.");
    release();
    const r = await first;
    expect(r.body.reason).toBe("redo_superseded");
    expect(r.body.prep.finalText).toBe("Edit made in the second request.");
    expect(db().rows("prepared_work")).toHaveLength(1);
    expect(rowById(b.id).final_text).toBe("Edit made in the second request.");
    expect(JSON.stringify(rowById(b.id).payload)).not.toContain("FIRST REQUEST DRAFT");
    expect((await call(prep, { task: TASK, projectId: P1, prepId: b.id, dayKey: D })).body.prep.finalText).toBe("Edit made in the second request.");
  });

  it("Redo when the other request only created the draft (no edit yet): the Redo applies to that row, one row, no duplicate", async () => {
    const calls0 = h.gen.mock.calls.length;
    const release = pause();
    const first = call(prep, { task: TASK, projectId: P1, regenerate: true, dayKey: D, seq: 1000 });
    await waitForModel(calls0);
    const b = (await call(prep, { task: TASK, projectId: P1, dayKey: D })).body.prep;
    release();
    const r = await first;
    expect(r.body.reason).toBeUndefined();
    expect(r.body.prep.id).toBe(b.id);
    expect(db().rows("prepared_work")).toHaveLength(1);
    expect(JSON.stringify(rowById(b.id).payload)).toContain("FIRST REQUEST DRAFT");
  });
});

describe("Ordinary opens return any saved draft as it is; only an explicit Redo replaces it", () => {
  const FALLBACK = { kind: "outreach", platform: "other", prepared: { kind: "outreach", title: "x", summary: "s", sections: [], variants: [], facts: [], needs: [], learned: [], degraded: true } };
  const FULL = (text: string) => ({ kind: "outreach", platform: "whatsapp", prepared: { kind: "outreach", title: "Outreach", summary: "s", sections: [], facts: [], needs: [], learned: [], variants: [{ id: "v1", label: "Personal", text }] } });
  const save = (id: string, seq: number, text: string) => call(record, { id, seq, event: "edited", variantId: "v1", originalText: "x", finalText: text });
  /** Pauses the next generation; it finishes with `result` when released. */
  const pause = (result: unknown) => {
    let release: () => void = () => undefined;
    h.gen.mockImplementationOnce(() => new Promise((res) => { release = () => res(result); }));
    return () => release();
  };
  const waitForModel = (calls0: number) => vi.waitFor(() => expect(h.gen.mock.calls.length).toBeGreaterThan(calls0));

  it("edit an edited fallback, reopen it by Today's task and by id: both return it as saved, with no new generation", async () => {
    h.gen.mockImplementation(async () => FALLBACK);
    const a = (await open(P1)).body.prep;
    expect(a.prepared.degraded).toBe(true);
    expect((await save(a.id, 2000, "My own words over the fallback.")).status).toBe(200);
    const calls0 = h.gen.mock.calls.length;
    h.gen.mockImplementation(async () => FULL("Should never be written by an ordinary open"));
    const byTask = (await open(P1)).body.prep;
    const byId = (await call(prep, { task: TASK, projectId: P1, prepId: a.id, dayKey: D })).body.prep;
    for (const r of [byTask, byId]) {
      expect(r.id).toBe(a.id);
      expect(r.prepared.degraded).toBe(true);
      expect(r.finalText).toBe("My own words over the fallback.");
    }
    expect(h.gen.mock.calls.length).toBe(calls0);
    expect(rowById(a.id).final_text).toBe("My own words over the fallback.");
    expect(rowById(a.id).save_seq).toBe(2000);
    expect(db().rows("prepared_work")).toHaveLength(1);
  });

  it("duplicate-key conflict on an ordinary open: the winner is a fallback the founder already edited, and it is served unchanged", async () => {
    const release = pause(FULL("FIRST REQUEST FULL DRAFT"));
    const calls0 = h.gen.mock.calls.length;
    const first = open(P1);
    await waitForModel(calls0);
    h.gen.mockImplementation(async () => FALLBACK);
    const b = (await open(P1)).body.prep; // second request wins the insert with a fallback
    await save(b.id, 2000, "Edit on the fallback.");
    release();
    const r = await first;
    expect(r.body.prep.id).toBe(b.id);
    expect(r.body.prep.prepared.degraded).toBe(true);
    expect(r.body.prep.finalText).toBe("Edit on the fallback.");
    expect(JSON.stringify(rowById(b.id).payload)).not.toContain("FIRST REQUEST FULL DRAFT");
    expect(rowById(b.id).final_text).toBe("Edit on the fallback.");
    expect(db().rows("prepared_work")).toHaveLength(1);
  });

  it.each([["with a click-order seq", 1000], ["from an older tab with no seq", undefined]])("a Redo that falls back, racing with a successful insert (%s): the full draft that won stays", async (_n, seq) => {
    const release = pause(FALLBACK);
    const calls0 = h.gen.mock.calls.length;
    const redo = call(prep, { task: TASK, projectId: P1, regenerate: true, dayKey: D, ...(seq ? { seq } : {}) });
    await waitForModel(calls0);
    const b = (await open(P1)).body.prep; // a full draft is created while the Redo is still writing
    expect(b.prepared.degraded).toBeFalsy();
    release();
    const r = await redo;
    expect(r.body.reason).toBe("redo_failed");
    expect(r.body.prep.id).toBe(b.id);
    expect(r.body.prep.prepared.degraded).toBeFalsy();
    expect(rowById(b.id).payload.degraded).toBeFalsy();
    expect(db().rows("prepared_work")).toHaveLength(1);
    expect((await open(P1)).body.prep.prepared.degraded).toBeFalsy();
  });

  it.each([["with a click-order seq", 1000], ["from an older tab with no seq", undefined]])("a fallback Redo whose insert loses to a full draft written in the same instant (duplicate-key conflict, %s): the winner stays", async (_n, seq) => {
    h.gen.mockImplementation(async () => FALLBACK);
    // The competing request's row lands after the Redo's lookups and just before its insert.
    db().beforeInsert = { table: "prepared_work", run: (d, row) => {
      d.rows("prepared_work").push({ id: "77777777-0000-4000-8000-000000000007", user_id: row.user_id, project_id: row.project_id, day: row.day, task_hash: row.task_hash, task_text: TASK, kind: "outreach", payload: FULL("WINNER FULL DRAFT").prepared, status: "prepared", save_seq: 0 });
    } };
    const r = await call(prep, { task: TASK, projectId: P1, regenerate: true, dayKey: D, ...(seq ? { seq } : {}) });
    expect(r.body.reason).toBe("redo_failed");
    expect(r.body.prep.prepared.degraded).toBeFalsy();
    expect(db().rows("prepared_work")).toHaveLength(1);
    expect(JSON.stringify(db().rows("prepared_work")[0].payload)).toContain("WINNER FULL DRAFT");
  });

  it("a Redo that falls back never replaces an existing full draft or an edited one, by id or from Today", async () => {
    const a = (await open(P1)).body.prep;
    await save(a.id, 500, "Edit before Redo.");
    h.gen.mockImplementation(async () => FALLBACK);
    for (const body of [{ prepId: a.id }, {}]) {
      const r = await call(prep, { task: TASK, projectId: P1, regenerate: true, dayKey: D, seq: 1000, ...body });
      expect(r.body.reason).toBe("redo_failed");
      expect(r.body.prep.finalText).toBe("Edit before Redo.");
    }
    expect(rowById(a.id).final_text).toBe("Edit before Redo.");
    expect(rowById(a.id).payload.degraded).toBeFalsy();
  });

  it("an explicit Redo with a full result does replace a fallback, under the save-order guard", async () => {
    h.gen.mockImplementation(async () => FALLBACK);
    const a = (await open(P1)).body.prep;
    h.gen.mockImplementation(async () => FULL("Proper draft"));
    const r = await call(prep, { task: TASK, projectId: P1, prepId: a.id, regenerate: true, dayKey: D, seq: 1000 });
    expect(r.body.prep.prepared.degraded).toBeFalsy();
    expect(r.body.prep.guarded).toBe(true);
    expect(rowById(a.id).payload.degraded).toBeFalsy();
  });
});
