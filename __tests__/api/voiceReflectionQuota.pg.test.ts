// Run against disposable local PostgreSQL/WASM only:
// VOICE_TEST_PGLITE_PATH=/absolute/path/to/@electric-sql/pglite npx vitest run __tests__/api/voiceReflectionQuota.pg.test.ts
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { encodeVoiceWav } from "@/lib/voiceClipNormalize";
import { POST } from "@/app/api/reflections/voice/route";

const testAuth = vi.hoisted(() => ({ id: null as string | null }));
vi.mock("@/app/api/ai/_planCheck", () => ({
  getRouteUser: async () => testAuth.id ? { ok: true, userId: testAuth.id, plan: "free" } : null,
}));
const pglitePath = process.env.VOICE_TEST_PGLITE_PATH;
type Row = Record<string, unknown>;
type ScratchDb = {
  exec(sql: string): Promise<unknown>;
  query(sql: string, args?: unknown[]): Promise<{ rows: Row[] }>;
  close(): Promise<void>;
};
const stableId = (kind: number, n: number) => `${kind}0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const users = Array.from({ length: 11 }, (_, i) => stableId(1, i));
const project = (i: number) => stableId(2, i);
const checkin = (i: number) => stableId(3, i);
const operation = (i: number) => stableId(4, i);
const day = "2026-12-11";
const localDbOrigin = "http://127.0.0.1:8230";
const connect = pglitePath ? describe : describe.skip;

connect("voice-route SQL integration (local database, mocked HTTP and provider)", () => {
  let db: ScratchDb;
  let providerCalls: Array<{ reservations: number; bytes: number }> = [];
  let simulatedOutage = false;
  let sharedReservedAtProvider: number[] = [];
  beforeAll(async () => {
    const { PGlite } = createRequire(import.meta.url)(pglitePath!) as { PGlite: new () => ScratchDb };
    db = new PGlite();
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth; create table auth.users (id uuid primary key);
      create table public.today_checkin_receipts (
        user_id uuid not null, project_id uuid not null, operation_id uuid not null,
        day_key date not null, outcome text not null, task_title text
      );
      grant select on public.today_checkin_receipts to service_role;
    `);
    await db.exec(readFileSync(new URL("../../supabase/migrations/20261211180000_voice_reflection_pilot_quota.sql", import.meta.url), "utf8"));
    await db.exec(readFileSync(new URL("../../supabase/migrations/20261230140000_openai_budget_reservations.sql", import.meta.url), "utf8"));
    for (const [i, user] of users.entries()) {
      await db.query("insert into auth.users values ($1)", [user]);
      await db.query("insert into public.today_checkin_receipts values ($1,$2,$3,$4,'completed','Same wording')", [user, project(i), checkin(i), day]);
    }
    // Same founder, two projects with identical text. Operation UUID is distinct.
    await db.query("insert into public.today_checkin_receipts values ($1,$2,$3,$4,'completed','Same wording')", [users[0], project(50), checkin(50), day]);
  }, 20_000);
  afterAll(async () => { await db?.close(); });

  beforeEach(async () => {
    await db.exec("reset role; truncate public.voice_reflection_pilot_attempts, public.openai_monthly_budget; set role service_role");
    providerCalls = [];
    sharedReservedAtProvider = [];
    simulatedOutage = false;
    testAuth.id = users[0];
    vi.stubEnv("VOICE_REFLECTION_PILOT", "1");
    vi.stubEnv("VOICE_REFLECTION_PILOT_USERS", users.join(","));
    vi.stubEnv("VOICE_REFLECTION_OPENAI_KEY", "local-synthetic-voice-key");
    vi.stubEnv("VOICE_REFLECTION_USE_PRIMARY_KEY", "0");
    vi.stubEnv("OPENAI_API_KEY", "local-synthetic-primary-key");
    vi.stubEnv("OPENAI_FIRST", "on");
    vi.stubEnv("OPENAI_MONTHLY_BUDGET_CENTS", "1");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", localDbOrigin);
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "local-synthetic-service-key");
    // Keep the actual Supabase/PostgREST client serialization and provider adapter.
    // Only HTTP is replaced, and the actual quota migration executes as service_role.
    vi.stubGlobal("fetch", async (source: string | URL, init?: RequestInit) => {
      const url = new URL(source);
      if (url.origin === localDbOrigin && url.pathname === "/rest/v1/today_checkin_receipts") {
        const exact = ["user_id", "project_id", "day_key", "operation_id"].map(key => {
          const serialized = url.searchParams.get(key);
          expect(serialized).toMatch(/^eq\./);
          return serialized!.slice(3);
        });
        expect(url.searchParams.get("task_title")).toBe("not.is.null");
        expect(url.searchParams.get("outcome")).toBe("in.(completed,partial,blocked,learned)");
        const result = await db.query(`
          select operation_id from public.today_checkin_receipts
          where user_id=$1::uuid and project_id=$2::uuid and day_key=$3::date
            and operation_id=$4::uuid and task_title is not null
            and outcome in ('completed','partial','blocked','learned')
        `, exact);
        return Response.json(result.rows);
      }
      if (url.origin === localDbOrigin && url.pathname === "/rest/v1/rpc/reserve_voice_reflection_pilot") {
        expect(init?.method).toBe("POST");
        if (simulatedOutage) return Response.json({ code: "XX000", message: "fixture failure" }, { status: 500 });
        const { p_user, p_operation, p_duration } = JSON.parse(String(init?.body));
        const result = await db.query(`
          select public.reserve_voice_reflection_pilot($1::uuid,$2::uuid,$3::integer) as allowed
        `, [p_user, p_operation, p_duration]);
        return Response.json(result.rows[0].allowed);
      }
      if (url.origin === localDbOrigin && url.pathname === "/rest/v1/rpc/reserve_openai_monthly_budget") {
        expect(init?.method).toBe("POST");
        const {p_limit_micro_usd,p_amount_micro_usd} = JSON.parse(String(init?.body));
        const result = await db.query("select public.reserve_openai_monthly_budget($1::bigint,$2::bigint) as allowed", [p_limit_micro_usd,p_amount_micro_usd]);
        return Response.json(result.rows[0].allowed);
      }
      if (url.href === "https://api.openai.com/v1/audio/transcriptions") {
        if (process.env.VOICE_REFLECTION_USE_PRIMARY_KEY === "1") {
          expect(new Headers(init?.headers).get("authorization")).toBe("Bearer local-synthetic-primary-key");
          const budget = await db.query("select reserved_micro_usd::int as reserved from public.openai_monthly_budget");
          sharedReservedAtProvider.push(Number(budget.rows[0]?.reserved ?? 0));
        }
        const result = await db.query("select count(*)::int as count from public.voice_reflection_pilot_attempts");
        const body = init?.body as FormData;
        expect(body.get("model")).toBe("gpt-transcribe");
        expect(init?.method).toBe("POST");
        providerCalls.push({ reservations: Number(result.rows[0].count), bytes: (body.get("file") as Blob).size });
        return Response.json({ text: "A founder-approved synthetic transcript." });
      }
      throw new Error("Unexpected test HTTP destination");
    });
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

  const open = (projectId: string, checkinId: string, attemptId: string, date = day) =>
    POST(new Request("http://127.0.0.1/api/reflections/voice", {
      method: "POST", body: encodeVoiceWav(new Float32Array(160)),
      headers: { "Content-Type": "audio/wav", "X-Voice-Project": projectId, "X-Voice-Checkin": checkinId, "X-Voice-Day": date, "X-Voice-Attempt": attemptId },
    }));
  const rows = async () => (await db.query("select * from public.voice_reflection_pilot_attempts order by operation_id")).rows;

  it("persists first, returns only a transcript, and replay makes no second provider call", async () => {
    const first = await open(project(0), checkin(0), operation(0));
    expect(first.status).toBe(200);
    expect(first.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await first.json()).toEqual({ ok: true, transcript: "A founder-approved synthetic transcript." });
    expect((await open(project(0), checkin(0), operation(0))).status).toBe(429);
    expect(providerCalls).toEqual([{ reservations: 1, bytes: 364 }]);
    const stored = await rows();
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ user_id: users[0], operation_id: operation(0), duration_ms: 10 });
    expect(Object.keys(stored[0]).sort()).toEqual(["charged_day", "duration_ms", "operation_id", "user_id"]);
  });

  it("refuses signed-out, cross-founder, wrong-project, wrong-day and outage without spending quota", async () => {
    testAuth.id = null;
    expect((await open(project(0), checkin(0), operation(0))).status).toBe(404);
    testAuth.id = users[1];
    expect((await open(project(0), checkin(0), operation(1))).status).toBe(403);
    testAuth.id = users[0];
    expect((await open(project(50), checkin(0), operation(2))).status).toBe(403);
    expect((await open(project(0), checkin(0), operation(3), "2026-12-12")).status).toBe(403);
    simulatedOutage = true;
    expect((await open(project(0), checkin(0), operation(4))).status).toBe(503);
    expect(await rows()).toEqual([]);
    expect(providerCalls).toEqual([]);
  });

  it("keeps owner and total limits at three and ten, with no provider call for rejected attempts", async () => {
    for (let index = 0; index < 3; ++index) {
      expect((await open(project(0), checkin(0), operation(index))).status).toBe(200);
    }
    expect((await open(project(50), checkin(50), operation(3))).status).toBe(429);
    for (let index = 1; index <= 7; ++index) {
      testAuth.id = users[index];
      expect((await open(project(index), checkin(index), operation(10 + index))).status).toBe(200);
    }
    testAuth.id = users[8];
    expect((await open(project(8), checkin(8), operation(20))).status).toBe(429);
    expect((await rows()).length).toBe(10);
    expect(providerCalls.map(call => call.reservations)).toEqual([1,2,3,4,5,6,7,8,9,10]);
  });
  it("shared-key mode enforces both real SQL reservations and refuses replay, exhaustion and another founder", async () => {
    vi.stubEnv("VOICE_REFLECTION_PILOT_USERS", users[0]);
    vi.stubEnv("VOICE_REFLECTION_USE_PRIMARY_KEY", "1");
    vi.stubEnv("VOICE_REFLECTION_OPENAI_KEY", "");
    expect((await open(project(0), checkin(0), operation(0))).status).toBe(200);
    expect(sharedReservedAtProvider).toEqual([9000]);
    expect((await open(project(0), checkin(0), operation(0))).status).toBe(429);
    expect((await open(project(0), checkin(0), operation(1))).status).toBe(429);
    testAuth.id = users[1];
    expect((await open(project(1), checkin(1), operation(2))).status).toBe(404);
    expect(providerCalls).toHaveLength(1);
    expect((await db.query("select reserved_micro_usd::int as reserved from public.openai_monthly_budget")).rows).toEqual([{reserved:9000}]);
    // The denied monthly attempt consumes its voice quota conservatively, not provider spend.
    expect(await rows()).toHaveLength(2);
  });
});
