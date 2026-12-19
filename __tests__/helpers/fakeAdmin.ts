/** A small in-memory stand-in for the Supabase admin client. Enough to run the real routes end to end. */
import { randomUUID } from "crypto";
type Row = Record<string, unknown>;
type Filter = (r: Row) => boolean;

export class FakeDb {
  tables: Record<string, Row[]> = {};
  failTables = new Set<string>();
  /** Test hook: the next `times` writes (update/insert/delete/upsert) to the table fail with a database error. */
  failWrites: { table: string; times: number } | null = null;
  /** Test hook: runs once, just before the next insert into the table, to simulate another request winning the insert. */
  /** Test hook: runs once, just before the next UPDATE on the table, to simulate another request writing first. */
  beforeUpdate: { table: string; run: (db: FakeDb) => void } | null = null;
  /** Test hook: the next discovery_approve commits, but its response never reaches the caller (a network error). */
  loseNextRpcResponse = false;
  /** The daily search counter cannot be reached. */
  failReserve = false;
  beforeInsert: { table: string; run: (db: FakeDb, row: Row) => void } | null = null;
  constructor(seed: Record<string, Row[]> = {}) { this.tables = JSON.parse(JSON.stringify(seed)); }
  from(name: string) { return new Query(this, name); }
  rows(name: string): Row[] { return (this.tables[name] ??= []); }
  /**
   * discovery_approve() as the route sees it (the SQL is in supabase/migrations/20261205200000_discovery_approval.sql and is proven on real
   * Postgres in __tests__/integration/discovery.pg.test.ts; this is only a stand-in for the route tests). All or nothing: a failed write rolls everything back.
   */
  async rpc(fn: string, a: Row): Promise<{ data: unknown; error: { message: string } | null }> {
    if (fn === "reserve_discovery_search") {
      // The SQL (supabase/migrations/20261208120000_discovery_search_cap.sql) is proven on real Postgres in discovery.pg.test.ts. This
      // stand-in takes the slot with no await in between, so concurrent callers are serialised exactly as the row lock does.
      if (this.failReserve) return { data: null, error: { message: "connection refused" } };
      const cap = a.p_cap as number;
      if (!(cap > 0)) return { data: 0, error: null };
      const day = new Date().toISOString().slice(0, 10);
      let row = this.rows("discovery_search_usage").find((r) => r.day === day);
      if (!row) { row = { day, attempts: 0 }; this.rows("discovery_search_usage").push(row); }
      if ((row.attempts as number) >= cap) return { data: 0, error: null };
      row.attempts = (row.attempts as number) + 1;
      return { data: row.attempts, error: null };
    }
    if (fn !== "discovery_approve") return { data: null, error: { message: `function ${fn} does not exist` } };
    const before = JSON.stringify(this.tables);
    const ts = new Date().toISOString();
    try {
      const ex = this.rows("discovery_explorations").find((r) => r.id === a.p_exploration && r.user_id === a.p_user);
      if (!ex) return { data: { result: "not_found" }, error: null };
      const rc = this.rows("discovery_approvals").find((r) => r.approval_id === a.p_approval);
      if (rc) return { data: rc.exploration_id !== a.p_exploration || rc.project_id !== a.p_project || rc.day !== a.p_day || rc.approved !== a.p_approved ? { result: "mismatch" } : { result: "already", replaced: rc.replaced }, error: null };
      if (a.p_cache) {
        if (this.beforeUpdate?.table === "user_behavior_state") { const h = this.beforeUpdate; this.beforeUpdate = null; h.run(this); }
        const cur = this.rows("user_behavior_state").find((r) => r.user_id === a.p_user && r.key === "today_action_cache");
        if (cur ? cur.updated_at !== a.p_expected_revision : a.p_expected_revision !== null) return { data: { result: "conflict" }, error: null };
        if (cur) Object.assign(cur, { value: a.p_cache, updated_at: ts }); else this.rows("user_behavior_state").push({ user_id: a.p_user, key: "today_action_cache", value: a.p_cache, updated_at: ts });
      }
      if (this.failWrites?.table === "discovery_explorations" && this.failWrites.times > 0) { this.failWrites.times--; throw new Error("connection reset"); }
      Object.assign(ex, { decision: "explore", decided_at: ts, project_id: a.p_project, chose_problem_at: ts, changed_next_step: Boolean(a.p_cache), updated_at: ts });
      this.rows("discovery_approvals").push({ approval_id: a.p_approval, user_id: a.p_user, exploration_id: a.p_exploration, project_id: a.p_project, day: a.p_day, approved: a.p_approved, replaced: a.p_replaced });
      if (this.loseNextRpcResponse) { this.loseNextRpcResponse = false; return { data: null, error: { message: "fetch failed" } }; } // committed, but the caller never hears
      return { data: { result: "applied", replaced: a.p_replaced, decided_at: ts }, error: null };
    } catch (e) { this.tables = JSON.parse(before); return { data: null, error: { message: (e as Error).message } }; }
  }
}

class Query implements PromiseLike<{ data: unknown; error: { message: string } | null; count?: number }> {
  private filters: Filter[] = [];
  private mode: "select" | "update" | "delete" | "upsert" | "insert" = "select";
  private patch: Row = {};
  private upsertRow: Row = {};
  private onConflict: string[] = [];
  private orderBy: { col: string; asc: boolean } | null = null;
  private max = Infinity;
  private head = false;
  private singleMode: "none" | "one" | "maybe" = "none";
  private cols: string | null = null;
  constructor(private db: FakeDb, private table: string) {}

  select(cols?: string, opts?: { count?: string; head?: boolean }) { this.cols = cols ?? "*"; if (opts?.head) this.head = true; return this; }
  eq(c: string, v: unknown) { this.filters.push((r) => (c === "save_seq" ? Number(r[c] ?? 0) === Number(v) : r[c] === v) || (typeof v === "string" && typeof r[c] === "object" && r[c] !== null && JSON.stringify(r[c]) === v)); return this; }
  gte(c: string, v: unknown) { this.filters.push((r) => String(r[c] ?? "") >= String(v)); return this; }
  is(c: string, v: unknown) { this.filters.push((r) => (v === null ? r[c] == null : r[c] === v)); return this; }
  not(c: string, op: string, v: unknown) {
    if (op !== "is" || v !== null) throw new Error("Unsupported negation in fake Admin.");
    this.filters.push((r) => r[c] != null);
    return this;
  }
  lt(c: string, v: unknown) { this.filters.push((r) => Number(r[c] ?? 0) < Number(v)); return this; }
  match(o: Record<string, unknown>) { for (const [k, v] of Object.entries(o)) this.filters.push((r) => r[k] === v); return this; }
  in(c: string, vs: unknown[]) { this.filters.push((r) => vs.includes(r[c])); return this; }
  order(col: string, o?: { ascending?: boolean }) { this.orderBy = { col, asc: o?.ascending !== false }; return this; }
  limit(n: number) { this.max = n; return this; }
  maybeSingle() { this.singleMode = "maybe"; return this; }
  single() { this.singleMode = "one"; return this; }
  update(p: Row) { this.mode = "update"; this.patch = p; return this; }
  delete() { this.mode = "delete"; return this; }
  insert(r: Row) { this.mode = "insert"; this.upsertRow = r; return this; }
  upsert(r: Row, opts?: { onConflict?: string }) { this.mode = "upsert"; this.upsertRow = r; this.onConflict = (opts?.onConflict ?? "").split(",").map((s) => s.trim()).filter(Boolean); return this; }

  then<T1, T2>(ok?: (v: { data: unknown; error: { message: string } | null; count?: number }) => T1, bad?: (e: unknown) => T2) { return Promise.resolve(this.run()).then(ok, bad); }

  private run(): { data: unknown; error: { message: string } | null; count?: number } {
    if (this.mode !== "select" && this.db.failWrites && this.db.failWrites.table === this.table && this.db.failWrites.times > 0) { this.db.failWrites.times--; return { data: null, error: { message: "connection reset" } }; }
    if (this.db.failTables.has(this.table)) return { data: null, error: { message: `relation "${this.table}" does not exist` } };
    const rows = this.db.rows(this.table);
    if (this.mode === "insert") {
      if (this.db.beforeInsert && this.db.beforeInsert.table === this.table) { const h = this.db.beforeInsert; this.db.beforeInsert = null; h.run(this.db, this.upsertRow); }
      // Same unique key as prepared_work (user_id, day, task_hash): a second insert is a conflict, as in Postgres.
      if (this.table === "user_behavior_state" && rows.some((x) => x.user_id === this.upsertRow.user_id && x.key === this.upsertRow.key)) return { data: null, error: { message: 'duplicate key value violates unique constraint "user_behavior_state_user_id_key_key"', code: "23505" } as { message: string } };
      if (this.table === "prepared_work" && rows.some((x) => x.user_id === this.upsertRow.user_id && x.day === this.upsertRow.day && x.task_hash === this.upsertRow.task_hash)) return { data: null, error: { message: 'duplicate key value violates unique constraint "prepared_work_user_id_day_task_hash_key"', code: "23505" } as { message: string } };
      // reflections.idempotency_key is unique per user in Postgres: a second insert with the same key is a conflict.
      if (this.table === "reflections" && this.upsertRow.idempotency_key != null && rows.some((x) => x.user_id === this.upsertRow.user_id && x.idempotency_key === this.upsertRow.idempotency_key)) return { data: null, error: { message: 'duplicate key value violates unique constraint "reflections_idempotency_key_key"', code: "23505" } as { message: string } };
      if (this.table === "experiment_events" && rows.some((x) =>
        (this.upsertRow.client_key != null && x.user_id === this.upsertRow.user_id && x.client_key === this.upsertRow.client_key)
        || (this.upsertRow.corrects_id != null && x.corrects_id === this.upsertRow.corrects_id)
      )) return { data: null, error: { message: "duplicate experiment event", code: "23505" } as { message: string } };
      const r = { id: randomUUID(), created_at: new Date().toISOString(), ...this.upsertRow }; rows.push(r); return { data: this.singleMode !== "none" || this.cols ? r : null, error: null };
    }
    if (this.mode === "upsert") {
      const existing = this.onConflict.length ? rows.find((r) => this.onConflict.every((c) => r[c] === this.upsertRow[c])) : undefined;
      let out: Row;
      if (existing) { Object.assign(existing, this.upsertRow); out = existing; } else { out = { id: randomUUID(), created_at: new Date().toISOString(), ...this.upsertRow }; rows.push(out); }
      return { data: this.cols ? { ...out } : null, error: null };
    }
    if (this.mode === "update" && this.db.beforeUpdate && this.db.beforeUpdate.table === this.table) { const h = this.db.beforeUpdate; this.db.beforeUpdate = null; h.run(this.db); }
    let hit = rows.filter((r) => this.filters.every((f) => f(r)));
    if (this.mode === "update") { hit.forEach((r) => Object.assign(r, this.patch)); if (!this.cols) return { data: null, error: null }; const out = hit.map((r) => ({ ...r })); return { data: this.singleMode !== "none" ? out[0] ?? null : out, error: null }; }
    if (this.mode === "delete") { this.db.tables[this.table] = rows.filter((r) => !hit.includes(r)); return { data: this.cols ? hit.map((r) => ({ ...r })) : null, error: null }; }
    if (this.orderBy) { const { col, asc } = this.orderBy; hit = [...hit].sort((a, b) => (String(a[col] ?? "") < String(b[col] ?? "") ? -1 : 1) * (asc ? 1 : -1)); }
    hit = hit.slice(0, this.max);
    if (this.head) return { data: null, error: null, count: hit.length };
    if (this.singleMode === "maybe" || this.singleMode === "one") return { data: hit[0] ?? null, error: null };
    return { data: hit, error: null };
  }
}
