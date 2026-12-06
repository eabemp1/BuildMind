/**
 * A small supabase-js-shaped client over a real Postgres connection, used ONLY by the opt-in integration test
 * (__tests__/integration/ordering.pg.test.ts, runs when PG_URL is set). It turns the same filters the routes use
 * (eq, is, lt, in, order, limit, select, update, insert, upsert) into SQL, so row locks and concurrent UPDATE re-checks are real Postgres.
 * It is NOT PostgREST: how PostgREST turns a filter into SQL is not exercised here.
 */
import { createRequire } from "module";

type Row = Record<string, unknown>;
const req = createRequire(process.env.PG_MODULE_PATH ?? `${process.cwd()}/package.json`);
const JSONCOLS = new Set(["tests", "payload", "value", "tests_json"]);

export function makePgAdmin(url: string) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const pg = req("pg");
  pg.types.setTypeParser(1082, (v: string) => v); // date -> "YYYY-MM-DD"
  pg.types.setTypeParser(1184, (v: string) => v.replace(" ", "T").replace(/\+00$/, "+00:00")); // timestamptz -> ISO string with microseconds, like PostgREST
  pg.types.setTypeParser(20, (v: string) => Number(v)); // bigint -> number
  const pool = new pg.Pool({ connectionString: url, max: 12 });
  const q = (t: string) => `"${t.replace(/"/g, "")}"`;
  const val = (c: string, v: unknown) => (JSONCOLS.has(c) && v !== null && typeof v === "object" ? JSON.stringify(v) : v);

  class Query implements PromiseLike<{ data: unknown; error: { message: string } | null }> {
    private where: string[] = []; private params: unknown[] = [];
    private mode: "select" | "update" | "insert" | "delete" | "upsert" = "select";
    private patch: Row = {}; private cols = "*"; private ret = false;
    private ord = ""; private lim = ""; private one: "none" | "one" | "maybe" = "none"; private conflict: string[] = [];
    constructor(private table: string) {}
    private add(sql: (n: number) => string, v?: unknown, withParam = true) { if (withParam) this.params.push(v); this.where.push(sql(this.params.length)); return this; }
    select(c?: string) { if (this.mode === "select") this.cols = c ?? "*"; else this.ret = true; return this; }
    eq(c: string, v: unknown) { return this.add((n) => `${q(c)} = $${n}`, val(c, v)); }
    is(c: string, v: unknown) { return v === null ? this.add(() => `${q(c)} IS NULL`, undefined, false) : this.eq(c, v); }
    lt(c: string, v: unknown) { return this.add((n) => `${q(c)} < $${n}`, v); }
    gte(c: string, v: unknown) { return this.add((n) => `${q(c)} >= $${n}`, v); }
    in(c: string, vs: unknown[]) { return this.add((n) => `${q(c)} = ANY($${n})`, vs); }
    order(c: string, o?: { ascending?: boolean }) { this.ord = ` ORDER BY ${q(c)} ${o?.ascending === false ? "DESC" : "ASC"}`; return this; }
    limit(n: number) { this.lim = ` LIMIT ${Number(n)}`; return this; }
    maybeSingle() { this.one = "maybe"; return this; }
    single() { this.one = "one"; return this; }
    update(p: Row) { this.mode = "update"; this.patch = p; return this; }
    insert(r: Row) { this.mode = "insert"; this.patch = r; return this; }
    upsert(r: Row, o?: { onConflict?: string }) { this.mode = "upsert"; this.patch = r; this.conflict = (o?.onConflict ?? "").split(",").map((s) => s.trim()); return this; }
    delete() { this.mode = "delete"; return this; }
    then<A, B>(ok?: (v: { data: unknown; error: { message: string } | null }) => A, bad?: (e: unknown) => B) { return this.run().then(ok, bad); }
    private async run(): Promise<{ data: unknown; error: { message: string } | null }> {
      try {
        const w = this.where.length ? ` WHERE ${this.where.join(" AND ")}` : "";
        let sql = ""; let params = [...this.params];
        const ret = this.cols === "*" ? "*" : this.cols;
        if (this.mode === "select") sql = `SELECT ${ret} FROM ${q(this.table)}${w}${this.ord}${this.lim}`;
        else if (this.mode === "delete") sql = `DELETE FROM ${q(this.table)}${w} RETURNING *`;
        else if (this.mode === "update") {
          const keys = Object.keys(this.patch); const base = params.length;
          params = [...params, ...keys.map((k) => val(k, this.patch[k]))];
          sql = `UPDATE ${q(this.table)} SET ${keys.map((k, i) => `${q(k)} = $${base + i + 1}`).join(", ")}${w} RETURNING *`;
        } else {
          const keys = Object.keys(this.patch);
          const vals = keys.map((k) => val(k, this.patch[k]));
          sql = `INSERT INTO ${q(this.table)} (${keys.map(q).join(", ")}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(", ")})`;
          if (this.mode === "upsert") sql += ` ON CONFLICT (${this.conflict.map(q).join(", ")}) DO UPDATE SET ${keys.map((k) => `${q(k)} = EXCLUDED.${q(k)}`).join(", ")}`;
          sql += " RETURNING *"; params = vals;
        }
        const r = await pool.query(sql, params);
        const rows = r.rows as Row[];
        if (this.mode === "select" || this.ret || this.mode === "insert" || this.mode === "upsert" || this.mode === "update") {
          if (this.mode === "update" && !this.ret) return { data: null, error: null };
          if ((this.mode === "insert" || this.mode === "upsert") && !this.ret && this.one === "none") return { data: null, error: null };
          if (this.one !== "none") {
            if (this.one === "one" && rows.length === 0) return { data: null, error: { message: "no rows" } };
            return { data: rows[0] ?? null, error: null };
          }
          return { data: rows, error: null };
        }
        return { data: null, error: null };
      } catch (e) { return { data: null, error: { message: (e as Error).message, code: (e as { code?: string }).code } }; }
    }
  }
  /** supabase-js rpc(): a named-argument call of a public function, the way PostgREST makes it. */
  const rpc = async (fn: string, args: Row) => {
    const keys = Object.keys(args);
    try {
      const r = await pool.query(`SELECT public.${q(fn)}(${keys.map((k, i) => `${q(k)} => $${i + 1}`).join(", ")}) AS result`, keys.map((k) => (args[k] !== null && typeof args[k] === "object" ? JSON.stringify(args[k]) : args[k])));
      return { data: r.rows[0]?.result ?? null, error: null };
    } catch (e) { return { data: null, error: { message: (e as Error).message, code: (e as { code?: string }).code } }; }
  };
  return { from: (t: string) => new Query(t), rpc, pool, end: () => pool.end() };
}
