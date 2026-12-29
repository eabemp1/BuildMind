import { beforeEach, expect, it, vi } from "vitest";
import { todayCheckInActionIdentity } from "@/lib/today/checkInIdentity";
const state = vi.hoisted(() => ({
  enabled: true,
  taskTitle: undefined as string | undefined,
  receipts: [] as Array<{ operation_id: string; user_id: string; project_id: string; day_key: string; task_title: string | null; outcome: string; action_identity?: string; binding_checked?: boolean; recommendation_id?: string | null; action_stage?: string | null }>,
  usage: vi.fn(async () => undefined),
  duplicate: null as null | { id: string },
  duplicateError: null as null | { message: string },
  inserted: { data: { id: "saved-reflection" }, error: null } as { data: null | { id?: string }; error: null | { message: string; code?: string } },
  mutations: [] as string[],
  inserts: [] as Record<string, unknown>[],
  learningUpdates: [] as Record<string, unknown>[],
  unscopedPointerReads: 0,
  byKey: null as null | { id: string },
  byKeyError: null as null | { message: string },
  keyLookupFilters: [] as unknown[][],
  /** Receipt probes see no row before the insert; a concurrent winner is visible only after the conflict. */
  raceOnly: false,
  insight: vi.fn(async () => null),
  fallbackSucceeds: false,
  swap: vi.fn(async (..._args: unknown[]) => undefined),
  pointer: null as null | string,
  shownRows: [] as Array<Record<string, string>>,
  shownError: null as null | { message: string },
  learningUpdateFilters: [] as unknown[][][],
}));
vi.mock("../../app/api/ai/_planCheck", () => ({ getRouteUser: async () => ({ userId: "authenticated-user", plan: "free" }) }));
vi.mock("../../app/api/ai/_utils", () => ({
  enforceAndTrackAIUsage: state.usage,
  hasAdminEnv: () => state.enabled,
  groqJSON: async () => ({ witnessed: "You wrote the page.", nextAction: "Show the page to someone." }),
}));
vi.mock("../../lib/testMode", () => ({ loadTestMode: async () => false, markTestRun: (note: string) => note }));
vi.mock("../../lib/founderMemory", () => ({ generateFounderInsight: () => state.insight() }));
vi.mock("../../lib/today/swapStore", () => ({ resolveSwap: (...args: unknown[]) => state.swap(...args) }));
vi.mock("../../lib/server/logger", () => ({ logError: vi.fn() }));
vi.mock("../../lib/server/milestoneSync", () => ({ syncMilestoneForTask: async () => undefined }));
vi.mock("../../lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      let insert = false;
      let keyLookup = false;
      const filters: unknown[][] = [];
      const query: Record<string, unknown> = {};
      for (const method of ["select", "eq", "gte", "order", "limit", "is", "not"]) query[method] = () => query;
      query.eq = (column: string, value: unknown) => { filters.push([column, value]); if (column === "idempotency_key") keyLookup = true; return query; };
      query.insert = (values: Record<string, unknown>) => { insert = true; state.mutations.push(`${table}:insert`); if (table === "reflections") state.inserts.push(values); return query; };
      query.update = (values: Record<string, unknown>) => { state.mutations.push(`${table}:update`); if (table === "reflexion_learning_log") { state.learningUpdates.push(values); state.learningUpdateFilters.push(filters); } return query; };
      query.upsert = () => { state.mutations.push(`${table}:upsert`); return query; };
      query.maybeSingle = async () => {
        if (table === "reflections") {
          if (insert) return state.fallbackSucceeds && state.inserts.length > 1
            ? { data: { id: "fallback-reflection" }, error: null } : state.inserted;
          if (keyLookup) { state.keyLookupFilters = filters; if (state.raceOnly && state.inserts.length === 0) return { data: null, error: null }; }
          return { data: keyLookup ? state.byKey : state.duplicate, error: keyLookup ? state.byKeyError : state.duplicateError };
        }
        if (table === "user_behavior_state" && filters.some(([k,v]) => k === "key" && v === "today_recommendation_id")) state.unscopedPointerReads++;
        if (table === "user_behavior_state" && state.pointer && filters.some(([k,v]) => k === "key" && v === "today_recommendation_id")) return { data: { value: state.pointer }, error: null };
        if (table === "today_checkin_receipts") return { data: state.receipts.find((r) => filters.every(([key, value]) => r[key as keyof typeof r] === value)) ?? null, error: null };
        // The founder owns this project, and this task belongs to it.
        if (table === "reflexion_learning_log" && (filters.some(([key, value]) => key === "outcome" && value === "pending") ||
          filters.some(([key]) => key === "action_shown"))) {
          return { data: { id: filters.find(([key]) => key === "id")?.[1], lifecycle_events: [] }, error: null };
        }
        if (table === "projects") return { data: { name: "Project A" }, error: null };
        if (table === "tasks") return { data: { id: "22222222-2222-4222-8222-222222222222", milestone_id: "m1", title: state.taskTitle }, error: null };
        if (table === "milestones") return { data: { project_id: "11111111-1111-4111-8111-111111111111" }, error: null };
        return { data: null, error: null };
      };
      // Force a downstream failure after task update, to prove a persisted row
      // stays acknowledged even when noncritical post-save work is unavailable.
      query.then = (resolve: (value: unknown) => void) => {
        if (table === "reflexion_learning_log" && filters.some(([key]) => key === "action_shown")) {
          return resolve({ data: state.shownRows.filter((row) => filters.every(([key, value]) => row[key as string] === value)), error: state.shownError });
        }
        return resolve({ data: null, error: null });
      };
      return query;
    },
    rpc: () => { throw new Error("post-save service unavailable"); },
  }),
}));
import { POST } from "../../app/api/ai/reflect-action/route";
const base = {
  outcome: "completed", note: "Wrote the landing page", confidence: 4,
  todayAction: "Write landing page", streak: 3,
  projectId: "11111111-1111-4111-8111-111111111111",
  taskId: "22222222-2222-4222-8222-222222222222",
};
const send = async (body: Record<string, unknown> = base) => {
  const res = await POST(new Request("https://example.com/api/ai/reflect-action", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  }));
  expect(res.status).toBe(200);
  return res.json();
};
beforeEach(() => {
  state.enabled = true;
  state.taskTitle = undefined;
  state.receipts = [];
  state.usage.mockClear();
  state.duplicate = null;
  state.duplicateError = null;
  state.inserted = { data: { id: "saved-reflection" }, error: null };
  state.mutations = [];
  state.inserts = [];
  state.learningUpdates = [];
  state.unscopedPointerReads = 0;
  state.byKey = null;
  state.byKeyError = null;
  state.keyLookupFilters = [];
  state.raceOnly = false;
  state.insight.mockClear();
  state.fallbackSucceeds = false;
  state.swap.mockClear();
  state.pointer = null;
  state.shownRows = [];
  state.shownError = null;
  state.learningUpdateFilters = [];
});
it("reports not saved when persistence is disabled", async () => {
  state.enabled = false;
  expect((await send()).data.notSaved).toBe(true);
  expect(state.mutations).toEqual([]);
});
it("reports not saved when no project was supplied", async () => {
  expect((await send({ ...base, projectId: undefined })).data.notSaved).toBe(true);
  expect(state.mutations).toEqual([]);
});
it("does not mutate task/progress or resolve swaps after reflection insert failure", async () => {
  state.inserted = { data: null, error: { message: "database unavailable" } };
  const body = await send();
  expect(body.data.notSaved).toBe(true);
  expect(body.data.reflectionId).toBeUndefined();
  expect(state.mutations).toEqual(["reflections:insert"]);
  expect(state.swap).not.toHaveBeenCalled();
  expect(state.insight).not.toHaveBeenCalled();
});
it("returns the saved duplicate ID without repeating progress side effects", async () => {
  state.duplicate = { id: "existing-reflection" };
  const body = await send();
  expect(body.data.notSaved).toBeUndefined();
  expect(body.data.reflectionId).toBe("existing-reflection");
  expect(state.mutations).toEqual([]);
  expect(state.swap).not.toHaveBeenCalled();
  expect(state.insight).not.toHaveBeenCalled();
});
it("acknowledges persisted reflection even if downstream side effects fail", async () => {
  const body = await send();
  expect(body.data.notSaved).toBeUndefined();
  expect(body.data.reflectionId).toBe("saved-reflection");
  expect(state.mutations).toContain("tasks:update");
});

it("does not retry an ambiguous keyed insert without its idempotency key", async () => {
  state.inserted = { data: null, error: { message: "connection lost after write" } };
  state.fallbackSucceeds = true;
  const body = await send({ ...base, idempotencyKey: "same-request-key" });
  expect(body.data.notSaved).toBe(true);
  expect(state.inserts).toHaveLength(1);
  expect(state.inserts[0].idempotency_key).toMatch(/^11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222:\d{4}-\d{2}-\d{2}:same-request-key$/); // scoped to project, task and day
  expect(state.mutations).toEqual(["reflections:insert"]);
});
it("preserves compatibility fallback only for confirmed missing idempotency column", async () => {
  state.inserted = { data: null, error: { code: "PGRST204", message: "Could not find the 'idempotency_key' column of 'reflections' in the schema cache" } };
  state.fallbackSucceeds = true;
  const body = await send({ ...base, idempotencyKey: "same-request-key" });
  expect(body.data.notSaved).toBeUndefined();
  expect(body.data.reflectionId).toBe("fallback-reflection");
  expect(state.inserts).toHaveLength(2);
  expect(state.inserts[1]).not.toHaveProperty("idempotency_key");
});
it("reuses a confirmed idempotency conflict without repeating side effects", async () => {
  state.raceOnly = true;
  state.inserted = { data: null, error: { code: "23505", message: "duplicate key" } };
  state.byKey = { id: "first-request-reflection" };
  const body = await send({ ...base, idempotencyKey: "same-request-key" });
  expect(body.data.notSaved).toBeUndefined();
  expect(body.data.reflectionId).toBe("first-request-reflection");
  expect(state.keyLookupFilters).toEqual([["user_id", "authenticated-user"], ["project_id", "11111111-1111-4111-8111-111111111111"], ["idempotency_key", expect.stringMatching(/:same-request-key$/)]]);
  expect(state.mutations).toEqual(["reflections:insert"]);
  expect(state.swap).not.toHaveBeenCalled();
  expect(state.insight).not.toHaveBeenCalled();
});
it("does not claim a conflict was saved when the existing row cannot be read", async () => {
  state.inserted = { data: null, error: { code: "23505", message: "duplicate key" } };
  const body = await send({ ...base, idempotencyKey: "same-request-key" });
  expect(body.data.notSaved).toBe(true);
  expect(state.mutations).toEqual(["reflections:insert"]);
  expect(state.swap).not.toHaveBeenCalled();
  expect(state.insight).not.toHaveBeenCalled();
});

it.each([
  { data: null, error: null },
  { data: {}, error: null },
  { data: { id: "" }, error: null },
  { data: { id: "unconfirmed" }, error: { message: "write not confirmed" } },
])("does not grant saved state for an unconfirmed insert result %j", async (result) => {
  state.inserted = result;
  const body = await send();
  expect(body.data.notSaved).toBe(true);
  expect(body.data.reflectionId).toBeUndefined();
  expect(state.mutations).toEqual(["reflections:insert"]);
  expect(state.swap).not.toHaveBeenCalled();
  expect(state.insight).not.toHaveBeenCalled();
});

it("does not treat a failed conflict lookup as confirmation even if data is present", async () => {
  state.raceOnly = true;
  state.inserted = { data: null, error: { code: "23505", message: "duplicate key" } };
  state.byKey = { id: "unconfirmed-existing" };
  state.byKeyError = { message: "lookup failed" };
  const body = await send({ ...base, idempotencyKey: "same-request-key" });
  expect(body.data.notSaved).toBe(true);
  expect(body.data.reflectionId).toBeUndefined();
  expect(state.mutations).toEqual(["reflections:insert"]);
  expect(state.swap).not.toHaveBeenCalled();
  expect(state.insight).not.toHaveBeenCalled();
});

it("does not accept an errored precheck row as saved and uses confirmed insert instead", async () => {
  state.duplicate = { id: "unconfirmed-duplicate" };
  state.duplicateError = { message: "precheck failed" };
  const body = await send();
  expect(body.data.notSaved).toBeUndefined();
  expect(body.data.reflectionId).toBe("saved-reflection");
  expect(state.inserts).toHaveLength(1);
});

it("uses an owned task title rather than client wording when checking unsent outreach", async () => {
  state.taskTitle = "Send 2 outreach messages";
  const result = await send({...base, todayAction: "Draft two messages", what_tried: "I drafted two messages.", what_happened: "I sent none."});
  expect(state.inserts[0]).toMatchObject({outcome:"partial", today_action:state.taskTitle});
  expect(result.data.outcomeAdjusted).toMatchObject({from:"completed",to:"partial"});
});

const receipt = {
  operation_id: "33333333-3333-4333-8333-333333333333", user_id: "authenticated-user",
  project_id: base.projectId, day_key: new Date().toISOString().slice(0, 10),
  task_title: "Publish the customer outreach post", outcome: "completed",
};

it("keeps the exact task loaded by an older tab even if newer same-day receipts exist", async () => {
  state.receipts = [
    { ...receipt, operation_id: "44444444-4444-4444-8444-444444444444", task_title: null },
    { ...receipt, operation_id: "55555555-5555-4555-8555-555555555555", task_title: "Draft a post" },
    receipt,
  ];
  await send({...base, taskId: undefined, checkinId: receipt.operation_id, dayKey: receipt.day_key, todayAction: "Draft a post", what_tried: "I drafted the post.", what_happened: "It is still unsent."});
  expect(state.inserts[0]).toMatchObject({outcome:"partial", today_action:receipt.task_title});
});

it.each(["foreign", "untitled", "other-day", "other-project"])("rejects a %s pin before usage or writes", async (kind) => {
  state.receipts = [{ ...receipt, ...(kind === "foreign" ? { user_id: "someone-else" } :
    kind === "untitled" ? { task_title: null } : kind === "other-day" ? { day_key: "2020-01-01" } : { project_id: "other-project" }) }];
  const res = await POST(new Request("https://example.com/api/ai/reflect-action", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({...base, taskId: undefined, checkinId: receipt.operation_id, dayKey: receipt.day_key}),
  }));
  expect(res.status).toBe(404);
  expect(state.usage).not.toHaveBeenCalled();
  expect(state.mutations).toEqual([]);
});

it("preserves unpinned client behavior rather than guessing a check-in", async () => {
  state.receipts = [receipt];
  await send({...base, taskId: undefined, todayAction: "Draft a post", what_tried: "I drafted the post.", what_happened: "It is still unsent."});
  expect(state.inserts[0]).toMatchObject({outcome:"completed", today_action:"Draft a post"});
});


const pinnedDay = new Date().toISOString().slice(0, 10);
const linkedRecommendation = "33333333-3333-4333-8333-333333333333";
const linkedCheckin = "44444444-4444-4444-8444-444444444444";

it("keeps a receipt-bound blocked recommendation partial and records the submitted blocker", async () => {
  state.receipts.push({
    operation_id: linkedCheckin, user_id: "authenticated-user", project_id: base.projectId,
    day_key: pinnedDay, task_title: base.todayAction, outcome: "blocked",
    action_identity: todayCheckInActionIdentity(base.todayAction, "MVP", linkedRecommendation, linkedRecommendation),
  });
  await send({ ...base, taskId: undefined, dayKey: pinnedDay, stage: "MVP", checkinId: linkedCheckin,
    outcome: "blocked", note: "I tried the directory.", blocker: "The contact page was inaccessible.",
    recommendationId: linkedRecommendation,
  });
  expect(state.learningUpdates).toContainEqual(expect.objectContaining({
    outcome: "partial", blocked_at: expect.any(String), blocked_reason: "The contact page was inaccessible.",
    lifecycle_events: [expect.objectContaining({ type: "blocked" })],
  }));
  expect(state.learningUpdates.some((patch) => patch.outcome === "overridden")).toBe(false);
});

it("does not trust a supplied recommendation ID without a matching check-in", async () => {
  const saved = await send({ ...base, outcome: "blocked", recommendationId: linkedRecommendation });
  expect(saved.data.reflectionId).toBe("saved-reflection");
  expect(state.learningUpdates).toEqual([]);
});

it("saves an unpinned reflection without consulting a user-wide prior recommendation", async () => {
  const result = await send({ ...base, taskId: undefined, outcome: "blocked", blocker: "The contact page was inaccessible.", what_tried: "I wrote one draft yesterday." });
  expect(result.data.reflectionId).toBe("saved-reflection");
  expect(state.unscopedPointerReads).toBe(0);
});

const replacement = "55555555-5555-4555-8555-555555555555";
const shownRow = (id: string, over: Record<string, string> = {}) =>
  ({ id, user_id: "authenticated-user", project_id: base.projectId, action_shown: base.todayAction, ...over });
const reflectPinned = async () => {
  state.receipts.push({
    operation_id: linkedCheckin, user_id: "authenticated-user", project_id: base.projectId,
    day_key: pinnedDay, task_title: base.todayAction, outcome: "blocked",
    action_identity: todayCheckInActionIdentity(base.todayAction, "MVP", linkedRecommendation, linkedRecommendation),
  });
  // Matches the Reflect page: a check-in ID is sent, a recommendation ID is not.
  return send({ ...base, taskId: undefined, dayKey: pinnedDay, stage: "MVP", checkinId: linkedCheckin,
    outcome: "blocked", blocker: "The contact page was inaccessible." });
};
const creditedIds = () => state.learningUpdateFilters.flatMap((filters) =>
  filters.filter(([key]) => key === "id").map(([, id]) => id));

it.each([["was overwritten by a later check-in", replacement], ["has not been written", null]])(
  "credits the checked-in decision when the user-wide pointer %s", async (_label, pointer) => {
    state.pointer = pointer;
    state.shownRows = [shownRow(replacement), shownRow(linkedRecommendation)];
    await reflectPinned();
    expect(creditedIds().length).toBeGreaterThan(0);
    expect(new Set(creditedIds())).toEqual(new Set([linkedRecommendation]));
  });

it.each([
  ["only a same-worded replacement exists", [shownRow(replacement)]],
  ["the row belongs to another owner", [shownRow(linkedRecommendation, { user_id: "someone-else" })]],
  ["the row belongs to another project", [shownRow(linkedRecommendation, { project_id: "other-project" })]],
])("credits nothing when %s", async (_label, rows) => {
  state.pointer = replacement;
  state.shownRows = rows;
  const saved = await reflectPinned();
  expect(saved.data.reflectionId).toBe("saved-reflection");
  expect(state.learningUpdates).toEqual([]);
});

it("saves the reflection but credits nothing when the receipt lookup fails", async () => {
  state.shownRows = [shownRow(linkedRecommendation)];
  state.shownError = { message: "lookup failed" };
  const saved = await reflectPinned();
  expect(saved.data.reflectionId).toBe("saved-reflection");
  expect(state.learningUpdates).toEqual([]);
});


it("does not recover a row for a new receipt whose transaction declined binding", async () => {
  state.pointer = linkedRecommendation;
  state.shownRows = [shownRow(linkedRecommendation)];
  state.receipts.push({operation_id:linkedCheckin,user_id:"authenticated-user",project_id:base.projectId,day_key:pinnedDay,task_title:base.todayAction,outcome:"blocked",action_identity:todayCheckInActionIdentity(base.todayAction,"MVP",linkedRecommendation,linkedRecommendation),binding_checked:true,recommendation_id:null,action_stage:null});
  await send({...base,taskId:undefined,dayKey:pinnedDay,stage:"MVP",checkinId:linkedCheckin,outcome:"blocked",blocker:"Blocked"});
  expect(state.learningUpdates).toEqual([]);
  expect(state.unscopedPointerReads).toBe(0);
});
it("uses only the bound recommendation and recorded stage after the project changes", async () => {
  state.pointer = replacement;
  state.receipts.push({operation_id:linkedCheckin,user_id:"authenticated-user",project_id:base.projectId,day_key:pinnedDay,task_title:base.todayAction,outcome:"blocked",action_identity:todayCheckInActionIdentity(base.todayAction,"MVP",linkedRecommendation,linkedRecommendation),binding_checked:true,recommendation_id:linkedRecommendation,action_stage:"MVP"});
  await send({...base,taskId:undefined,dayKey:pinnedDay,stage:"Growth",checkinId:linkedCheckin,outcome:"blocked",blocker:"Blocked",recommendationId:replacement});
  expect(new Set(creditedIds())).toEqual(new Set([linkedRecommendation]));
  expect(state.unscopedPointerReads).toBe(0);
});
