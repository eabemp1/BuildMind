import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ auth: vi.fn(), rate: vi.fn(), read: vi.fn() }));
vi.mock("@/app/api/ai/_planCheck", () => ({ getRouteUser: m.auth }));
vi.mock("@/lib/server/rateLimit", () => ({ rateLimitAsync: m.rate }));
vi.mock("@/lib/leads/website", async (orig) => ({ ...(await orig<typeof import("@/lib/leads/website")>()), importCustomerWebsite: m.read }));
import { POST } from "@/app/api/leads/website/route";

const request = (website: string) => new Request("https://example.test/api/leads/website", {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ website }),
});
beforeEach(() => { vi.resetAllMocks(); m.auth.mockResolvedValue({ userId: "qa" }); m.rate.mockResolvedValue({ ok: true }); });
describe("Find Customers website route", () => {
  it("never reads a site when signed out", async () => {
    m.auth.mockResolvedValue(null);
    expect((await POST(request("product.example"))).status).toBe(401);
    expect(m.read).not.toHaveBeenCalled();
  });
  it("never reads a site when limited", async () => {
    m.rate.mockResolvedValue({ ok: false });
    expect((await POST(request("product.example"))).status).toBe(429);
    expect(m.read).not.toHaveBeenCalled();
  });
  it("returns only bounded product fields from the website reader", async () => {
    m.read.mockResolvedValue({ name: "Sample", description: "Writes notes." });
    expect(await (await POST(request("product.example"))).json()).toEqual({ ok: true, name: "Sample", description: "Writes notes." });
    expect(m.rate).toHaveBeenCalledWith("find-customers-website:qa", 10, 3600000, { failClosed: true });
  });
});
