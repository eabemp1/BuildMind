import { beforeEach, describe, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ user: true, admin: true, fail: false, read: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({
  auth: { getUser: async () => ({ data: { user: state.user ? { id: "synthetic-admin" } : null }, error: null }) },
}) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({
  from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { is_admin: state.admin } }) }) }) }),
}) }));
vi.mock("@/lib/server/growthMetrics", () => ({
  GROWTH_METRICS_UNAVAILABLE: "Growth metrics unavailable: source data could not be read completely.",
  getGrowthMetrics: async () => {
    state.read();
    if (state.fail) throw new Error("private database diagnostics");
    return { conversion: { activatedUsers: null, paidActivatedUsers: null }, acquisition: { registeredAccountsToday: 0, genuineNewUsersToday: null, firstVerifiedLivePayersThisWeek: null } };
  },
}));
import { GET } from "@/app/api/system/growth-metrics/route";

beforeEach(() => {
  state.user = true; state.admin = true; state.fail = false; state.read.mockClear();
});
describe("growth metrics API contract", () => {
  it("returns not-authorized responses without querying source metrics", async () => {
    state.user = false;
    expect((await GET()).status).toBe(401);
    state.user = true; state.admin = false;
    expect((await GET()).status).toBe(403);
    expect(state.read).not.toHaveBeenCalled();
  });
  it("returns 503 unavailable, not zeros or backend error details, on source failure", async () => {
    state.fail = true;
    const response = await GET();
    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body).toEqual({ ok: false, error: "Growth metrics unavailable: source data could not be read completely." });
    expect(body.data).toBeUndefined();
  });
  it("preserves the old nullable fields and distinguishes observed zero registrations from unknown targets", async () => {
    const response = await GET();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, data: { conversion: { activatedUsers: null, paidActivatedUsers: null }, acquisition: { registeredAccountsToday: 0, genuineNewUsersToday: null, firstVerifiedLivePayersThisWeek: null } } });
  });
});
