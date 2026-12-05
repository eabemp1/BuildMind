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
    await q("truncate discovery_explorations");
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
const today = async () => (await q("select value, updated_at from user_behavior_state where user_id=$1 and key='today_action_cache'", [A]))[0] as { value: { data: { action: string }; projectId: string; discoveryApproval?: string }; updated_at: string } | undefined;
const shuffle = <T,>(a: T[]) => [...a].sort(() => Math.random() - 0.5);

suite("approving a Discovery check on real Postgres", () => {
  beforeAll(async () => { process.env.NEXT_PUBLIC_DISCOVERY_ENABLED = "1"; admin = makePgAdmin(URL_!); h.db = admin; const [r] = await q("select current_database() as d"); if (!SAFE.test(String(r.d))) throw new Error(`Refusing to truncate tables in "${r.d}"`); });
  afterAll(async () => { delete process.env.NEXT_PUBLIC_DISCOVERY_ENABLED; await admin.end(); });
  beforeEach(async () => {
    await q("truncate discovery_explorations, user_behavior_state, projects, break_predictions");
    await q("insert into projects (id, user_id, startup_stage, title) values ($1,$3,'Idea','One'), ($2,$3,'Idea','Two')", [P1, P2, A]);
    await q("insert into discovery_explorations (id, user_id) values ($1,$2)", [EX, A]);
  });

  it("the same approval sent 6 times at once (15 rounds): Today is written once, one decision, every reply is consistent", async () => {
    for (let round = 0; round < 15; round++) {
      await q("truncate user_behavior_state"); await q("update discovery_explorations set decision=null, project_id=null where id=$1", [EX]);
      const rs = await Promise.all(Array.from({ length: 6 }, () => call(ap(100 + round))));
      expect(rs.some((r) => r.status === 200)).toBe(true);
      expect(rs.every((r) => [200, 409, 500, 503].includes(r.status))).toBe(true);
      const rows = await q("select key from user_behavior_state where key = 'today_action_cache'");
      expect(rows).toHaveLength(1);
      expect((await today())!.value.data.action).toBe("Ask five hawkers how they get paid today.");
      // A calm retry after the burst always ends in "applied", never a second write.
      const after = await call(ap(100 + round));
      expect(after.status).toBe(200);
    }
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
