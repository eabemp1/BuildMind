// Offline only: run against an explicitly supplied installed PGlite module, never a remote database.
// PGLITE_PATH=/absolute/path/to/@electric-sql/pglite node scripts/smoke-work-evidence-atomic.cjs
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { PGlite } = require(process.env.PGLITE_PATH);
const migrations = path.join(__dirname, "..", "supabase", "migrations");
const sql = (f) => readFileSync(path.join(migrations, f), "utf8");
const owner = "11111111-1111-4111-8111-111111111111";
const other = "99999999-9999-4999-8999-999999999999";
const project = "22222222-2222-4222-8222-222222222222";
const project2 = "88888888-8888-4888-8888-888888888888";
const exp = "33333333-3333-4333-8333-333333333333";
const ev = "44444444-4444-4444-8444-444444444444";
const w1 = "55555555-5555-4555-8555-555555555555";
const w2 = "66666666-6666-4666-8666-666666666666";
const w3 = "77777777-7777-4777-8777-777777777777";
const action = "Ask two shops to try a paper queue.";
const measure = "Record how many agree.";
const review = { kind: "conversation", status: "founder_report", note: "PRIVATE note", source: "PRIVATE source", source_date: "2026-12-10" };
const rev = "a".repeat(64);

async function main() {
  const db = new PGlite();
  let checks = 0;
  try {
    await db.exec("create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create table auth.users(id uuid primary key); create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$; create table public.projects(id uuid primary key, user_id uuid not null);");
    await db.exec(sql("20261101010000_work_items.sql"));
    await db.exec(sql("20261116000000_customer_experiments.sql"));
    await db.exec(sql("20261117000000_experiment_loop.sql"));
    await db.exec(sql("20261211120000_work_evidence_atomic.sql"));
    await db.exec("grant usage on schema auth to service_role; grant select, update on projects, customer_experiments, experiment_evidence to service_role; grant select, insert on work_items to service_role");
    await db.query("insert into auth.users values ($1), ($2)", [owner, other]);
    await db.query("insert into projects values ($1, $2), ($3, $2)", [project, owner, project2]);
    await db.query("insert into customer_experiments (id,user_id,project_id,goal) values ($1,$2,$3,'Test an offer')", [exp, owner, project]);
    await db.query("insert into experiment_evidence (id,experiment_id,user_id,kind,status,note,source,source_date) values ($1,$2,$3,$4,$5,$6,$7,$8)", [ev,exp,owner,review.kind,review.status,review.note,review.source,review.source_date]);
    const args = [owner, project, exp, ev, w1, true, rev, action, measure, JSON.stringify(review)];
    const call = async (over = {}) => {
      const values = args.map((v,i) => Object.hasOwn(over,i) ? over[i] : v);
      const result = await db.query("select public.save_work_from_evidence_atomic($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb) as receipt", values);
      return result.rows[0].receipt;
    };
    await db.exec("set role authenticated");
    await assert.rejects(() => call(), /permission denied/); checks++;
    await db.exec("set role service_role");
    assert.equal(await call({5:false}), "invalid"); checks++;
    assert.equal(await call({0:other}), "not_found"); checks++;
    assert.equal(await call({1:project2}), "not_found"); checks++;
    assert.equal(await call({9:null}), "changed"); checks++;

    await db.query("update experiment_evidence set note='changed', synthetic=false where id=$1", [ev]);
    assert.equal(await call(), "changed"); checks++;
    assert.equal((await db.query("select count(*)::int n from work_items")).rows[0].n, 0); checks++;
    await db.query("update experiment_evidence set note=$2, synthetic=true where id=$1", [ev,review.note]);
    assert.equal(await call(), "ineligible"); checks++;
    await db.query("update experiment_evidence set synthetic=false where id=$1", [ev]);
    await db.exec("begin");
    assert.equal(await call(), "created"); checks++;
    const held = (await db.query(
      "select relation::regclass::text name from pg_locks where pid=pg_backend_pid() and mode='RowShareLock' and granted order by name"
    )).rows.map(row=>row.name);
    for (const table of ["projects","customer_experiments","experiment_evidence"]) assert.ok(held.includes(table), table+" has no held lock");
    assert.ok((await db.query("select count(*)::int n from pg_locks where pid=pg_backend_pid() and locktype='advisory' and granted")).rows[0].n > 0); checks++;
    await db.exec("commit");
    const draft = (await db.query("select kind,status,project_id,inputs,payload from work_items where id=$1",[w1])).rows[0];
    assert.equal(draft.kind, "evidence_test");
    assert.equal(draft.status, "draft");
    assert.equal(draft.project_id, project);
    assert.ok(JSON.stringify(draft).includes(action));
    assert.ok(!JSON.stringify(draft).includes("PRIVATE")); checks++;
    assert.equal(await call({7:action+" later"}), "conflict"); checks++;
    await db.exec("reset role");
    await db.query("delete from experiment_evidence where id=$1",[ev]);
    await db.exec("set role service_role");
    assert.equal(await call({9:null}), "replayed"); checks++;
    assert.equal(await call({4:w2,9:null}), "not_found"); checks++;
    assert.equal(await call({4:w3}), "not_found"); checks++;
    assert.deepEqual((await db.query("select kind,status,project_id,inputs,payload from work_items where id=$1",[w1])).rows[0], draft); checks++;
    assert.equal((await db.query("select count(*)::int n from work_items")).rows[0].n, 1); checks++;
    console.log(`PGlite engine: ${checks} checks passed (serialized commit orders, not concurrent connections)`);
  } finally { await db.close(); }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
