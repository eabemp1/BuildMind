import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  claims: vi.fn(),
  projects: vi.fn(),
}));
vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({
    auth: { getClaims: db.claims },
    from: db.projects,
  }),
}));
vi.mock("@/lib/server/adminAuth", () => ({ isAdminUser: vi.fn() }));

import { middleware } from "@/middleware";

const origin = "https://buildmind-test.invalid";
const reset = "/auth/reset-password";

function run(path: string) {
  return middleware(new NextRequest(origin + path));
}

describe("password recovery page routing", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubEnv("APP_URL", origin);
    vi.stubEnv("NEXT_PUBLIC_APP_URL", origin);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://fake-tenant.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "for-unit-tests-only");
    db.claims.mockResolvedValue({ data: { claims: { sub: "user-a" } }, error: null });
    db.projects.mockImplementation(() => ({
      select: () => ({ eq: () => Promise.resolve({ count: 1 }) }),
    }));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it("lets a signed-in returning founder complete recovery instead of redirecting to Today", async () => {
    const response = await run(reset + "?code=offline-recovery-code");
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(response.headers.get("content-security-policy")).toContain("default-src 'self'");
  });

  it("lets a newly signed-in founder without projects complete recovery before onboarding", async () => {
    db.projects.mockImplementation(() => ({
      select: () => ({ eq: () => Promise.resolve({ count: 0 }) }),
    }));
    expect((await run(reset)).headers.get("location")).toBeNull();
  });

  it("redirects the previously emailed path to the real form and preserves the query", async () => {
    db.claims.mockResolvedValue({ data: null, error: null });
    const response = await run("/auth/reset?code=offline-recovery-code");
    expect(response.headers.get("location")).toBe(origin + reset + "?code=offline-recovery-code");
    expect(response.headers.get("content-security-policy")).toContain("default-src 'self'");
  });

  it("leaves the ordinary login redirects alone for signed-in and signed-out people", async () => {
    expect((await run("/auth/login")).headers.get("location")).toBe(origin + "/today");
    db.claims.mockResolvedValue({ data: null, error: null });
    expect((await run("/auth/login")).headers.get("location")).toBeNull();
    expect((await run(reset)).headers.get("location")).toBeNull();
  });
});
