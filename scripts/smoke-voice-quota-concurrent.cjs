// Native PostgreSQL concurrency smoke. This script owns its disposable loopback
// cluster and cannot target an existing database. Supply trusted local packages.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const net = require("node:net");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");

const pgHome = process.env.VOICE_TEST_PG_HOME;
const driver = process.env.VOICE_TEST_PG_CLIENT_PATH;
assert.ok(pgHome && path.isAbsolute(pgHome), "Set the absolute VOICE_TEST_PG_HOME (contains bin and lib).");
assert.ok(driver && path.isAbsolute(driver), "Set the absolute VOICE_TEST_PG_CLIENT_PATH.");
const { Client } = require(driver);
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "buildmind-voice-pg-"));
const data = path.join(scratch, "data");
const password = crypto.randomBytes(24).toString("hex");
const passwordFile = path.join(scratch, "password");
const log = path.join(scratch, "postgres.log");
const childEnv = { ...process.env, LD_LIBRARY_PATH: path.join(pgHome, "lib") };
const cleanup = [];
let started = false;
function command(name, args) {
  const result = spawnSync(path.join(pgHome, "bin", name), args, {
    env: childEnv, encoding: "utf8", timeout: 20_000,
  });
  if (result.status !== 0) throw new Error(`${name} failed: ${result.error?.message ?? result.stderr ?? result.stdout}`);
}
async function unusedPort() {
  const server = net.createServer();
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close((error) => error ? reject(error) : resolve(port));
    });
  });
}
const uid = (index) => `10000000-0000-4000-8000-${String(index).padStart(12,"0")}`;
const op = (index) => `20000000-0000-4000-8000-${String(index).padStart(12,"0")}`;
(async () => {
  try {
    const port = await unusedPort();
    fs.writeFileSync(passwordFile, password + "\n", { mode: 0o600, flag: "wx" });
    command("initdb", ["-D", data, "--no-locale", "--encoding=UTF8", "--auth=scram-sha-256", `--pwfile=${passwordFile}`]);
    fs.unlinkSync(passwordFile);
    command("pg_ctl", ["-D", data, "-l", log, "-o", `-h 127.0.0.1 -k '' -p ${port}`, "-w", "start"]);
    started = true;
    const connect = async (role) => {
      const client = new Client({ host: "127.0.0.1", port, user: os.userInfo().username, database: "postgres", password });
      cleanup.push(client);
      await client.connect();
      if (role) await client.query("set role service_role");
      return client;
    };
    const owner = await connect();
    const instance = (await owner.query("select current_setting('data_directory') as dir")).rows[0];
    assert.equal(instance.dir, data);
    await owner.query("create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create table auth.users (id uuid primary key)");
    await owner.query(fs.readFileSync(path.join(__dirname,"../supabase/migrations/20261211180000_voice_reflection_pilot_quota.sql"),"utf8"));
    for (let i = 0; i < 20; ++i) await owner.query("insert into auth.users values ($1)", [uid(i)]);
    const workers = await Promise.all(Array.from({ length: 20 }, () => connect(true)));
    const pids = await Promise.all(workers.map(client => client.query("select pg_backend_pid() as pid")));
    assert.equal(new Set(pids.map(q => q.rows[0].pid)).size, 20);
    const reserve = (client, founder, attempt) => client.query(
      "select public.reserve_voice_reflection_pilot($1::uuid,$2::uuid,$3::integer) as ok",
      [uid(founder), op(attempt), 1000],
    ).then(q => q.rows[0].ok);
    const count = async () => (await owner.query("select count(*)::integer as n from public.voice_reflection_pilot_attempts")).rows[0].n;
    const checks = [];
    for (const [test, founder, attempt, cap] of [
      ["global", index => index, index => index, 10],
      ["single_owner", () => 0, index => index, 3],
      ["duplicate_operation", () => 0, () => 0, 1],
    ]) {
      await owner.query("truncate public.voice_reflection_pilot_attempts");
      const approvals = await Promise.all(workers.map((worker, index) => reserve(worker, founder(index), attempt(index))));
      assert.equal(approvals.filter(Boolean).length, cap, test);
      assert.equal(await count(), cap, test);
      checks.push({ test, competingConnections: workers.length, admitted: cap, persisted: cap });
    }
    console.log(JSON.stringify({ postgres: (await owner.query("show server_version")).rows[0].server_version, checks }));
  } catch (error) {
    console.error("Concurrent voice quota smoke failed:", error);
    process.exitCode = 1;
  } finally {
    await Promise.allSettled(cleanup.map(client => client.end()));
    if (started) {
      try { command("pg_ctl", ["-D", data, "-m", "immediate", "-w", "stop"]); } catch (error) {
        console.error("Unable to stop the disposable cluster:", error);
        process.exitCode = 1;
        return; // Don't remove files from a still-running process.
      }
    }
    fs.rmSync(scratch, { recursive: true, force: true });
  }
})();
