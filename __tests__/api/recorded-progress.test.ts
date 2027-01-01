import { beforeEach, describe, expect, it, vi } from "vitest";
import { recordedCheckins, recordedReflections, suggestedRecordedStep, RECORDED_PROGRESS_LIMIT } from "@/lib/recordedProgress";
import { GET } from "@/app/api/progress/recorded/route";

const mocks = vi.hoisted(() => ({ getUser: vi.fn(), admin: vi.fn() }));
vi.mock("@/app/api/ai/_planCheck", () => ({ getRouteUser: mocks.getUser }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.admin }));

const project = "11111111-1111-4111-8111-111111111111";
const reflection = "22222222-2222-4222-8222-222222222222";
const owner = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const peer = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const date = "2026-12-31";
const todayRequest = (id = project, expected = owner, day = date) => new Request(`https://example.invalid/api/progress/recorded?projectId=${id}&expectedOwner=${expected}&dayKey=${day}`);
const request = (id = project) => new Request(`https://example.invalid/api/progress/recorded?projectId=${id}`);
const savedCheckin = { created_at: "2026-12-31T14:00:00Z", day_key: date, task_title: "Interview one customer", outcome: "completed", operation_id: "internal", score_result: { confidential: true } };
const savedReflection = { created_at: "2026-12-31T09:00:00Z", id: reflection, day_key: date, outcome: "blocked", today_action: "Test onboarding", blocker: "Could not reach a customer" };

type Result = { data: unknown; error: unknown };
function query(result: Result) {
  const q = {
    select: vi.fn(), eq: vi.fn(), not: vi.fn(), order: vi.fn(), limit: vi.fn(),
    maybeSingle: vi.fn().mockResolvedValue(result),
    then: (resolve: (result: Result) => unknown, reject: (err: unknown) => unknown) =>
      Promise.resolve(result).then(resolve, reject),
  };
  for (const key of ["select", "eq", "not", "order", "limit"] as const) q[key].mockReturnValue(q);
  return q;
}

function setup(overrides: Partial<Record<string, Result>> = {}) {
  const defaults: Record<string, Result> = {
    projects: { data: { id: project }, error: null },
    today_checkin_receipts: { data: [savedCheckin], error: null },
    reflections: { data: [savedReflection], error: null },
    ...overrides,
  };
  const queries = Object.fromEntries(Object.entries(defaults).map(([key, value]) => [key, query(value)]));
  const from = vi.fn((table: string) => queries[table]);
  mocks.admin.mockReturnValue({ from });
  return { from, queries };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getUser.mockResolvedValue({ userId: owner });
});

describe("recorded progress API", () => {
  it("requires authentication and an exact valid project", async () => {
    mocks.getUser.mockResolvedValueOnce(null);
    const { from } = setup();
    expect((await GET(request())).status).toBe(401);
    expect((await GET(request("all"))).status).toBe(400);
    expect(from).not.toHaveBeenCalled();
    expect(mocks.admin).not.toHaveBeenCalled();
  });

  it("does not look up records for an unowned or unknown project", async () => {
    const { from, queries } = setup({ projects: { data: null, error: null } });
    expect((await GET(request())).status).toBe(404);
    expect(queries.projects.eq).toHaveBeenCalledWith("id", project);
    expect(queries.projects.eq).toHaveBeenCalledWith("user_id", owner);
    expect(from.mock.calls).toEqual([["projects"]]);
  });

  it("scopes and bounds both reads and does not expose private receipt payloads", async () => {
    const { queries } = setup();
    const result = await GET(request());
    expect(result.status).toBe(200);
    expect(result.headers.get("Cache-Control")).toBe("private, no-store");
    for (const q of [queries.today_checkin_receipts, queries.reflections]) {
      expect(q.eq).toHaveBeenCalledWith("user_id", owner);
      expect(q.eq).toHaveBeenCalledWith("project_id", project);
      expect(q.limit).toHaveBeenCalledWith(RECORDED_PROGRESS_LIMIT);
    }
    expect(queries.today_checkin_receipts.not).toHaveBeenCalledWith("score_result", "is", null);
    const body = await result.json();
    expect(body.checkins[0]).toMatchObject({ title: savedCheckin.task_title, label: "Reported complete", day: date });
    expect(body.reflections[0]).toMatchObject({ id: reflection, label: "Blocker recorded", note: { text: savedReflection.blocker } });
    expect(JSON.stringify(body)).not.toContain("operation_id");
    expect(JSON.stringify(body)).not.toContain("score_result");
    expect(JSON.stringify(body)).not.toContain("confidential");
    expect(body).not.toHaveProperty("totalCompleted");
  });

  it("exact-day Today mode rejects stale account, malformed scope and foreign project before receipt reads", async () => {
    const {from}=setup();
    expect((await GET(todayRequest(project,peer))).status).toBe(409);
    expect((await GET(todayRequest(project,owner,"2027-02-30"))).status).toBe(400);
    expect((await GET(new Request(`https://example.invalid/api/progress/recorded?projectId=${project}&dayKey=${date}`))).status).toBe(400);
    expect(from).not.toHaveBeenCalled();
    const wrong=setup({projects:{data:null,error:null}});
    expect((await GET(todayRequest())).status).toBe(404);
    expect(wrong.from.mock.calls).toEqual([["projects"]]);
  });
  it("returns only exact selected project/local day reports and honest empty or failed verification",async()=>{
    const {queries}=setup();
    const response=await GET(todayRequest());expect(response.status).toBe(200);
    const data=await response.json();
    expect(data.scope).toEqual({ownerId:owner,projectId:project,dayKey:date});
    for(const q of [queries.today_checkin_receipts,queries.reflections]){
      expect(q.eq).toHaveBeenCalledWith("user_id",owner);expect(q.eq).toHaveBeenCalledWith("project_id",project);expect(q.eq).toHaveBeenCalledWith("day_key",date);
    }
    setup({today_checkin_receipts:{data:[{...savedCheckin,day_key:"2026-12-30"}],error:null}});
    expect((await GET(todayRequest())).status).toBe(503);
    setup({today_checkin_receipts:{data:[],error:null},reflections:{data:[],error:null}});
    expect(await (await GET(todayRequest())).json()).toEqual({scope:{ownerId:owner,projectId:project,dayKey:date},checkins:[],reflections:[]});
  });
  it("distinguishes empty data from a failed query", async () => {
    setup({ today_checkin_receipts: { data: [], error: null }, reflections: { data: [], error: null } });
    expect(await (await GET(request())).json()).toEqual({ checkins: [], reflections: [] });
    setup({ reflections: { data: null, error: { message: "DB unavailable" } } });
    const failed = await GET(request());
    expect(failed.status).toBe(503);
    expect(await failed.json()).not.toHaveProperty("checkins");
  });
});

describe("recorded progress shaping", () => {
  it("keeps blocked, partial, skipped and learned outcomes honest", () => {
    const rows = ["completed", "blocked", "partial", "skipped", "learned"].map(outcome => ({ ...savedCheckin, outcome }));
    expect(recordedCheckins(rows).map(row => row.label)).toEqual([
      "Reported complete", "Blocker recorded", "Reported partial progress", "Reported not completed", "Learning recorded",
    ]);
    expect(recordedCheckins([{ ...savedCheckin, outcome: "unknown" }])[0].label).toBe("Check-in recorded");
  });
  it("requires dated, nonempty actual records and caps the response", () => {
    expect(recordedCheckins([{ ...savedCheckin, task_title: "" }, { ...savedCheckin, day_key: "2026-02-30" }])).toEqual([]);
    expect(recordedCheckins(Array(20).fill(savedCheckin))).toHaveLength(RECORDED_PROGRESS_LIMIT);
    expect(recordedReflections([{ ...savedReflection, id: "bad" }, { ...savedReflection, day_key: null }])).toEqual([]);
    expect(recordedReflections([{ ...savedReflection, blocker: "", outcome: "completed" }])[0].note).toBeNull();
  });
});

it("prioritizes the later same-day report and does not guess when the time is unknown", () => {
  const checkins = recordedCheckins([savedCheckin]);
  const reflections = recordedReflections([savedReflection]);
  expect(checkins[0].recordedAt).toBe("2026-12-31T14:00:00.000Z");
  expect(reflections[0].recordedAt).toBe("2026-12-31T09:00:00.000Z");
  expect(suggestedRecordedStep({ checkins, reflections })).toBe(checkins[0].suggestedStep);
  expect(suggestedRecordedStep({ checkins: [{...checkins[0], recordedAt:null}], reflections })).toContain("Review the saved records");
  expect(suggestedRecordedStep({ checkins:[], reflections })).toBe(reflections[0].suggestedStep);
});
