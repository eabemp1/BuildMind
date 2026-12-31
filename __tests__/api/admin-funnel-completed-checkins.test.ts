import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const state = vi.hoisted(() => ({
  receiptError: false,
  query: [] as Array<[string, string, unknown]>,
  users: ["partial-user", "completed-user"],
  signedUp: "2026-12-08T08:00:00Z",
  checkedIn: "2026-12-09T09:00:00Z",
}));
vi.mock("@/app/api/ai/_planCheck", () => ({ getRouteUser: async () => ({ userId: "admin" }) }));
vi.mock("@/lib/server/adminAuth", () => ({ isAdminUser: async () => true }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    auth: { admin: { listUsers: async () => ({
      data: { total: state.users.length, users: state.users.map((id) => ({ id, email: `${id}@example.com`, created_at: state.signedUp })) },
      error: null,
    }) } },
    from: (table: string) => {
      const eq = new Map<string, unknown>();
      const q = {
        select: () => q,
        eq: (key: string, value: unknown) => { eq.set(key, value); state.query.push([table, key, value]); return q; },
        in: (key: string, value: unknown) => { state.query.push([table, key, value]); return q; },
        is: () => q,
        gte: () => q,
        order: () => q,
        range: async () => {
          const got=await getRows();
          return {...got,count:got.data?.length ?? null,data:got.data?.map((r:any,i:number)=>({...r,id:i+1,operation_id:String(i+1)}))??null};
        },
      };
      async function getRows() {
          if (table === "today_checkin_receipts") {
            if (state.receiptError) return { data: null, error: { message: "unavailable" } };
            return {
              data: [
                { user_id: state.users[0], created_at: state.checkedIn, outcome: "partial" },
                { user_id: state.users[0], created_at: state.checkedIn, outcome: "learned" },
                { user_id: state.users[1], created_at: state.checkedIn, outcome: "completed" },
                { user_id: state.users[1], created_at: state.checkedIn, outcome: "completed" },
              ].filter(r => !eq.has("outcome") || r.outcome === eq.get("outcome")),
              error: null,
            };
          }
          if (table === "activity_log") return {
            data: [{ user_id: state.users[0], event_type: "task_completed", occurred_at: state.checkedIn }], error: null,
          };
          if (table === "funnel_events" && !eq.has("step")) return {
            data: state.users.map((id, i) => ({ session_id: id, meta: { source: i === 0 ? "linkedin" : "youtube" }, created_at: state.signedUp })),
            error: null,
          };
          if (table === "funnel_events" && eq.get("step") === "signup") return {
            data: state.users.map((user_id, i) => ({ user_id, meta: { source: i === 0 ? "linkedin" : "youtube" }, created_at: state.signedUp })),
            error: null,
          };
          return { data: [], error: null };
      }
      return q;
    },
  }),
}));

import { GET } from "@/app/api/admin/funnel/route";
beforeEach(() => {
  state.receiptError = false;
  state.query.length = 0;
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-17T10:00:00Z"));
});
afterEach(() => vi.useRealTimers());

it("reads explicit persisted completion once per account and ignores generic activity for the completion column", async () => {
  const res = await GET(new Request("https://example.com/api/admin/funnel?days=30"));
  expect(res.status).toBe(200);
  const data = await res.json();
  expect(state.query).toContainEqual(["today_checkin_receipts", "outcome", "completed"]);
  expect(state.query).toContainEqual(["funnel_events", "step", ["landing_view", "teardown_view", "action_preview_view"]]);
  expect(data.report.total).toMatchObject({ signups: 2, firstAction: 1 });
  expect(data.report.bySource).toEqual([
    expect.objectContaining({ source: "linkedin", firstAction: 0 }),
    expect.objectContaining({ source: "youtube", firstAction: 1 }),
  ]);
});

it("keeps visitor, signup and return metrics while marking only the unavailable check-in count unknown", async () => {
  state.receiptError = true;
  const res = await GET(new Request("https://example.com/api/admin/funnel?days=30"));
  expect(res.status).toBe(200);
  const data = await res.json();
  expect(data.report.total).toMatchObject({ visitors: 2, signups: 2, firstAction: null, returnEligible: 2, returned: 1 });
  expect(data.report.bySource).toEqual([
    expect.objectContaining({ source: "linkedin", visitors: 1, signups: 1, firstAction: null, returned: 1 }),
    expect.objectContaining({ source: "youtube", visitors: 1, signups: 1, firstAction: null, returned: 0 }),
  ]);
  expect(data.report.diagnosis).not.toMatch(/first-use|first check-in/i);
});
