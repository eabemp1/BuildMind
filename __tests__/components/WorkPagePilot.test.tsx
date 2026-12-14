import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import WorkPage from "@/app/work/page";

const pilot = "11111111-1111-4111-8111-111111111111";
const ordinary = "22222222-2222-4222-8222-222222222222";
const auth = vi.hoisted(() => ({ getUser: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth }) }));
vi.mock("@/components/work/WorkApp", () => ({
  default: ({ outcomePilotEnabled }: { outcomePilotEnabled?: boolean }) =>
    outcomePilotEnabled === true ? "outcome-ui-allowed" : "outcome-ui-hidden",
}));
afterEach(() => { vi.unstubAllEnvs(); auth.getUser.mockReset(); });
it("passes only per-request permission, never the pilot account list", async () => {
  vi.stubEnv("WORK_OUTCOME_LINEAGE", "1");
  vi.stubEnv("WORK_OUTCOME_PILOT_USERS", pilot);
  auth.getUser.mockResolvedValueOnce({ data: { user: { id: pilot } }, error: null });
  auth.getUser.mockResolvedValueOnce({ data: { user: { id: ordinary } }, error: null });
  auth.getUser.mockRejectedValueOnce(new Error("Auth unavailable"));
  const first = renderToStaticMarkup(await WorkPage());
  expect(first).toContain("outcome-ui-allowed");
  expect(first).not.toContain(pilot);
  expect(renderToStaticMarkup(await WorkPage())).toContain("outcome-ui-hidden");
  expect(renderToStaticMarkup(await WorkPage())).toContain("outcome-ui-hidden");
});
