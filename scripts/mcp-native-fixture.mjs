// Disposable native PostgreSQL only: creates a genuinely new, loopback-only
// cluster; never accepts a connection string or existing data directory.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, writeFile, rm, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes, randomInt } from "node:crypto";
import { Pool } from "pg";

export const issuerMigrations = [
  "20261229000000_chatgpt_mcp_grants.sql", "20261229001000_chatgpt_mcp_account_link.sql",
  "20261229002000_chatgpt_mcp_issuer_store.sql", "20261229003000_chatgpt_mcp_issuer_interactions.sql",
  "20261229004000_chatgpt_mcp_issuer_prune_bounded.sql",
  "20261229005000_mcp_shared_rate_limit_service_role.sql",
];
export const fixtureSchema = "CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY); CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;";
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

export async function nativeFixture() {
  assert.ok(process.env.PGBIN, "Set PGBIN to trusted local PostgreSQL binary directory (not a remote DB)");
  const bin = await realpath(process.env.PGBIN);
  const share = process.env.PGSHARE ? await realpath(process.env.PGSHARE) : null;
  const dir = await mkdtemp(join(tmpdir(), "bm-issuer-native-"));
  const data = join(dir, "db"), pw = join(dir, "pw");
  const port = randomInt(40000, 55000);
  const env = { PATH: process.env.PATH, HOME: dir, LANG: "C", LC_ALL: "C" };
  const password = randomBytes(32).toString("base64url");
  const command = (name, args) => execFileSync(join(bin, name), args, { env, stdio: ["ignore", "pipe", "pipe"], timeout: 45000 });
  let pool, started = false;
  try {
    await writeFile(pw, password + "\n", { mode: 0o600 });
    command("initdb", ["-D", data, "--locale=C", "--encoding=UTF8", "-U", "fixture_admin",
      "--auth-local=scram-sha-256", "--auth-host=scram-sha-256", "--pwfile=" + pw, ...(share ? ["-L", share] : [])]);
    await rm(pw);
    // The cloud sandbox may prohibit Unix sockets; bind only loopback with
    // fresh SCRAM credentials and no external service.
    command("pg_ctl", ["-D", data, "-l", join(dir, "server.log"), "-o",
      "-c listen_addresses=127.0.0.1 -c unix_socket_directories='' -c log_statement=none -c log_min_error_statement=panic -c log_parameter_max_length=0 -c log_parameter_max_length_on_error=0 -p " + port,
      "-w", "start"]);
    started = true;
    pool = new Pool({ host: "127.0.0.1", port, user: "fixture_admin", password, database: "postgres",
      max: 12, connectionTimeoutMillis: 3000, statement_timeout: 12000, idle_in_transaction_session_timeout: 12000,
      ssl: false, application_name: "buildmind-issuer-fixture" });
    const status = (await pool.query("SELECT version() AS version,current_database() AS db,inet_server_addr()::text AS server_addr")).rows[0];
    assert.equal(status.db, "postgres");
    assert.equal(status.server_addr, "127.0.0.1/32");
    assert.match(status.version, /^PostgreSQL (1[56789]|2[0-9])\./);
    console.log("Native fixture:", status.version.split(" on ")[0], "(loopback-only SCRAM, disposable cluster)");
    const used = new Set();
    async function queryAsRole(role, sql, args = []) {
      assert.ok(["service_role","anon","authenticated"].includes(role));
      const client = await pool.connect();
      try {
        used.add((await client.query("SELECT pg_backend_pid() AS pid")).rows[0].pid);
        await client.query("BEGIN");
        await client.query("SET LOCAL ROLE " + role);
        const result = await client.query(sql, args);
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally { client.release(); }
    }
    // The observer explicitly proves B is blocked by A on real independent
    // backends; a Promise.all of single-connection queries is NOT race proof.
    async function contention(first, second, { firstRole = "service_role", secondRole = "service_role" } = {}) {
      const a = await pool.connect(), b = await pool.connect(), observer = await pool.connect();
      let waiter;
      try {
        const ids = await Promise.all([a,b,observer].map(async c => (await c.query("SELECT pg_backend_pid() AS pid")).rows[0].pid));
        assert.equal(new Set(ids).size, 3);
        ids.forEach(id => used.add(id));
        await a.query("BEGIN"); await b.query("BEGIN");
        if (firstRole === "service_role") await a.query("SET LOCAL ROLE service_role");
        if (secondRole === "service_role") await b.query("SET LOCAL ROLE service_role");
        const one = await a.query(first.sql, first.args ?? []);
        waiter = b.query(second.sql, second.args ?? []).then(value=>({value}),error=>({error}));
        // Await the actual lock wait, not a guessed delay.
        let blocked = false;
        for (let i = 0; i < 120; i++) {
          const blockers = (await observer.query("SELECT pg_blocking_pids($1::integer) AS pids", [ids[1]])).rows[0].pids;
          if (blockers.includes(ids[0])) { blocked = true; break; }
          await delay(20);
        }
        assert.ok(blocked, "independent waiter must actually block on holder");
        await a.query("COMMIT");
        const two = await waiter;
        if(two.error) throw two.error;
        await b.query("COMMIT");
        return [one.rows[0]?.result, two.value.rows[0]?.result];
      } finally {
        await a.query("ROLLBACK").catch(() => {});
        if (waiter) await waiter.catch(() => {});
        await b.query("ROLLBACK").catch(() => {});
        a.release(); b.release(); observer.release();
      }
    }
    async function whileHeld(first, second) {
      const a=await pool.connect(), b=await pool.connect();
      try {
        await a.query("BEGIN"); await b.query("BEGIN");
        const ids=await Promise.all([a,b].map(async c=>(await c.query("SELECT pg_backend_pid() AS pid")).rows[0].pid));
        assert.notEqual(ids[0],ids[1]);
        ids.forEach(id=>used.add(id));
        await a.query(first.sql,first.args??[]);
        await b.query("SET LOCAL ROLE service_role");
        await b.query("SET LOCAL statement_timeout=1500");
        const result=await b.query(second.sql,second.args??[]);
        await b.query("COMMIT");
        await a.query("COMMIT");
        return result.rows[0]?.result;
      } finally {
        await a.query("ROLLBACK").catch(()=>{}); await b.query("ROLLBACK").catch(()=>{});
        a.release(); b.release();
      }
    }
    return {
      exec: sql => pool.query(sql), query: (sql, args) => pool.query(sql, args), queryAsRole,
      queryAsService: (sql,args) => queryAsRole("service_role",sql,args), contention, whileHeld,
      backendCount: () => used.size,
      async close() {
        await pool.end();
        if (started) { command("pg_ctl", ["-D", data, "-m", "immediate", "-w", "stop"]); started = false; }
        await rm(dir, { recursive: true, force: true });
      },
    };
  } catch {
    await pool?.end().catch(() => {});
    if (started) try { command("pg_ctl", ["-D", data, "-m", "immediate", "-w", "stop"]); } catch {}
    await rm(dir, { recursive: true, force: true });
    throw Error("Native disposable PostgreSQL fixture could not initialize");
  }
}
