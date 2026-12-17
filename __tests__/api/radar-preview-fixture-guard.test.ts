import { afterEach, beforeEach, expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({ user: vi.fn(), admin: vi.fn() }));
vi.mock("@/app/api/ai/_planCheck", () => ({ getRouteUser: h.user }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: h.admin }));
import { GET, POST } from "@/app/api/radar/preview-fixture/route";
const owner = "00000000-0000-4000-8000-000000000001";
const hostname = "buildmind-radarqa-emmasgroupict-4076s-projects.vercel.app";
function request(token?: string, origin = "https://" + hostname) {
  return new Request("https://" + hostname + "/api/radar/preview-fixture", token ? {
    method: "POST", headers: { Origin: origin }, body: new URLSearchParams({ token }),
  } : {});
}
beforeEach(() => {
  vi.stubEnv("VERCEL_ENV", "preview");
  vi.stubEnv("VERCEL_GIT_COMMIT_REF", "qa/radar-201-protected-preview");
  vi.stubEnv("VERCEL_URL", hostname);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://aivqbmgecuwrhwqstnbz.supabase.co");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "synthetic");
  vi.stubEnv("RADAR_QA_201_USER", owner);
  vi.stubEnv("RADAR_QA_201_PROJECT_A", "00000000-0000-4000-8000-000000000002");
  vi.stubEnv("RADAR_QA_201_PROJECT_B", "00000000-0000-4000-8000-000000000003");
  vi.stubEnv("RADAR_QA_201_TOKEN", "f".repeat(48));
  h.user.mockReset().mockResolvedValue({ userId: owner });
  h.admin.mockReset();
});
afterEach(() => vi.unstubAllEnvs());
it("offers the token form only to the reserved Preview session", async () => {
  expect(await (await GET(request())).text()).toContain("Run synthetic fixture");
  h.user.mockResolvedValue(null);
  expect((await GET(request())).status).toBe(404);
});
it.each([
  ["VERCEL_ENV", "production"],
  ["VERCEL_GIT_COMMIT_REF", "main"],
  ["NEXT_PUBLIC_SUPABASE_URL", "https://dkzucweuzvutxmilpxbd.supabase.co"],
  ["VERCEL_URL", hostname.replace("radarqa", "other")],
  ["RADAR_QA_201_TOKEN", ""],
])("fails closed before auth or DB on mismatched %s", async (key, value) => {
  vi.stubEnv(key, value);
  expect((await POST(request("f".repeat(48)))).status).toBe(404);
  expect(h.user).not.toHaveBeenCalled();
  expect(h.admin).not.toHaveBeenCalled();
});
it("denies wrong origin, token or person before reaching the database", async () => {
  expect((await POST(request("f".repeat(48), "https://other.example"))).status).toBe(404);
  expect((await POST(request("e".repeat(48)))).status).toBe(404);
  h.user.mockResolvedValue({ userId: owner.replace(/1$/, "9") });
  expect((await POST(request("f".repeat(48)))).status).toBe(404);
  expect(h.admin).not.toHaveBeenCalled();
});
