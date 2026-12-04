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
  h.db = new FakeDb({ prepared_work: [], break_predictions: [], user_behavior_state: [] });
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
