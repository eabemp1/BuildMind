import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const F = vi.hoisted(() => ({ claims: vi.fn(), getUser: vi.fn(), from: vi.fn(), redirect: vi.fn() }));
vi.mock("@supabase/ssr", () => ({ createServerClient: () => ({ auth: { getClaims: F.claims, getUser: F.getUser }, from: F.from }) }));
vi.mock("@/lib/server/adminAuth", () => ({ isAdminUser: async () => false }));
vi.mock("next/navigation", () => ({ redirect: F.redirect }));
import { middleware } from "@/middleware";
import SignupRedirect from "@/app/auth/signup/page";
const origin = "https://buildmind.live";
const req = (path: string, cookie?: string) => new NextRequest(origin + path, { headers: cookie ? { cookie } : {} });
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("APP_URL", origin);
  vi.stubEnv("NEXT_PUBLIC_APP_URL", origin);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://auth-fixture.invalid");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "fixture-public");
  F.claims.mockResolvedValue({ data: null, error: null });
  F.getUser.mockResolvedValue({ data: { user: null }, error: null });
});
afterEach(() => vi.unstubAllEnvs());
describe("public pricing and signup intent", () => {
  it("allows exact pricing anonymously with CSP and no project read", async () => {
    const result = await middleware(req("/pricing"));
    expect(result.status).toBe(200);
    expect(result.headers.get("location")).toBeNull();
    expect(result.headers.get("content-security-policy")).toContain("frame-ancestors");
    expect(F.from).not.toHaveBeenCalled();
  });
  it.each(["/pricing/private", "/projects", "/today", "/settings", "/work"])("keeps %s protected", async path => {
    const result = await middleware(req(path));
    expect(result.status).toBe(307);
    expect(new URL(result.headers.get("location")!).pathname).toBe("/auth/login");
  });
  it("keeps pricing accessible to an onboarded founder and existing signup shortcut", async () => {
    F.claims.mockResolvedValue({ data: { claims: { sub: "fixture-owner" } }, error: null });
    const pricing = await middleware(req("/pricing", "bm_onb=fixture-owner"));
    expect(pricing.status).toBe(200);
    const signup = await middleware(req("/auth/signup", "bm_onb=fixture-owner"));
    expect(signup.headers.get("location")).toBe(origin + "/today");
  });
  it("redirects the legacy signup to the create-account tab", async () => {
    await SignupRedirect({ searchParams: Promise.resolve({}) });
    expect(F.redirect).toHaveBeenCalledWith("/auth/login?tab=signup");
  });
  it("passes only a validated same-origin next path and preserves query/hash", async () => {
    const target = "/work?tab=library#first";
    await SignupRedirect({ searchParams: Promise.resolve({ next: target }) });
    const received = new URL(F.redirect.mock.calls[0][0], origin);
    expect(received.pathname).toBe("/auth/login");
    expect(received.searchParams.get("tab")).toBe("signup");
    expect(received.searchParams.get("next")).toBe(target);
  });
  it.each(["https://evil.invalid", "//evil.invalid", "/%2f%2fevil.invalid", "/api/billing/checkout", "/auth/callback", ["//evil.invalid", "/today"]].map(next => ({ next })))("ignores an unsafe or ambiguous next", async ({ next }) => {
    await SignupRedirect({ searchParams: Promise.resolve({ next }) });
    expect(F.redirect).toHaveBeenCalledWith("/auth/login?tab=signup");
  });
});
