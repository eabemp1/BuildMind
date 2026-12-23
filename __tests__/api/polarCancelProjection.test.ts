import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  update: vi.fn(), snap: vi.fn(), schedule: vi.fn(), clear: vi.fn(), persist: vi.fn(),
  metadata: vi.fn(), sendEmail: vi.fn(),
}));
const user = { id: "10000000-0000-4000-8000-000000000001", email: "user@example.invalid" };
vi.mock("@/lib/supabase/server", () => ({createClient: async () => ({
  auth: { getUser: async () => ({data:{user},error:null}) }
})}));
vi.mock("@/lib/supabase/admin", () => ({createAdminClient: () => ({
  auth: { admin: {getUserById: m.metadata} }
})}));
vi.mock("@/lib/billing/server", () => ({
  getSubscriptionSnapshot:m.snap,scheduleCancellation:m.schedule,
  clearScheduledCancellation:m.clear,persistUserPlan:m.persist,
}));
vi.mock("@/lib/billing/polar", () => ({getPolarClient: () => ({subscriptions:{update:m.update}})}));
vi.mock("@/lib/email", () => ({sendEmail: m.sendEmail}));
const submit = async (mode: string) => (await import("@/app/api/billing/cancel/route")).POST(
  new Request("https://buildmind.example.invalid/api/billing/cancel", {method:"POST",body:JSON.stringify({mode})}),
);
describe("Polar cancellation ownership and canonical writes", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("VERCEL_ENV","production"); vi.stubEnv("POLAR_SERVER","production"); vi.stubEnv("POLAR_LIVE_BILLING","1");
    m.metadata.mockResolvedValue({data:{user:{user_metadata:{}}}});
    m.snap.mockResolvedValue({provider:"polar",providerSubscriptionId:"owned-sub",plan:"builder",status:"active",
      periodEnd:"2099-02-25T00:00:00Z",canceledAt:null});
    m.update.mockResolvedValue(undefined);
  });
  afterEach(() => vi.unstubAllEnvs());
  it("requests scheduled cancel at Polar but lets only the signed callback update the database",async () => {
    const response = await submit("cancel");
    expect(response.status).toBe(202);
    expect(m.update).toHaveBeenCalledWith({id:"owned-sub",subscriptionUpdate:{cancelAtPeriodEnd:true}});
    expect(m.schedule).not.toHaveBeenCalled();
    expect(m.persist).not.toHaveBeenCalled();
  });
  it("requests resume without independently clearing the cancellation",async () => {
    m.snap.mockResolvedValue({...await m.snap(),canceledAt:"2026-12-18T00:00:00Z"});
    expect((await submit("resume")).status).toBe(202);
    expect(m.update).toHaveBeenCalledWith({id:"owned-sub",subscriptionUpdate:{cancelAtPeriodEnd:false}});
    expect(m.clear).not.toHaveBeenCalled();
  });
  it("does not pause or resume an expired Polar entitlement",async () => {
    expect((await submit("pause")).status).toBe(409);
    m.snap.mockResolvedValue({...await m.snap(),periodEnd:"2020-01-01T00:00:00Z",canceledAt:"2019-01-01T00:00:00Z"});
    expect((await submit("resume")).status).toBe(409);
    expect(m.update).not.toHaveBeenCalled();
    expect(m.persist).not.toHaveBeenCalled();
  });
  it("still stops renewal while live billing is held, without writing to the database",async () => {
    vi.stubEnv("POLAR_LIVE_BILLING","0");
    const response = await submit("cancel");
    expect(response.status).toBe(202);
    expect((await response.json()).message).toContain("will not renew");
    expect(m.update).toHaveBeenCalledWith({id:"owned-sub",subscriptionUpdate:{cancelAtPeriodEnd:true}});
    expect(m.schedule).not.toHaveBeenCalled();
    expect(m.persist).not.toHaveBeenCalled();
  });
  it("does not restart charges while live billing is held",async () => {
    vi.stubEnv("POLAR_LIVE_BILLING","0");
    m.snap.mockResolvedValue({...await m.snap(),canceledAt:"2026-12-18T00:00:00Z"});
    expect((await submit("resume")).status).toBe(503);
    expect(m.update).not.toHaveBeenCalled();
  });
  it("does not use a metadata-only Polar subscription identifier",async () => {
    m.snap.mockResolvedValue(null);
    m.metadata.mockResolvedValue({data:{user:{user_metadata:{billing_provider:"polar",billing_subscription_id:"uncorrelated"}}}});
    expect((await submit("cancel")).status).toBe(409);
    expect(m.update).not.toHaveBeenCalled();
    expect(m.schedule).not.toHaveBeenCalled();
  });
});
