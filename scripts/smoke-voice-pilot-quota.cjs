// Scratch PGlite only. Does not use linked or hosted database credentials.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { PGlite } = require(process.env.PGLITE_PATH);
(async () => {
  const db = new PGlite();
  try {
    await db.exec("create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create table auth.users (id uuid primary key)");
    await db.exec(fs.readFileSync(path.join(__dirname, "../supabase/migrations/20261211180000_voice_reflection_pilot_quota.sql"), "utf8"));
    const owner = (index) => `10000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
    for (let i = 1; i <= 11; i++) await db.query("insert into auth.users (id) values ($1)", [owner(i)]);
    const op = (index) => `20000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
    const reserve = async (founder, id, duration = 30_000) => (await db.query(
      "select public.reserve_voice_reflection_pilot($1::uuid,$2::uuid,$3::integer) as ok", [owner(founder), op(id), duration],
    )).rows[0].ok;
    await db.exec("set role authenticated");
    await assert.rejects(() => reserve(1, 1), /permission denied/);
    await assert.rejects(() => db.query("select * from public.voice_reflection_pilot_attempts"), /permission denied/);
    await db.exec("set role service_role");
    assert.equal(await reserve(1, 100, 30001), false);
    assert.equal(await reserve(1, 1), true);
    assert.equal(await reserve(1, 1), false);
    assert.equal(await reserve(1, 2), true);
    assert.equal(await reserve(1, 3), true);
    assert.equal(await reserve(1, 4), false);
    for (let i = 4; i <= 10; i++) assert.equal(await reserve(i, i), true);
    assert.equal(await reserve(11, 11), false);
    const rows = (await db.query("select * from public.voice_reflection_pilot_attempts")).rows;
    assert.equal(rows.length, 10);
    assert.deepEqual(Object.keys(rows[0]).sort(), ["charged_day", "duration_ms", "operation_id", "user_id"]);
    await db.exec("reset role");
    await db.exec("update public.voice_reflection_pilot_attempts set charged_day = charged_day - 1");
    await db.exec("set role service_role");
    assert.equal(await reserve(1, 1), false, "same operation cannot rerun tomorrow");
    assert.equal(await reserve(1, 12), true, "new day accepts a different operation");
    await db.exec("reset role");
    await db.query("delete from auth.users where id=$1", [owner(1)]);
    assert.equal((await db.query("select user_id from public.voice_reflection_pilot_attempts where user_id=$1", [owner(1)])).rows.length, 0);
    console.log("Voice pilot quota scratch PostgreSQL checks passed (serialized, not concurrent).");
  } finally {
    await db.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
