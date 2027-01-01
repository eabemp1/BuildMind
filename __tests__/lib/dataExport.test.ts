import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { redactSecrets, buildDataExport, describeExport, EXPORT_CATEGORIES, EXCLUDED_TABLES, LIVE_ONLY_TABLES, MAX_ROWS_PER_TABLE, PAGE_SIZE, EXPORT_SCHEMA_VERSION } from "@/lib/dataExport";

type Behaviour = { rows?: unknown[]; error?: { code?: string; message?: string }; throws?: boolean; badOrder?: boolean; total?: number };

/** In-memory database that records every filter so tests can prove each query is scoped to one user. */
function fakeAdmin(by: Record<string, Behaviour> = {}) {
  const calls: Array<{ table: string; col: string | null; val: unknown }> = [];
  const selections: Array<{ table: string; columns: string }> = [];
  const orders: Array<{table:string;column:string;ascending:boolean}> = [];
  return {
    calls, selections, orders,
    from(table: string) {
      const b = by[table] ?? {};
      const state: { col: string | null; val: unknown; order: string | null; columns: string } = { col: null, val: undefined, order: null, columns: "*" };
      const chain: any = {
        select: (columns: string) => { state.columns = columns; selections.push({ table, columns }); return chain; },
        eq: (c: string, v: unknown) => { state.col = c; state.val = v; calls.push({ table, col: c, val: v }); return chain; },
        order: (o: string, options:{ascending:boolean}) => { state.order = o; orders.push({table,column:o,ascending:options.ascending}); return chain; },
        range: async (from: number, to: number) => {
          if (b.throws) throw new Error("boom: secret internal detail");
          if (b.badOrder && state.order) return { data: null, error: { code: "42703", message: "column does not exist" }, count: null };
          if (b.error) return { data: null, error: b.error, count: null };
          const all = b.rows ?? [];
          const page = all.slice(from, to + 1);
          const data = state.columns.startsWith("*,project_owner:") || state.columns === "*" ? page : page.map(row => Object.fromEntries(state.columns.split(",").map(key => { const name=key.startsWith("project_owner:")?"project_owner":key; return [name, (row as Record<string, unknown>)[name]]; })));
          return { data, error: null, count: b.total ?? all.length };
        },
      };
      return chain;
    },
  } as any;
}

describe("redactSecrets", () => {
  it("removes credential-looking keys at any depth and reports their names", () => {
    const removed = new Set<string>();
    const r = redactSecrets({ id: 1, access_token: "x", nested: { api_key: "y", note: "ok" }, list: [{ refresh_token: "z", v: 2 }], share_token: "s", token: "t" }, removed);
    expect(r).toEqual({ id: 1, nested: { note: "ok" }, list: [{ v: 2 }] });
    expect([...removed].sort()).toEqual(["access_token", "api_key", "refresh_token", "share_token", "token"]);
  });
  it("keeps harmless fields that only contain the word token", () => {
    expect(redactSecrets({ tokens_used: 5, max_tokens: 100, token_count: 3, secretary: "Ama" })).toEqual({ tokens_used: 5, max_tokens: 100, token_count: 3, secretary: "Ama" });
  });
  it("leaves plain values alone", () => { expect(redactSecrets("hi")).toBe("hi"); expect(redactSecrets(null)).toBeNull(); });
});

describe("buildDataExport: user isolation", () => {
  it("scopes every query to the one user id, on the right owner column", async () => {
    const admin = fakeAdmin();
    await buildDataExport(admin, { id: "u-123", email: "a@b.c" });
    expect(admin.calls).toHaveLength(EXPORT_CATEGORIES.length + EXPORT_CATEGORIES.filter(x=>x.projectOwner).length);
    for (const c of admin.calls) {
      const cat = EXPORT_CATEGORIES.find((x) => x.table === c.table)!;
      expect(c.col===cat.ownerCol || (cat.projectOwner && c.col==="project_owner.user_id")).toBe(true);
      expect(c.val).toBe("u-123");
    }
  });
  it("includes the founder's own ChatGPT grant metadata but not credential fields", async () => {
    const grant = { issuer: "https://issuer.example", subject: "subject-1", client_id: "client-1", user_id: "u", granted_at: "2026-12-29T10:00:00Z", revoked_at: null, access_token: "forbidden-fixture" };
    const admin = fakeAdmin({ chatgpt_mcp_grants: { rows: [grant] } });
    const out = await buildDataExport(admin, { id: "u" });
    expect(admin.calls).toContainEqual({ table: "chatgpt_mcp_grants", col: "user_id", val: "u" });
    expect(admin.selections).toContainEqual({ table: "chatgpt_mcp_grants", columns: "issuer,client_id,granted_at,revoked_at" });
    expect(out.tables.chatgpt_mcp_grants).toEqual([{ issuer: grant.issuer, client_id: grant.client_id, granted_at: grant.granted_at, revoked_at: null }]);
    expect(out.manifest.find(m => m.table === "chatgpt_mcp_grants")).toMatchObject({ status: "exported", group: "account" });
    expect(JSON.stringify(out)).not.toMatch(/forbidden-fixture|subject-1/);
  });
  it("exports monthly decisions and goals only after matching their parent project owner",async()=>{
    const own={id:"review",user_id:"u",project_id:"p",status:"revived",project_owner:{user_id:"u"}};
    const wrong={id:"poisoned",user_id:"u",project_id:"foreign",milestone_title_snapshot:"foreign private data",project_owner:{user_id:"other"}};
    const admin=fakeAdmin({monthly_reckonings:{rows:[own]},project_goals:{rows:[wrong]}});
    const out=await buildDataExport(admin,{id:"u"});
    expect(out.tables.monthly_reckonings).toEqual([{id:"review",user_id:"u",project_id:"p",status:"revived"}]);
    expect(out.manifest.find(m=>m.table==="project_goals")?.status).toBe("failed");
    expect(JSON.stringify(out)).not.toContain("foreign private data");
    for(const table of ["monthly_reckonings","project_goals"])expect(admin.calls).toContainEqual({table,col:"project_owner.user_id",val:"u"});
  });
  it("exports owner scoped mission packets without internal lease, operation or context snapshot",async()=>{
    const row={id:"mission",user_id:"u",project_id:"p",goal:"first_customers",artifact:{testOnly:true,note:"prepared"},project_owner:{user_id:"u"},lease_token:"private-lease",finished_lease_token:"private-finish",operation_id:"private-operation",project_snapshot:{note:"duplicate-private-context"}};
    const admin=fakeAdmin({work_missions:{rows:[row]}});const out=await buildDataExport(admin,{id:"u"});
    expect(out.tables.work_missions[0]).toMatchObject({id:"mission",project_id:"p",artifact:row.artifact});
    expect(admin.calls).toContainEqual({table:"work_missions",col:"project_owner.user_id",val:"u"});
    expect(out.manifest.find(m=>m.table==="work_missions")).toMatchObject({status:"exported",contains_third_party_data:true});
    expect(JSON.stringify(out)).not.toMatch(/private-lease|private-finish|private-operation|duplicate-private-context/);
    const foreign=await buildDataExport(fakeAdmin({work_missions:{rows:[{...row,project_owner:{user_id:"other"}}]}}),{id:"u"});
    expect(foreign.tables.work_missions).toBeUndefined();expect(foreign.manifest.find(m=>m.table==="work_missions")?.status).toBe("failed");
  });
  it("exports legacy and modern stored timestamps as-is using common stable order",async()=>{
    const legacy={user_id:"u",project_id:"p1",started_at:"2026-12-01T00:00:00Z",updated_at:"2027-01-01T00:00:00Z",project_owner:{user_id:"u"}};
    const modern={user_id:"u",project_id:"p2",created_at:"2026-12-02T00:00:00Z",updated_at:"2027-01-01T00:00:00Z",project_owner:{user_id:"u"}};
    const admin=fakeAdmin({project_goals:{rows:[legacy,modern]}});
    const out=await buildDataExport(admin,{id:"u"});
    expect(out.tables.project_goals).toEqual([{user_id:"u",project_id:"p1",started_at:legacy.started_at,updated_at:legacy.updated_at},{user_id:"u",project_id:"p2",created_at:modern.created_at,updated_at:modern.updated_at}]);
    expect(admin.orders.filter((x:any)=>x.table==="project_goals")).toEqual([{table:"project_goals",column:"updated_at",ascending:false},{table:"project_goals",column:"project_id",ascending:true}]);
    expect(admin.orders.filter((x:any)=>x.table==="monthly_reckonings")).toEqual([{table:"monthly_reckonings",column:"created_at",ascending:false},{table:"monthly_reckonings",column:"id",ascending:true}]);
    const unavailable=fakeAdmin({project_goals:{badOrder:true,rows:[legacy]}});
    const rejected=await buildDataExport(unavailable,{id:"u"});
    expect(rejected.tables.project_goals).toBeUndefined();
    expect(rejected.manifest.find(m=>m.table==="project_goals")?.status).toBe("failed");
    expect(unavailable.orders.filter((x:any)=>x.table==="project_goals")).toHaveLength(2);
  });
  it("never reads credential tables", async () => {
    const admin = fakeAdmin();
    await buildDataExport(admin, { id: "u" });
    const read = new Set(admin.calls.map((c: any) => c.table));
    for (const t of ["integrations", "push_subscriptions", "radar_feeds", "polar_checkout_commitments", "polar_refund_receipts"]) expect(read.has(t)).toBe(false);
  });
});

describe("buildDataExport: manifest accuracy", () => {
  it("reports exported, empty, unavailable and failed categories honestly and never leaks internals", async () => {
    const admin = fakeAdmin({
      tasks: { rows: [{ id: 1, access_token: "s" }, { id: 2 }] },
      milestones: { error: { code: "42P01", message: 'relation "milestones" does not exist' } },
      reflections: { throws: true },
      projects: { error: { code: "XX000", message: "connection to 10.0.0.5 failed password=abc" } },
    });
    const out = await buildDataExport(admin, { id: "u", email: "a@b.c" }, new Date("2026-10-23T10:00:00Z"));
    const m = (t: string) => out.manifest.find((x) => x.table === t)!;
    expect(out.schema_version).toBe(EXPORT_SCHEMA_VERSION);
    expect(out.tables.tasks).toEqual([{ id: 1 }, { id: 2 }]);
    expect(m("tasks")).toMatchObject({ status: "exported", exported_rows: 2, total_rows: 2, redacted_fields: ["access_token"] });
    expect(m("milestones").status).toBe("unavailable");
    expect(m("reflections").status).toBe("failed");
    expect(m("projects").status).toBe("failed");
    expect(m("founder_memory")).toMatchObject({ status: "empty", exported_rows: 0 });
    expect(out.skipped).toEqual(["milestones", "projects", "reflections"]);
    expect(out.complete).toBe(false);
    expect(JSON.stringify(out)).not.toMatch(/10\.0\.0\.5|password=abc|secret internal detail/);
    expect(out.summary.failed).toBe(2);
    expect(out.summary.unavailable).toBe(1);
    expect(out.summary.total_rows).toBe(2);
    expect(out.email).toBe("a@b.c");
  });
  it("is complete when nothing failed, even if a table does not exist yet", async () => {
    const out = await buildDataExport(fakeAdmin({ milestones: { error: { code: "42P01" } } }), { id: "u" });
    expect(out.complete).toBe(true);
    expect(out.summary.unavailable).toBe(1);
  });
  it("flags third-party data and AI-written categories", async () => {
    const out = await buildDataExport(fakeAdmin(), { id: "u" });
    expect(out.manifest.find((x) => x.table === "signal_events")?.contains_third_party_data).toBe(true);
    expect(out.manifest.find((x) => x.table === "posthog_project_snapshots")?.contains_third_party_data).toBe(true);
    expect(out.manifest.find((x) => x.table === "agent_findings")?.ai_generated).toBe(true);
    expect(out.manifest.find((x) => x.table === "tasks")?.ai_generated).toBeUndefined();
    expect(out.excluded.map((e) => e.table)).toContain("integrations");
  });
});

describe("buildDataExport: paging, truncation and ordering", () => {
  it("reads every page and is not truncated when under the cap", async () => {
    const rows = Array.from({ length: PAGE_SIZE * 2 + 5 }, (_, i) => ({ i }));
    const out = await buildDataExport(fakeAdmin({ tasks: { rows } }), { id: "u" });
    expect(out.tables.tasks).toHaveLength(PAGE_SIZE * 2 + 5);
    expect(out.manifest.find((x) => x.table === "tasks")?.truncated).toBe(false);
  });
  it("marks a table truncated when the database holds more than the cap", async () => {
    const rows = Array.from({ length: MAX_ROWS_PER_TABLE }, (_, i) => ({ i }));
    const out = await buildDataExport(fakeAdmin({ tasks: { rows, total: MAX_ROWS_PER_TABLE + 50 } }), { id: "u" });
    const t = out.manifest.find((x) => x.table === "tasks")!;
    expect(t.truncated).toBe(true);
    expect(t.reason).toMatch(/newest/);
    expect(out.truncated).toEqual(["tasks"]);
    expect(out.complete).toBe(false);
  });
  it("does not call a table with exactly the cap truncated when the total matches", async () => {
    const rows = Array.from({ length: MAX_ROWS_PER_TABLE }, (_, i) => ({ i }));
    const out = await buildDataExport(fakeAdmin({ tasks: { rows, total: MAX_ROWS_PER_TABLE } }), { id: "u" });
    expect(out.manifest.find((x) => x.table === "tasks")?.truncated).toBe(false);
  });
  it("still exports a table whose ordering column does not exist", async () => {
    const out = await buildDataExport(fakeAdmin({ tasks: { rows: [{ id: 1 }], badOrder: true } }), { id: "u" });
    expect(out.tables.tasks).toEqual([{ id: 1 }]);
    expect(out.manifest.find((x) => x.table === "tasks")?.status).toBe("exported");
  });
});

describe("completeness against the schema", () => {
  // Every table in the migrations that stores a user_id must be exported or deliberately excluded with a reason.
  const dir = path.resolve("supabase/migrations");
  const tables = new Map<string, Set<string>>();
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql"))) {
    const s = readFileSync(path.join(dir, f), "utf8");
    for (const m of s.matchAll(/create table (?:if not exists )?(?:public\.)?"?(\w+)"?\s*\(([\s\S]*?)\n\);/gi)) {
      const cols = tables.get(m[1]) ?? new Set<string>();
      for (const c of m[2].matchAll(/^\s*"?(\w+)"?\s+[a-z]/gim)) cols.add(c[1]);
      tables.set(m[1], cols);
    }
    for (const m of s.matchAll(/alter table (?:if exists )?(?:public\.)?"?(\w+)"?\s+add column (?:if not exists )?"?(\w+)"?/gi)) {
      const cols = tables.get(m[1]) ?? new Set<string>();
      cols.add(m[2]);
      tables.set(m[1], cols);
    }
  }
  const known = new Set([...EXPORT_CATEGORIES.map((c) => c.table), ...EXCLUDED_TABLES.map((e) => e.table)]);
  it("has no user-owned table missing from both lists (add new tables to dataExport.ts)", () => {
    const missing = [...tables.entries()].filter(([t, cols]) => cols.has("user_id") && !known.has(t)).map(([t]) => t);
    expect(missing).toEqual([]);
  });
  it("only lists tables that exist in the migrations or are known live-only tables", () => {
    const live = new Set<string>(LIVE_ONLY_TABLES);
    const unknown = EXPORT_CATEGORIES.map((c) => c.table).filter((t) => !tables.has(t) && !live.has(t));
    expect(unknown).toEqual([]);
  });
  it("uses the owner column the migrations define", () => {
    const live = new Set<string>(LIVE_ONLY_TABLES); // base tables predate the migrations, so their columns are only partly visible here
    const wrong = EXPORT_CATEGORIES.filter((c) => !live.has(c.table) && tables.has(c.table) && c.table !== "profiles" && !tables.get(c.table)!.has(c.ownerCol)).map((c) => c.table);
    expect(wrong).toEqual([]);
  });
  it("gives every exclusion a reason and never exports an excluded table", () => {
    for (const e of EXCLUDED_TABLES) { expect(e.reason.length).toBeGreaterThan(10); expect(EXPORT_CATEGORIES.some((c) => c.table === e.table)).toBe(false); }
  });
  it("describes the export without reading data", () => {
    const d = describeExport();
    expect(d.categories.length).toBe(EXPORT_CATEGORIES.length);
    expect(d.categories.find((c) => c.table === "signal_events")?.third_party).toBe(true);
  });
});
