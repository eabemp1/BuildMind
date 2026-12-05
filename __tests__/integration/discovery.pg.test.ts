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
