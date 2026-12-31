import { beforeEach, describe, expect, it, vi } from "vitest";

const mockFounderContext = vi.fn();
const mockSubscription = vi.fn();
const mockGetUserById = vi.fn();

vi.mock("../../lib/supabase/admin", () => ({
  createAdminClient: vi.fn(() => ({
    auth: {
      admin: {
        getUserById: (...a: unknown[]) => mockGetUserById(...a),
      },
    },
    from: (table: string) => ({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: () => {
        if (table === "founder_context") return mockFounderContext();
        if (table === "subscriptions") return mockSubscription();
        return Promise.resolve({ data: null, error: null });
      },
    }),
  })),
}));

import { getEffectivePlan, getFreshPlanForUser, getPlanContext } from "../../lib/server/plan";

describe("getEffectivePlan", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role";
    mockFounderContext.mockResolvedValue({ data: null, error: null });
    mockSubscription.mockResolvedValue({ data: null, error: null });
    mockGetUserById.mockResolvedValue({ data: { user: { user_metadata: { plan: "free" } } }, error: null });
  });

  it.each([{ plan: "builder" }, { billing_status: "active" }])(
    "does not grant paid access from editable metadata %j without a subscription",
    async (user_metadata) => {
      const user = { id: "user-123", user_metadata };
      mockGetUserById.mockResolvedValue({ data: { user }, error: null });
      await expect(getEffectivePlan(user.id)).resolves.toBe("free");
      await expect(getFreshPlanForUser(user)).resolves.toBe("free");
    },
  );

  it("fails closed when subscription lookup fails even with builder metadata", async () => {
    mockSubscription.mockResolvedValue({ data: null, error: { message: "unavailable" } });
    mockGetUserById.mockResolvedValue({
      data: { user: { id: "user-123", user_metadata: { plan: "builder" } } }, error: null,
    });
    await expect(getEffectivePlan("user-123")).resolves.toBe("free");
  });

  it("grants builder during an active trial", async () => {
    mockFounderContext.mockResolvedValue({
      data: { trial_ends_at: new Date(Date.now() + 86400000).toISOString() },
      error: null,
    });

    await expect(getEffectivePlan("user-123")).resolves.toBe("builder");
  });

  it.each([
    { status: "active", current: "future", grace: null, trial: false },
    { status: "active", current: null, grace: null, trial: false },
    { status: "active", current: "past", grace: null, trial: true },
    { status: "active", current: "now", grace: null, trial: true },
    { status: "grace", current: "past", grace: "future", trial: false },
    { status: "grace", current: "past", grace: "past", trial: true },
    { status: "grace", current: "past", grace: "now", trial: true },
    { status: "grace", current: "future", grace: null, trial: true },
    { status: "trialing", current: "future", grace: null, trial: true },
    { status: "canceled", current: "future", grace: null, trial: true },
  ])("uses current paid eligibility, not only status during trial: %j", async ({ status, current, grace, trial }) => {
    const now = Date.now();
    const date = (when: string | null) => when === null ? null
      : new Date(now + (when === "future" ? 86400000 : when === "past" ? -86400000 : 0)).toISOString();
    mockFounderContext.mockResolvedValue({ data: { trial_ends_at: date("future") }, error: null });
    mockSubscription.mockResolvedValue({ data: {
      plan: "builder",
      status,
      current_period_end: date(current),
      grace_period_ends_at: date(grace),
    }, error: null });
    await expect(getPlanContext("user-123")).resolves.toEqual({ plan: "builder", trial });
  });

  it("retains valid trial limits if the payment lookup returns an error", async () => {
    mockFounderContext.mockResolvedValue({
      data: { trial_ends_at: new Date(Date.now() + 86400000).toISOString() },
      error: null,
    });
    mockSubscription.mockResolvedValue({ data: null, error: { message: "unavailable" } });
    await expect(getPlanContext("user-123")).resolves.toEqual({ plan: "builder", trial: true });
  });

  it("grants active builder while the monthly period is current", async () => {
    mockSubscription.mockResolvedValue({
      data: {
        plan: "builder",
        status: "active",
        current_period_end: new Date(Date.now() + 86400000).toISOString(),
        grace_period_ends_at: null,
      },
      error: null,
    });

    await expect(getEffectivePlan("user-123")).resolves.toBe("builder");
  });

  it("falls back to free when the active builder period has ended", async () => {
    mockSubscription.mockResolvedValue({
      data: {
        plan: "builder",
        status: "active",
        current_period_end: new Date(Date.now() - 86400000).toISOString(),
        grace_period_ends_at: null,
      },
      error: null,
    });

    await expect(getEffectivePlan("user-123")).resolves.toBe("free");
  });

  it("only grants grace while the grace date is still in the future", async () => {
    mockSubscription.mockResolvedValue({
      data: {
        plan: "builder",
        status: "grace",
        current_period_end: new Date(Date.now() - 86400000).toISOString(),
        grace_period_ends_at: new Date(Date.now() + 86400000).toISOString(),
      },
      error: null,
    });

    await expect(getEffectivePlan("user-123")).resolves.toBe("builder");

    mockSubscription.mockResolvedValue({
      data: {
        plan: "builder",
        status: "grace",
        current_period_end: new Date(Date.now() - 86400000).toISOString(),
        grace_period_ends_at: new Date(Date.now() - 3600000).toISOString(),
      },
      error: null,
    });

    await expect(getEffectivePlan("user-123")).resolves.toBe("free");
  });
  it.each(["not-a-date","",12345])("fails closed for non-null malformed active paid end %j",async(current_period_end)=>{
    mockSubscription.mockResolvedValue({data:{plan:"builder",status:"active",current_period_end},error:null});
    await expect(getPlanContext("user-123")).resolves.toEqual({plan:"free",trial:false});
  });
  it("preserves explicit legacy NULL active access without constructing payment evidence",async()=>{
    mockSubscription.mockResolvedValue({data:{plan:"builder",status:"active",current_period_end:null},error:null});
    await expect(getPlanContext("user-123")).resolves.toEqual({plan:"builder",trial:false});
  });
  it("trialing status without protected unexpired founder trial is Free",async()=>{
    mockSubscription.mockResolvedValue({data:{plan:"builder",status:"trialing",current_period_end:new Date(Date.now()+86400000).toISOString()},error:null});
    await expect(getPlanContext("user-123")).resolves.toEqual({plan:"free",trial:false});
    mockFounderContext.mockResolvedValue({data:{trial_ends_at:new Date(Date.now()+86400000).toISOString(),trial_expired:false},error:null});
    await expect(getPlanContext("user-123")).resolves.toEqual({plan:"builder",trial:true});
    mockFounderContext.mockResolvedValue({data:{trial_ends_at:new Date(Date.now()+86400000).toISOString(),trial_expired:true},error:null});
    await expect(getPlanContext("user-123")).resolves.toEqual({plan:"free",trial:false});
  });
  it("malformed active subscription during valid founder trial cannot lift trial limits",async()=>{
    mockFounderContext.mockResolvedValue({data:{trial_ends_at:new Date(Date.now()+86400000).toISOString()},error:null});
    mockSubscription.mockResolvedValue({data:{plan:"builder",status:"active",current_period_end:""},error:null});
    await expect(getPlanContext("user-123")).resolves.toEqual({plan:"builder",trial:true});
  });

});
