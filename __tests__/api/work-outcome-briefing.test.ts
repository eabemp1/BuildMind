/**
 * The on-demand Morning Briefing must never replace a newer Today action, and must save under the founder's own local day.
 * All providers are stubs; data is synthetic. Assertions are on what is PERSISTED (cache row, briefing row, write count),
 * not just on the HTTP status.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { FakeDb } from "../helpers/fakeAdmin";

const UID = "0b328401-d620-482e-87b6-a2ad032d0001";
const A = "aaaaaaaa-0000-4000-8000-0000000000a1";
const B = "bbbbbbbb-0000-4000-8000-0000000000b2";
const SAME_WORDS = "Message three founders about how they pick what to drop";
const NEWER = "Call two customers who stopped booking";

const h = vi.hoisted(() => ({ db: null as unknown, gen: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "0b328401-d620-482e-87b6-a2ad032d0001" } }, error: null }) } }) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.db }));
vi.mock("@/app/api/ai/_utils", () => ({ hasAdminEnv: () => true }));
vi.mock("@/app/api/ai/_usageGate", () => ({ gateAIUsage: async () => null }));
vi.mock("@/lib/server/plan", () => ({ getEffectivePlan: async () => "builder", getFreshPlanForUser: async () => "builder" }));
vi.mock("@/lib/testMode", async (original) => ({ ...await original<typeof import("@/lib/testMode")>(), loadTestMode: async () => false }));
vi.mock("@/lib/executionDebtGate", () => ({ checkExecutionDebtSuppression: async () => ({ suppressed: false }) }));
vi.mock("@/lib/learning", () => ({ recordActionShown: async () => undefined }));
vi.mock("@/lib/reflexion", () => ({ generateMorningBriefing: (...a: unknown[]) => h.gen(...a) }));

import { GET } from "@/app/api/morning-briefing/route";
import type { FakeDb as Db } from "../helpers/fakeAdmin";

const db = () => h.db as Db;
const NOW = new Date();
const UTC_DAY = NOW.toISOString().slice(0, 10);
const cacheRow = () => db().rows("user_behavior_state").find((r) => r.key === "today_action_cache");
const todayValue = (projectId: string, action: string, date = UTC_DAY) => ({ date, projectId, stage: "Idea", data: { action, time: "30 min" }, generatedAt: new Date().toISOString(), source: "today-action" });
const saveTodayAction = (projectId: string, action: string, date = UTC_DAY) => {
  const row = cacheRow();
  if (row) { row.value = todayValue(projectId, action, date); row.updated_at = new Date(Date.now() + 5).toISOString(); }
  else db().rows("user_behavior_state").push({ user_id: UID, key: "today_action_cache", value: todayValue(projectId, action, date), updated_at: new Date().toISOString() });
};
beforeEach(() => {
  h.gen.mockReset();
  h.gen.mockImplementation(async (ctx: { fixedAction?: string }) => ({ win: "", risk: "Nobody has said they would pay.", action: ctx.fixedAction ?? "Interview three people about their workarounds", gaps: [] }));
  h.db = new FakeDb({
    projects: [
      { id: A, user_id: UID, name: "Project A", startup_stage: "Idea", updated_at: new Date().toISOString() },
      { id: B, user_id: UID, name: "Project B", startup_stage: "Idea", updated_at: new Date(Date.now() - 60000).toISOString() },
    ],
    founder_context: [{ user_id: UID, current_stage: "Idea" }],
    morning_briefings: [],
    user_behavior_state: [],
  });
});
afterEach(() => { vi.useRealTimers(); });

import { loadWorkOutcomePrompt } from "@/lib/work/outcomeServer";
describe("Work evidence and normal Morning Briefing entry points (isolated)", () => {
  it.each([
    { mode: "scheduled", preserve: "none" },
    { mode: "on-open", preserve: "none" },
    { mode: "scheduled", preserve: "existing" },
    { mode: "scheduled", preserve: "race" },
    { mode: "scheduled", preserve: "outsider" },
  ])("$mode with $preserve", async ({mode, preserve}) => {
      const date = new Date("2026-12-16T07:00:00.000Z");
      const day = "2026-12-16";
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(date);
      vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Network disabled"); }));
      vi.stubEnv("WORK_OUTCOME_LINEAGE", "1");
      vi.stubEnv("WORK_OUTCOME_TODAY_CONTEXT", "1");
      vi.stubEnv("WORK_OUTCOME_PILOT_USERS", UID);
      vi.stubEnv("CRON_SECRET", "local-fixture-only");
      Object.assign(db().rows("founder_context")[0], { last_active: date.toISOString(), timezone_offset: 0 });
      Object.assign(db().rows("projects")[0], { updated_at: date.toISOString(), name: "Harbor Order Intake", description: "Booking forms for bakers", problem: "Custom orders miss key details" });
      db().rows("projects").splice(1);
      db().rows("user_behavior_state").push({ user_id: UID, key: "test_mode", value: { on: false } });
      db().rows("profiles").push({ id: UID, plan: "builder" });
      Object.assign(db(), { auth: { admin: { getUserById: async () => ({ data: { user: null }, error: null }) } } });
      const rpc = vi.spyOn(db(), "rpc").mockImplementation(async (name) => {
        if (name !== "list_work_outcomes_for_today") throw new Error("Unexpected mocked RPC: " + name);
        return { data: [{ kind: "pilot_agreed", day: "2026-12-15" }], error: null };
      });
      const eligible = await loadWorkOutcomePrompt(db() as never, UID, A);
      expect(eligible).toMatch(/pilot/i);
      expect(rpc).toHaveBeenCalledTimes(1);
      rpc.mockClear();
      if (preserve === "outsider") vi.stubEnv("WORK_OUTCOME_PILOT_USERS", B);
      if (preserve === "existing") saveTodayAction(A, NEWER, day);
      const next = "Write a two-step plan for the agreed bakery pilot.";
      const generic = "Interview three people about their workarounds";
      h.gen.mockImplementation(async (context) => {
        if (preserve === "race") saveTodayAction(A, NEWER, day);
        return { win: "", risk: "The pilot needs a clear scope.", action: context.fixedAction ?? (context.workOutcomeBlock?.includes("They agreed to an unpaid pilot") ? next : generic), gaps: [] };
      });
      const r = mode === "scheduled"
        ? await GET(new Request("http://localhost/api/morning-briefing", { headers: { authorization: "Bearer local-fixture-only" } }))
        : await GET(new Request(`http://localhost/api/morning-briefing?dayKey=${day}&projectId=${A}`));
      expect(r.status).toBe(200);
      const body = await r.json();
      if (mode === "scheduled") expect(body).toMatchObject({ generated: preserve === "race" ? 0 : 1, errors: [] });
      else expect(body.data?.action).toBe(next);
      expect(h.gen).toHaveBeenCalledTimes(1);
      if (preserve === "outsider") expect(h.gen.mock.calls[0][0].workOutcomeBlock).toBeUndefined();
      else expect(h.gen.mock.calls[0][0]).toHaveProperty("workOutcomeBlock", eligible);
      expect(rpc.mock.calls.filter(([name]) => name === "list_work_outcomes_for_today")).toHaveLength(preserve === "outsider" ? 0 : 1);
      const expected = preserve === "existing" || preserve === "race" ? NEWER : preserve === "outsider" ? generic : next;
      expect(cacheRow()?.value).toMatchObject({ projectId: A, date: day, data: { action: expected } });
      if (preserve === "race") expect(db().rows("morning_briefings")).toHaveLength(0);
      else expect(db().rows("morning_briefings")[0]?.action).toBe(expected);
    });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
});
