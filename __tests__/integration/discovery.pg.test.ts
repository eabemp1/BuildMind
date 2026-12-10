/**
 * Opt-in (PG_URL, scratch database only): per-route research saves on real Postgres with genuinely concurrent writers.
 * Real Postgres, not Supabase or PostgREST. See ordering.pg.test.ts for how to run.
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import { makePgAdmin } from "../helpers/pgAdmin";
import { saveRouteResearch } from "@/lib/discovery/persist";
import { routeFingerprint } from "@/lib/discovery/edits";

const URL_ = process.env.PG_URL;
const A = "0b328401-d620-482e-87b6-a2ad032cd683";
const EX = "eeeeeeee-0000-4000-8000-000000000001";
const SAFE = /(verify|scratch|test|tmp)/i;
const suite = URL_ ? describe : describe.skip;
let admin: ReturnType<typeof makePgAdmin>;
const q = (sql: string, p: unknown[] = []) => admin.pool.query(sql, p).then((r: { rows: Record<string, unknown>[] }) => r.rows);
const route = (id: string, segment = "buyers") => ({ id, segment, geography: { kind: "local", place: "Accra" }, workflow: "w", payer: "p" });
const N = 8;

suite("discovery research saves on real Postgres", () => {
  beforeAll(async () => { admin = makePgAdmin(URL_!); const [r] = await q("select current_database() as d"); if (!SAFE.test(String(r.d))) throw new Error(`Refusing to truncate tables in "${r.d}"`); });
  afterAll(async () => { await admin.end(); });
  beforeEach(async () => {
    await q("truncate discovery_explorations cascade");
    await q("insert into auth.users (id) values ($1) on conflict do nothing", [A]);
    const routes = Array.from({ length: N }, (_, i) => route(`r${i}`));
    await q("insert into discovery_explorations (id, user_id, routes) values ($1,$2,$3::jsonb)", [EX, A, JSON.stringify(routes)]);
  });

  it("8 routes saved at the same time (10 rounds): every result is kept, none erases another", async () => {
    for (let round = 0; round < 10; round++) {
      await q("update discovery_explorations set research = null, updated_at = now() where id = $1", [EX]);
      const outcomes = await Promise.all(Array.from({ length: N }, (_, i) => saveRouteResearch(admin as never, A, EX, `r${i}`, routeFingerprint(route(`r${i}`) as never), { key: `k${i}`, round })));
      expect(outcomes.every((o) => o === "saved")).toBe(true);
      const [row] = await q("select research from discovery_explorations where id = $1", [EX]);
      expect(Object.keys(row.research as object).sort()).toEqual(Array.from({ length: N }, (_, i) => `r${i}`).sort());
    }
  });

  it("a route edited at the same moment as its save: the edit stays and the old result is not stored (20 rounds)", async () => {
    for (let round = 0; round < 20; round++) {
      await q("update discovery_explorations set research = null, routes = $2::jsonb, updated_at = now() where id = $1", [EX, JSON.stringify(Array.from({ length: N }, (_, i) => route(`r${i}`)))]);
      const edited = JSON.stringify(Array.from({ length: N }, (_, i) => (i === 0 ? route("r0", "market traders") : route(`r${i}`))));
      const [out] = await Promise.all([
        saveRouteResearch(admin as never, A, EX, "r0", routeFingerprint(route("r0") as never), { key: "old" }),
        q("update discovery_explorations set routes = $2::jsonb, updated_at = now() where id = $1", [EX, edited]),
      ]);
      const [row] = await q("select routes, research from discovery_explorations where id = $1", [EX]);
      expect((row.routes as Array<{ segment: string }>)[0].segment).toBe("market traders"); // the edit is never lost
      // Either the save landed first (and the edit then replaced the routes) or it saw the edit and refused; never a result stored for a route it was not about.
      if (out === "stale") expect(row.research ?? {}).toEqual({});
    }
  });
});

// ── Approving a check: Today + decision, on real Postgres ─────────────────────────────────────────────────────────
import { vi } from "vitest";
const h = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/app/api/ai/_planCheck", () => ({ getRouteUser: async () => ({ ok: true, userId: "0b328401-d620-482e-87b6-a2ad032cd683", plan: "free" }) }));
vi.mock("@/app/api/ai/_utils", () => ({ hasAdminEnv: () => true }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.db }));
import { POST as decide } from "@/app/api/discovery/decide/route";

const P1 = "aaaaaaaa-0000-4000-8000-000000000001";
const P2 = "bbbbbbbb-0000-4000-8000-000000000002";
const TODAY = new Date().toISOString().slice(0, 10);
const call = (body: unknown) => decide(new Request("http://x/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).then(async (r) => ({ status: r.status, body: await r.json() }));
const ap = (n: number, extra: Record<string, unknown> = {}) => ({ explorationId: EX, decision: "explore", approvedCheck: "Ask five hawkers how they get paid today.", projectId: P1, approvalId: `ffffffff-0000-4000-8000-${String(n).padStart(12, "0")}`, dayKey: TODAY, ...extra });
const today = async () => (await q("select value, updated_at from user_behavior_state where user_id=$1 and key='today_action_cache'", [A]))[0] as { value: { data: { action: string }; projectId: string}; updated_at: string } | undefined;
const shuffle = <T,>(a: T[]) => [...a].sort(() => Math.random() - 0.5);

suite("approving a Discovery check on real Postgres", () => {
  beforeAll(async () => { process.env.NEXT_PUBLIC_DISCOVERY_ENABLED = "1"; admin = makePgAdmin(URL_!); h.db = admin; const [r] = await q("select current_database() as d"); if (!SAFE.test(String(r.d))) throw new Error(`Refusing to truncate tables in "${r.d}"`); });
  afterAll(async () => { delete process.env.NEXT_PUBLIC_DISCOVERY_ENABLED; await admin.end(); });
  beforeEach(async () => {
    await q("truncate discovery_explorations, discovery_approvals, user_behavior_state, projects, break_predictions cascade");
    await q("insert into auth.users (id) values ($1) on conflict do nothing", [A]);
    await q("insert into projects (id, user_id, startup_stage, title) values ($1,$3,'Idea','One'), ($2,$3,'Idea','Two')", [P1, P2, A]);
    await q("insert into discovery_explorations (id, user_id) values ($1,$2)", [EX, A]);
  });

  const rpcArgs = (approval: string, over: Record<string, unknown> = {}) => ({ p_user: A, p_exploration: EX, p_project: P1, p_approval: approval, p_day: TODAY, p_approved: "ask five hawkers how they get paid today.", p_expected_revision: null, p_cache: { date: TODAY, projectId: P1, data: { action: "Ask five hawkers how they get paid today." } }, p_replaced: null, ...over });
  const counts = async () => ({
    receipts: Number((await q("select count(*) as n from discovery_approvals"))[0].n),
    today: Number((await q("select count(*) as n from user_behavior_state where key='today_action_cache'"))[0].n),
  });
  const exploration = async () => (await q("select decision, decided_at, project_id from discovery_explorations where id=$1", [EX]))[0];
  const wholeState = async () => JSON.stringify([await today(), await exploration(), await q("select approval_id from discovery_approvals order by approval_id")]);

  it("(1) a failed decision write leaves Today, the decision and the receipt exactly as they were; the same id then applies once", async () => {
    await q("insert into user_behavior_state (user_id, key, value) values ($1,'today_action_cache',$2::jsonb)", [A, JSON.stringify({ date: TODAY, projectId: P1, data: { action: "Task the founder saw" } })]);
    const prompt = await call(ap(1));
    expect(prompt.status).toBe(409);
    expect(prompt.body.needsConfirm).toBe(true);
    const before = await wholeState();
    // The decision write is the LAST step, after Today was already changed inside the transaction: make it fail.
    await q("create or replace function bm_fail_decision() returns trigger as $$ begin raise exception 'decision write failed'; end; $$ language plpgsql");
    await q("create trigger bm_fail_decision before update on discovery_explorations for each row execute function bm_fail_decision()");
    try {
      const r = await call(ap(1, { confirmReplace: prompt.body.existing }));
      expect(r.status).toBe(500);
      expect(r.body.error).toBe("We couldn't confirm the save. Try again to check.");
      expect(await wholeState()).toBe(before); // Today, the exploration and the receipts: byte for byte as before
    } finally { await q("drop trigger bm_fail_decision on discovery_explorations"); await q("drop function bm_fail_decision()"); }
    const ok = await call(ap(1, { confirmReplace: prompt.body.existing }));
    expect(ok.status).toBe(200);
    expect(ok.body.alreadyApplied).toBeUndefined();
    expect((await today())!.value.data.action).toBe("Ask five hawkers how they get paid today.");
    expect((await exploration()).decision).toBe("explore");
    expect(await counts()).toEqual({ receipts: 1, today: 1 });
  });

  it("(2) retrying approval A after approval B succeeded cannot change B's task or decision", async () => {
    const A_TXT = "Ask five hawkers how they get paid today.";
    const B_TXT = "Message three founders about how they pick what to drop.";
    expect((await call(ap(10))).status).toBe(200); // A, on project one
    const promptB = await call(ap(11, { approvedCheck: B_TXT, projectId: P2 }));
    expect(promptB.status).toBe(409);
    expect((await call(ap(11, { approvedCheck: B_TXT, projectId: P2, confirmReplace: promptB.body.existing }))).status).toBe(200); // B wins, on project two
    const afterB = await wholeState();
    expect((await today())!.value.data.action).toBe(B_TXT);
    expect((await exploration()).project_id).toBe(P2);

    const retryA = await call(ap(10)); // the reply for A was lost; the founder retries it
    expect(retryA.status).toBe(200);
    expect(retryA.body.alreadyApplied).toBe(true);
    expect(await wholeState()).toBe(afterB);

    // An A whose first attempt never committed behaves the same: it cannot get past B's task.
    const lateA = await call(ap(12));
    expect(lateA.status).toBe(409);
    expect(await wholeState()).toBe(afterB);
    expect(A_TXT).not.toBe(B_TXT);
  });

  it("(3) concurrent retries with the same id return one result: one 'applied', the rest 'already'; one receipt, one Today row (20 rounds)", async () => {
    for (let round = 0; round < 20; round++) {
      await q("truncate user_behavior_state, discovery_approvals"); await q("update discovery_explorations set decision=null, project_id=null, decided_at=null where id=$1", [EX]);
      const id = `ffffffff-0000-4000-8000-${String(500 + round).padStart(12, "0")}`;
      const rs = await Promise.all(Array.from({ length: 8 }, () => admin.rpc("discovery_approve", rpcArgs(id))));
      expect(rs.every((r) => r.error === null)).toBe(true);
      const results = rs.map((r) => (r.data as { result: string }).result).sort();
      expect(results).toEqual(["already", "already", "already", "already", "already", "already", "already", "applied"]);
      expect(await counts()).toEqual({ receipts: 1, today: 1 });
      const applied = rs.map((r) => r.data as { result: string; decided_at: string }).find((r) => r.result === "applied")!;
      expect(new Date((await exploration()).decided_at as string).getTime()).toBe(new Date(applied.decided_at).getTime()); // the one winner is what is stored
      // the same through the route: a ninth retry is the stored receipt
      const again = await call(ap(500 + round));
      expect(again.status).toBe(200);
      expect(again.body.alreadyApplied).toBe(true);
    }
  });

  it("the first request commits but its response is lost: the retry returns the original receipt, adds none, and leaves a newer task and decision alone", async () => {
    const real = admin.rpc;
    let lost = true;
    h.db = { ...admin, from: admin.from, rpc: async (fn: string, a: Record<string, unknown>) => { const r = await real(fn, a); if (lost) { lost = false; return { data: null, error: { message: "fetch failed" } }; } return r; } };
    try {
      const first = await call(ap(30));
      expect(first.status).toBe(500);
      expect(first.body.error).toBe("We couldn't confirm the save. Try again to check.");
      expect((await counts()).receipts).toBe(1); // it did commit
      const decided = (await exploration()).decided_at;
      await q("update user_behavior_state set value=$2::jsonb where user_id=$1 and key='today_action_cache'", [A, JSON.stringify({ date: TODAY, projectId: P1, data: { action: "NEWER TASK" } })]);
      await q("update discovery_explorations set decision='hold', decided_at=now() + interval '1 second' where id=$1", [EX]); // a newer decision
      const before = await wholeState();
      const retry = await call(ap(30)); // same id, same payload
      expect(retry.status).toBe(200);
      expect(retry.body.alreadyApplied).toBe(true);
      expect(await wholeState()).toBe(before);
      expect((await counts()).receipts).toBe(1);
      expect(decided).not.toBeNull();
    } finally { h.db = admin; }
  });

  it("only service_role can execute discovery_approve: anon and authenticated cannot, even with Supabase's default grants", async () => {
    const sig = "public.discovery_approve(uuid, uuid, uuid, uuid, text, text, timestamptz, jsonb, text)";
    const can = async (role: string) => (await q("select has_function_privilege($1, $2, 'execute') as ok", [role, sig]))[0].ok;
    expect(await can("anon")).toBe(false);
    expect(await can("authenticated")).toBe(false);
    expect(await can("service_role")).toBe(true);
    // Not only the catalog: a session running as each role is refused / allowed.
    const as = async (role: string) => { const c = await admin.pool.connect(); try { await c.query(`set role ${role}`); return await c.query(`select public.discovery_approve($1,$2,$3,$4,$5,$6,null,null,null)`, [A, EX, P1, "ffffffff-0000-4000-8000-0000000000aa", TODAY, "x"]).then(() => "allowed", (e: { message: string }) => e.message); } finally { await c.query("reset role").catch(() => undefined); c.release(); } };
    expect(await as("anon")).toMatch(/permission denied/);
    expect(await as("authenticated")).toMatch(/permission denied/);
    expect(await as("service_role")).toBe("allowed");
  });

  it("a different check under an existing approval id is refused and changes nothing", async () => {
    expect((await call(ap(20))).status).toBe(200);
    const before = await wholeState();
    const r = await call(ap(20, { approvedCheck: "A completely different check text." }));
    expect(r.status).toBe(409);
    expect(r.body.approvalMismatch).toBe(true);
    expect(await wholeState()).toBe(before);
  });

  it("a newer task written at the same moment as an approval always survives (25 rounds)", async () => {
    for (let round = 0; round < 25; round++) {
      await q("truncate user_behavior_state");
      await q("insert into user_behavior_state (user_id, key, value) values ($1,'today_action_cache',$2::jsonb)", [A, JSON.stringify({ date: TODAY, projectId: P1, data: { action: "Task the founder saw" } })]);
      const prompt = await call(ap(200 + round));
      expect(prompt.status).toBe(409);
      expect(prompt.body.needsConfirm).toBe(true); // a real replacement prompt, not a pinned-test refusal
      const newer = () => q("update user_behavior_state set value=$2::jsonb, updated_at=now() where user_id=$1 and key='today_action_cache'", [A, JSON.stringify({ date: TODAY, projectId: P1, data: { action: "NEWER TASK" } })]);
      const ops = shuffle([() => call(ap(200 + round, { confirmReplace: prompt.body.existing })), () => newer()]);
      await Promise.all(ops.map((f) => f()));
      expect((await today())!.value.data.action).toBe("NEWER TASK"); // the newer write is the last word, whichever order
    }
  });

  it("identical wording on two projects (real Postgres): a confirmation for P2's task cannot replace P1's", async () => {
    const SAME = "Message three founders about how they pick what to drop";
    await q("insert into user_behavior_state (user_id, key, value) values ($1,'today_action_cache',$2::jsonb)", [A, JSON.stringify({ date: TODAY, projectId: P2, data: { action: SAME } })]);
    const prompt = await call(ap(300));
    expect(prompt.status).toBe(409);
    expect(prompt.body.needsConfirm).toBe(true);
    await q("update user_behavior_state set value=$2::jsonb, updated_at=now() where user_id=$1 and key='today_action_cache'", [A, JSON.stringify({ date: TODAY, projectId: P1, data: { action: SAME } })]);
    const r = await call(ap(300, { confirmReplace: prompt.body.existing }));
    expect(r.status).toBe(409);
    expect((await today())!.value.projectId).toBe(P1);
  });
});

// ── Daily search cap: reserve_discovery_search on real Postgres ───────────────────────────────────────────────────────
import { reserveSearchSlot } from "@/lib/discovery/searchCap";

suite("discovery daily search cap on real Postgres", () => {
  let cap: ReturnType<typeof makePgAdmin>;
  const cq = (sql: string, p: unknown[] = []) => cap.pool.query(sql, p).then((r: { rows: Record<string, unknown>[] }) => r.rows);
  beforeAll(async () => { cap = makePgAdmin(URL_!); const [r] = await cq("select current_database() as d"); if (!SAFE.test(String(r.d))) throw new Error(`Refusing to truncate tables in "${r.d}"`); });
  afterAll(async () => { await cap.end(); });
  beforeEach(async () => { await cq("truncate discovery_search_usage"); });
  const attempts = async () => Number((await cq("select coalesce(sum(attempts),0) as n from discovery_search_usage where day = (now() at time zone 'utc')::date"))[0].n);

  it("two simultaneous requests for the last slot: exactly one gets it (30 rounds)", async () => {
    for (let round = 0; round < 30; round++) {
      await cq("truncate discovery_search_usage");
      await cq("insert into discovery_search_usage (day, attempts) values ((now() at time zone 'utc')::date, 9)");
      const out = await Promise.all([reserveSearchSlot(cap as never, 10), reserveSearchSlot(cap as never, 10)]);
      expect(out.filter((o) => o === "reserved")).toHaveLength(1);
      expect(out.filter((o) => o === "limit")).toHaveLength(1);
      expect(await attempts()).toBe(10);
    }
  });

  it("40 concurrent requests against a cap of 10 (including the first of the day): exactly 10 slots are given", async () => {
    for (let round = 0; round < 10; round++) {
      await cq("truncate discovery_search_usage");
      const out = await Promise.all(Array.from({ length: 40 }, () => reserveSearchSlot(cap as never, 10)));
      expect(out.filter((o) => o === "reserved")).toHaveLength(10);
      expect(out.filter((o) => o === "limit")).toHaveLength(30);
      expect(await attempts()).toBe(10);
    }
  });

  it("slots are numbered 1..cap, and a full day stays full", async () => {
    const nums = (await Promise.all(Array.from({ length: 5 }, () => cap.rpc("reserve_discovery_search", { p_cap: 5 })))).map((r) => r.data as number).sort();
    expect(nums).toEqual([1, 2, 3, 4, 5]);
    expect((await cap.rpc("reserve_discovery_search", { p_cap: 5 })).data).toBe(0);
    expect(await attempts()).toBe(5);
  });

  it("a cap of 0 gives nothing and writes nothing; raising the cap mid-day gives the extra slots", async () => {
    expect((await cap.rpc("reserve_discovery_search", { p_cap: 0 })).data).toBe(0);
    expect(await cq("select * from discovery_search_usage")).toHaveLength(0);
    expect((await cap.rpc("reserve_discovery_search", { p_cap: 1 })).data).toBe(1);
    expect((await cap.rpc("reserve_discovery_search", { p_cap: 1 })).data).toBe(0);
    expect((await cap.rpc("reserve_discovery_search", { p_cap: 2 })).data).toBe(2);
  });

  it("a new UTC day starts at zero: yesterday's full count does not carry over", async () => {
    await cq("insert into discovery_search_usage (day, attempts) values ((now() at time zone 'utc')::date - 1, 10)");
    expect((await cap.rpc("reserve_discovery_search", { p_cap: 10 })).data).toBe(1);
  });

  it("only service_role can execute it, even with Supabase's default grants", async () => {
    const sig = "public.reserve_discovery_search(integer)";
    const can = async (role: string) => (await cq("select has_function_privilege($1, $2, 'execute') as ok", [role, sig]))[0].ok;
    expect(await can("anon")).toBe(false);
    expect(await can("authenticated")).toBe(false);
    expect(await can("service_role")).toBe(true);
    const as = async (role: string) => { const c = await cap.pool.connect(); try { await c.query(`set role ${role}`); return await c.query("select public.reserve_discovery_search(10)").then(() => "allowed", (e: { message: string }) => e.message); } finally { await c.query("reset role").catch(() => undefined); c.release(); } };
    expect(await as("anon")).toMatch(/permission denied/);
    expect(await as("authenticated")).toMatch(/permission denied/);
    expect(await as("service_role")).toBe("allowed");
  });

  it("the usage table is not readable by anon or authenticated (RLS on, no policies)", async () => {
    await cq("insert into discovery_search_usage (day, attempts) values ((now() at time zone 'utc')::date, 3)");
    for (const role of ["anon", "authenticated"]) {
      const c = await cap.pool.connect();
      try { await c.query(`set role ${role}`); expect((await c.query("select * from discovery_search_usage")).rows).toHaveLength(0); } finally { await c.query("reset role").catch(() => undefined); c.release(); }
    }
  });
});
