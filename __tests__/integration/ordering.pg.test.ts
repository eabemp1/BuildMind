/**
 * Opt-in: runs only when PG_URL points at an ISOLATED Postgres with __tests__/integration/schema.base.sql and the two
 * migrations (save_seq, choose_rev) applied. Uses the real route code with genuinely concurrent requests.
 * This is real Postgres, not Supabase and not PostgREST.
 *   PG_URL=postgres://... PG_MODULE_PATH=/path/to/node_modules/../package.json npx vitest run __tests__/integration
 * PG_URL_NOMIG (optional): the same schema WITHOUT the migrations, to prove an unguarded run is detected and reported.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from "vitest";
import { makePgAdmin } from "../helpers/pgAdmin";

const URL_ = process.env.PG_URL;
const NOMIG = process.env.PG_URL_NOMIG;
const A = "0b328401-d620-482e-87b6-a2ad032cd683";
const P1 = "aaaaaaaa-0000-4000-8000-000000000001";
const P2 = "bbbbbbbb-0000-4000-8000-000000000002";
const PRED = "dddddddd-0000-4000-8000-000000000001";
const TASK = "Message three founders about how they pick what to drop";
const D = new Date().toISOString().slice(0, 10);

const h = vi.hoisted(() => ({ db: null as unknown, gen: vi.fn() }));
vi.mock("@/app/api/ai/_planCheck", () => ({ getRouteUser: async () => ({ ok: true, userId: "0b328401-d620-482e-87b6-a2ad032cd683", plan: "free" }) }));
vi.mock("@/app/api/ai/_usageGate", () => ({ gateAIUsage: async () => null, peekAIUsage: async () => null, chargeAIUsageGate: async () => ({ receipt: { charged: false, month: "2026-12", today: "2026-12-08" } }) }));
vi.mock("@/app/api/ai/_utils", () => ({ hasAdminEnv: () => true }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.db }));
vi.mock("@/lib/prep/engine", () => ({ generatePrep: (...a: unknown[]) => h.gen(...a), loadLearnRows: async () => [] }));

import { POST as prep } from "@/app/api/ai/prep/route";
import { POST as record } from "@/app/api/ai/prep/record/route";
import { POST as choose } from "@/app/api/break-predictions/choose/route";
import { POST as link } from "@/app/api/break-predictions/link/route";
import { commitBriefingActionCache, type TodayActionCache } from "@/lib/todayActionCache";
import { POST as resolveRoute } from "@/app/api/break-predictions/route";

const post = (fn: (r: Request) => Promise<Response>, body: unknown) => fn(new Request("http://x/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).then(async (r) => ({ status: r.status, body: await r.json() }));
const resolve = (testId: string, status = "refuted") => post(resolveRoute, { predictionId: PRED, testId, status });
const shuffle = <T,>(a: T[]) => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };
const tests = [
  { id: "t1", status: "open", assumption: "a", test: "Ask five tutors what they pay today.", provenWrongIf: "x", predictedHold: 0.3 },
  { id: "t2", status: "open", assumption: "b", test: "Message ten tutors in one local group.", provenWrongIf: "y", predictedHold: 0.6 },
  { id: "t3", status: "open", assumption: "c", test: "Call two tutors who stopped booking.", provenWrongIf: "z", predictedHold: 0.5 },
];

// These tests TRUNCATE tables. They refuse to run unless the database name says it is a scratch one.
const SAFE = /(verify|scratch|test|tmp)/i;
const guardDb = async () => { const [r] = await q("select current_database() as d"); if (!SAFE.test(String(r.d))) throw new Error(`Refusing to truncate tables in database "${r.d}": its name must contain verify, scratch, test or tmp.`); };
const suite = URL_ ? describe : describe.skip;
let admin: ReturnType<typeof makePgAdmin>;
const q = (sql: string, p: unknown[] = []) => admin.pool.query(sql, p).then((r: { rows: Record<string, unknown>[] }) => r.rows);

suite("ordering guarantees on real Postgres (guarded)", () => {
  beforeAll(async () => { admin = makePgAdmin(URL_!); h.db = admin; await guardDb(); });
  afterAll(async () => { await admin.end(); });
  beforeEach(async () => {
    await q("truncate break_predictions, prepared_work, projects, user_behavior_state");
    await q("insert into projects (id, user_id, startup_stage) values ($1,$3,'Idea'), ($2,$3,'Idea')", [P1, P2, A]);
    await q("insert into break_predictions (id, user_id, project_id, tests) values ($1,$2,$3,$4::jsonb)", [PRED, A, P1, JSON.stringify(tests)]);
    let n = 0; h.gen.mockReset();
    h.gen.mockImplementation(async () => ({ kind: "outreach", platform: "whatsapp", prepared: { title: "Outreach", summary: "s", sections: [], variants: [{ id: "v1", label: "P", text: `Draft ${++n}` }] } }));
  });

  it("the migrations are really applied (not a pass if they are missing)", async () => {
    const cols = await q("select table_name, column_name from information_schema.columns where (table_name='prepared_work' and column_name='save_seq') or (table_name='break_predictions' and column_name='choose_rev')");
    expect(cols.map((c) => c.column_name).sort()).toEqual(["choose_rev", "save_seq"]);
  });

  it("25 concurrent draft saves in random order: the highest sequence wins, every other is refused or superseded, and the guard was active", async () => {
    const d = (await post(prep, { task: TASK, projectId: P1, dayKey: D })).body.prep;
    const seqs = shuffle(Array.from({ length: 25 }, (_, i) => (i + 1) * 100));
    const res = await Promise.all(seqs.map((seq) => post(record, { id: d.id, seq, event: "edited", variantId: "v1", originalText: "x", finalText: `text ${seq}` })));
    for (const r of res) { expect([200, 409]).toContain(r.status); if (r.status === 200) expect(r.body.guarded).toBe(true); }
    const [row] = await q("select final_text, save_seq from prepared_work where id=$1", [d.id]);
    expect(row.final_text).toBe("text 2500");
    expect(row.save_seq).toBe(2500);
    // Sequential stale save afterwards.
    const stale = await post(record, { id: d.id, seq: 1200, event: "edited", variantId: "v1", finalText: "stale" });
    expect(stale.status).toBe(409);
    expect((await q("select final_text from prepared_work where id=$1", [d.id]))[0].final_text).toBe("text 2500");
  });

  it("two projects, identical wording and draft type: separate drafts; the first keeps its edit through switch, refresh and Redo of the second", async () => {
    const a = (await post(prep, { task: TASK, projectId: P1, dayKey: D })).body.prep;
    const b = (await post(prep, { task: TASK, projectId: P2, dayKey: D })).body.prep;
    expect(a.id).not.toBe(b.id);
    await post(record, { id: a.id, seq: 10, event: "edited", variantId: "v1", originalText: "x", finalText: "First project's own words." });
    expect((await post(prep, { task: TASK, projectId: P2, dayKey: D })).body.prep.finalText).toBeNull();
    await post(prep, { task: TASK, projectId: P2, dayKey: D, regenerate: true });
    const again = (await post(prep, { task: TASK, projectId: P1, dayKey: D })).body.prep;
    expect(again.id).toBe(a.id);
    expect(again.finalText).toBe("First project's own words.");
    expect((await q("select count(*)::int c from prepared_work"))[0].c).toBe(2);
  });

  it("Redo of A's saved draft while B is active (same wording) regenerates A in place and leaves B byte-for-byte unchanged", async () => {
    const a = (await post(prep, { task: TASK, projectId: P1, dayKey: D })).body.prep;
    const b = (await post(prep, { task: TASK, projectId: P2, dayKey: D })).body.prep;
    await post(record, { id: a.id, seq: 10, event: "edited", variantId: "v1", originalText: "x", finalText: "A's words." });
    await post(record, { id: b.id, seq: 10, event: "edited", variantId: "v1", originalText: "x", finalText: "B's words." });
    const row = (id: string) => q("select id, project_id, day::text, task_hash, task_text, payload, final_text, status, save_seq, updated_at::text from prepared_work where id=$1", [id]).then((r: Record<string, unknown>[]) => r[0]);
    const bBefore = JSON.stringify(await row(b.id));
    const aBefore = await row(a.id);
    const r = await post(prep, { task: TASK, projectId: P2, prepId: a.id, regenerate: true, dayKey: D });
    expect(r.status).toBe(200);
    expect(r.body.prep.id).toBe(a.id);
    const aAfter = await row(a.id);
    expect([aAfter.project_id, aAfter.task_hash, aAfter.day]).toEqual([aBefore.project_id, aBefore.task_hash, aBefore.day]);
    expect(aAfter.final_text).toBeNull();
    expect(JSON.stringify(aAfter.payload)).not.toBe(JSON.stringify(aBefore.payload));
    expect(JSON.stringify(await row(b.id))).toBe(bBefore);
    expect((await q("select count(*)::int c from prepared_work"))[0].c).toBe(2);
  });

  it.each([["saved-draft-ID path", true], ["Redo from Today", false]])("%s: a Redo paused in generation cannot clear an edit saved meanwhile (real Postgres, 20 rounds)", async (_n, byId) => {
    for (let round = 0; round < 20; round++) {
      await q("truncate prepared_work");
      const d = (await post(prep, { task: TASK, projectId: P1, dayKey: D })).body.prep;
      let release: () => void = () => undefined;
      const calls0 = h.gen.mock.calls.length;
      h.gen.mockImplementationOnce(() => new Promise((res) => { release = () => res({ kind: "outreach", platform: "whatsapp", prepared: { kind: "outreach", title: "O", summary: "s", sections: [], facts: [], needs: [], learned: [], variants: [{ id: "v1", label: "P", text: "REDO DRAFT" }] } }); }));
      const redoReq = post(prep, { task: TASK, projectId: P1, ...(byId ? { prepId: d.id } : {}), regenerate: true, dayKey: D, seq: 1000 });
      await vi.waitFor(() => expect(h.gen.mock.calls.length).toBeGreaterThan(calls0));
      await post(record, { id: d.id, seq: 2000, event: "edited", variantId: "v1", originalText: "x", finalText: `edit ${round}` });
      release();
      const r = await redoReq;
      expect(r.body.reason).toBe("redo_superseded");
      const [row] = await q("select final_text, save_seq, payload::text p from prepared_work where id=$1", [d.id]);
      expect(row.final_text).toBe(`edit ${round}`);
      expect(String(row.p)).not.toContain("REDO DRAFT");
      expect(row.save_seq).toBe(2000);
      expect((await post(prep, { task: TASK, projectId: P1, prepId: d.id, dayKey: D })).body.prep.finalText).toBe(`edit ${round}`);
    }
  });

  it("first-time creation is insert-only (real Postgres, 20 rounds): a draft created and edited by a second request survives the first request resuming", async () => {
    for (let round = 0; round < 20; round++) {
      await q("truncate prepared_work");
      let release: () => void = () => undefined;
      const calls0 = h.gen.mock.calls.length;
      h.gen.mockImplementationOnce(() => new Promise((res) => { release = () => res({ kind: "outreach", platform: "whatsapp", prepared: { kind: "outreach", title: "O", summary: "s", sections: [], facts: [], needs: [], learned: [], variants: [{ id: "v1", label: "P", text: "FIRST REQUEST DRAFT" }] } }); }));
      const first = post(prep, { task: TASK, projectId: P1, dayKey: D });
      await vi.waitFor(() => expect(h.gen.mock.calls.length).toBeGreaterThan(calls0));
      const b = (await post(prep, { task: TASK, projectId: P1, dayKey: D })).body.prep;
      await post(record, { id: b.id, seq: 2000, event: "edited", variantId: "v1", originalText: "x", finalText: `edit ${round}` });
      release();
      const r = await first;
      expect(r.body.prep.id).toBe(b.id);
      expect(r.body.prep.finalText).toBe(`edit ${round}`);
      const rows = await q("select final_text, save_seq, payload::text p from prepared_work");
      expect(rows).toHaveLength(1);
      expect(rows[0].final_text).toBe(`edit ${round}`);
      expect(String(rows[0].p)).not.toContain("FIRST REQUEST DRAFT");
      expect(rows[0].save_seq).toBe(2000);
    }
  });

  it("a Redo that falls back, racing with a successful insert (real Postgres, 20 rounds): the full draft that won stays; an edited fallback reopens as saved", async () => {
    const fallback = { kind: "outreach", platform: "other", prepared: { kind: "outreach", title: "x", summary: "s", sections: [], variants: [], facts: [], needs: [], learned: [], degraded: true } };
    for (let round = 0; round < 20; round++) {
      await q("truncate prepared_work");
      let release: () => void = () => undefined;
      const calls0 = h.gen.mock.calls.length;
      h.gen.mockImplementationOnce(() => new Promise((res) => { release = () => res(fallback); }));
      const redo = post(prep, { task: TASK, projectId: P1, regenerate: true, dayKey: D, seq: 1000 });
      await vi.waitFor(() => expect(h.gen.mock.calls.length).toBeGreaterThan(calls0));
      const b = (await post(prep, { task: TASK, projectId: P1, dayKey: D })).body.prep;
      release();
      const r = await redo;
      expect(r.body.reason).toBe("redo_failed");
      const rows = await q("select payload::text p from prepared_work");
      expect(rows).toHaveLength(1);
      expect(String(rows[0].p)).not.toContain("degraded");
      expect(r.body.prep.id).toBe(b.id);
    }
    await q("truncate prepared_work");
    h.gen.mockImplementationOnce(async () => fallback);
    const f = (await post(prep, { task: TASK, projectId: P1, dayKey: D })).body.prep;
    await post(record, { id: f.id, seq: 2000, event: "edited", variantId: "v1", originalText: "x", finalText: "mine" });
    const again = (await post(prep, { task: TASK, projectId: P1, dayKey: D })).body.prep;
    expect(again.finalText).toBe("mine");
    expect(again.prepared.degraded).toBe(true);
  });

  it("the briefing's cache commit is conditional (real Postgres): 12 parallel commits on an empty cache, exactly one wins; and Today's own write always ends up standing", async () => {
    const mk = (action: string, date = D): TodayActionCache => ({ date, projectId: P1, stage: "Idea", generatedAt: new Date().toISOString(), source: "overnight", data: { action, platform: "x", target_user: "y", message: "", why: "", time: "30 min" } });
    const readAction = async () => ((await q("select value from user_behavior_state where user_id=$1 and key='today_action_cache'", [A]))[0].value as { data: { action: string } }).data.action;
    for (let round = 0; round < 15; round++) {
      await q("truncate user_behavior_state");
      const results = await Promise.all(Array.from({ length: 12 }, (_, i) => commitBriefingActionCache(admin as never, A, mk(`briefing ${i}`))));
      expect(results.filter((r) => r === "written")).toHaveLength(1);
      expect(results.filter((r) => r === "conflict")).toHaveLength(11);
      expect(await q("select 1 from user_behavior_state")).toHaveLength(1);
      expect(await readAction()).toMatch(/^briefing \d+$/);
    }
    for (let round = 0; round < 25; round++) {
      await q("truncate user_behavior_state");
      await q("insert into user_behavior_state (user_id, key, value) values ($1,'today_action_cache',$2::jsonb)", [A, JSON.stringify(mk("older day", "2000-01-01"))]);
      const today = () => q("update user_behavior_state set value=$2::jsonb, updated_at=now() where user_id=$1 and key='today_action_cache'", [A, JSON.stringify(mk("TODAY OWN TASK"))]);
      const ops = shuffle([() => commitBriefingActionCache(admin as never, A, mk("briefing action")), () => today()]);
      await Promise.all(ops.map((f) => f()));
      // Whichever came first, Today's own write is the last word: a briefing never ends up on top of it.
      expect(await readAction()).toBe("TODAY OWN TASK");
    }
  });

  it("an edit and a Redo fired at the same moment (random order, 40 rounds): the later click always wins, nothing is half-written", async () => {
    for (let round = 0; round < 40; round++) {
      await q("truncate prepared_work");
      const d = (await post(prep, { task: TASK, projectId: P1, dayKey: D })).body.prep;
      const editFirst = Math.random() < 0.5;
      const ops = [
        () => post(record, { id: d.id, seq: editFirst ? 3000 : 1000, event: "edited", variantId: "v1", originalText: "x", finalText: "EDIT" }),
        () => post(prep, { task: TASK, projectId: P1, prepId: d.id, regenerate: true, dayKey: D, seq: editFirst ? 1000 : 3000 }),
      ];
      await Promise.all(shuffle(ops).map((f) => f()));
      const [row] = await q("select final_text, save_seq from prepared_work where id=$1", [d.id]);
      if (editFirst) { expect(row.final_text).toBe("EDIT"); expect(row.save_seq).toBe(3000); } // the edit is the later click
      else { expect(row.final_text).toBeNull(); expect(row.save_seq).toBe(3000); } // the Redo is the later click: it replaced the older edit
    }
  });

  it("quick consecutive selections (60 rounds, random arrival order): the later click is always what is stored", async () => {
    for (let round = 0; round < 60; round++) {
      await q("update break_predictions set tests=$1::jsonb, choose_rev=0 where id=$2", [JSON.stringify(tests), PRED]);
      const picks = shuffle([{ id: "t1", seq: 10 }, { id: "t2", seq: 20 }]);
      const res = await Promise.all(picks.map((p) => post(choose, { predictionId: PRED, testId: p.id, seq: p.seq, projectId: P1 })));
      for (const r of res) if (r.status === 200) expect(r.body.guard).toBe("rev");
      const [row] = await q("select tests from break_predictions where id=$1", [PRED]);
      const chosen = (row.tests as Array<{ id: string; chosenAt?: string }>).filter((t) => t.chosenAt).map((t) => t.id);
      expect(chosen).toEqual(["t2"]);
    }
  });

  it("four simultaneous selections leave exactly the highest-sequence one chosen", async () => {
    for (let round = 0; round < 30; round++) {
      await q("update break_predictions set tests=$1::jsonb, choose_rev=0 where id=$2", [JSON.stringify(tests), PRED]);
      const picks = shuffle([{ id: "t1", seq: 5 }, { id: "t2", seq: 6 }, { id: "t3", seq: 7 }, { id: "t1", seq: 8 }]);
      await Promise.all(picks.map((p) => post(choose, { predictionId: PRED, testId: p.id, seq: p.seq, projectId: P1 })));
      const [row] = await q("select tests from break_predictions where id=$1", [PRED]);
      const chosen = (row.tests as Array<{ id: string; chosenAt?: string }>).filter((t) => t.chosenAt).map((t) => t.id);
      expect(chosen).toEqual(["t1"]); // seq 8 is t1
    }
  });

  it("select and resolve the SAME test concurrently (60 rounds, random order): the outcome is kept and the resolved test is never chosen", async () => {
    for (let round = 0; round < 60; round++) {
      await q("update break_predictions set tests=$1::jsonb, choose_rev=0 where id=$2", [JSON.stringify(tests), PRED]);
      await Promise.all(shuffle([() => post(choose, { predictionId: PRED, testId: "t1", seq: 5, projectId: P1 }), () => resolve("t1")]).map((f) => f()));
      const [row] = await q("select tests from break_predictions where id=$1", [PRED]);
      const t1 = (row.tests as Array<{ id: string; status: string; chosenAt?: string }>).find((t) => t.id === "t1")!;
      expect(t1.status).toBe("refuted");
      expect(t1.chosenAt).toBeUndefined();
    }
  });

  it("a resolve racing a selection of ANOTHER test never undoes that selection (60 rounds)", async () => {
    for (let round = 0; round < 60; round++) {
      await q("update break_predictions set tests=$1::jsonb, choose_rev=0 where id=$2", [JSON.stringify(tests), PRED]);
      await Promise.all(shuffle([() => post(choose, { predictionId: PRED, testId: "t2", seq: 9, projectId: P1 }), () => resolve("t1")]).map((f) => f()));
      const [row] = await q("select tests from break_predictions where id=$1", [PRED]);
      const ts = row.tests as Array<{ id: string; status: string; chosenAt?: string }>;
      expect(ts.find((t) => t.id === "t1")!.status).toBe("refuted");
      expect(ts.filter((t) => t.chosenAt).map((t) => t.id)).toEqual(["t2"]);
    }
  });

  it("mixed storm: selections and outcomes together end in a consistent state (30 rounds)", async () => {
    for (let round = 0; round < 30; round++) {
      await q("update break_predictions set tests=$1::jsonb, choose_rev=0 where id=$2", [JSON.stringify(tests), PRED]);
      const ops = shuffle([
        () => post(choose, { predictionId: PRED, testId: "t1", seq: 3, projectId: P1 }),
        () => post(choose, { predictionId: PRED, testId: "t2", seq: 4, projectId: P1 }),
        () => post(choose, { predictionId: PRED, testId: "t3", seq: 6, projectId: P1 }),
        () => resolve("t2", "supported"),
        () => resolve("t3", "inconclusive"),
      ]);
      await Promise.all(ops.map((f) => f()));
      const [row] = await q("select tests, choose_rev from break_predictions where id=$1", [PRED]);
      const ts = row.tests as Array<{ id: string; status: string; chosenAt?: string }>;
      expect(ts.find((t) => t.id === "t2")!.status).toBe("supported");
      expect(ts.find((t) => t.id === "t3")!.status).toBe("inconclusive");
      expect(ts.filter((t) => t.chosenAt).every((t) => t.status === "open")).toBe(true); // a resolved test is never chosen
      expect(ts.filter((t) => t.chosenAt).length).toBeLessThanOrEqual(1);
      expect(Number(row.choose_rev)).toBeGreaterThanOrEqual(2);
    }
  });

  it("an unassigned analysis cannot be chosen; linking it to a project works once and cannot move it", async () => {
    await q("update break_predictions set project_id=null where id=$1", [PRED]);
    const refused = await post(choose, { predictionId: PRED, testId: "t1", seq: 1, projectId: P1 });
    expect(refused.body.reason).toBe("unassigned");
    expect((await post(link, { predictionId: PRED, projectId: P1 })).status).toBe(200);
    expect((await post(choose, { predictionId: PRED, testId: "t1", seq: 2, projectId: P1 })).body.guard).toBe("rev");
    expect((await post(link, { predictionId: PRED, projectId: P2 })).status).toBe(409);
    expect((await q("select project_id from break_predictions where id=$1", [PRED]))[0].project_id).toBe(P1);
  });
});

const nomig = NOMIG ? describe : describe.skip;
nomig("without the migrations the unguarded state is detected, never reported as guarded", () => {
  beforeAll(async () => { admin = makePgAdmin(NOMIG!); h.db = admin; await guardDb(); });
  afterAll(async () => { await admin.end(); });
  it("saves report guarded:false and selections report guard:jsonb", async () => {
    await q("truncate break_predictions, prepared_work, projects, user_behavior_state");
    await q("insert into projects (id, user_id, startup_stage) values ($1,$2,'Idea')", [P1, A]);
    await q("insert into break_predictions (id, user_id, project_id, tests) values ($1,$2,$3,$4::jsonb)", [PRED, A, P1, JSON.stringify(tests)]);
    h.gen.mockReset();
    h.gen.mockImplementation(async () => ({ kind: "outreach", platform: "whatsapp", prepared: { title: "O", summary: "s", sections: [], variants: [{ id: "v1", label: "P", text: "Draft" }] } }));
    const d = (await post(prep, { task: TASK, projectId: P1, dayKey: D })).body.prep;
    const s = await post(record, { id: d.id, seq: 10, event: "edited", variantId: "v1", finalText: "x edit" });
    expect(s.status).toBe(200);
    expect(s.body.guarded).toBe(false);
    expect((await post(choose, { predictionId: PRED, testId: "t1", seq: 1, projectId: P1 })).body.guard).toBe("jsonb");
    const redo = await post(prep, { task: TASK, projectId: P1, prepId: d.id, regenerate: true, dayKey: D, seq: 1000 });
    expect(redo.status).toBe(200);
    expect(redo.body.prep.guarded).toBe(false); // applied, but reported as unguarded: not a pass
  });
});
