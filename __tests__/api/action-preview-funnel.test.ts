import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const insert = vi.hoisted(() => vi.fn(async (_data: unknown) => ({ error: null })));
vi.mock("@/lib/server/rateLimit", () => ({ getClientIp: () => "fixture", rateLimitAsync: async () => ({ ok: true }) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: () => ({ insert }) }) }));

import { POST } from "@/app/api/analytics/funnel-event/route";
import { ACTION_PREVIEW_FUNNEL_STEPS } from "@/lib/funnel/source";

function req(step: string, agent = "Mozilla/5.0 (Linux; Android 14) Chrome/130.0") {
  return new NextRequest("https://example.invalid/api/analytics/funnel-event", {
    method: "POST", headers: { "user-agent": agent, "content-type": "application/json" },
    body: JSON.stringify({ step, vid: "browser-id", source: "linkedin", medium: "tagged", campaign: "sample", referrer: "https://example.invalid/private-search", draft: "private edited text" }),
  });
}
beforeEach(() => insert.mockClear());
it("permits only named preview milestones with first-touch data, without draft or referrer", async () => {
  for (const step of ACTION_PREVIEW_FUNNEL_STEPS) expect((await POST(req(step))).status).toBe(200);
  expect(insert.mock.calls.map(([row]) => row)).toEqual(ACTION_PREVIEW_FUNNEL_STEPS.map(step => ({
    user_id: null, step, session_id: "browser-id", referrer: null,
    user_agent: "Mozilla/5.0 (Linux; Android 14) Chrome/130.0",
    meta: { source: "linkedin", medium: "tagged", campaign: "sample" },
  })));
});
it("does not record unknown names or automated preview agents", async () => {
  await POST(req("action_preview_fake"));
  await POST(req("action_preview_view", "ExampleBot"));
  expect(insert).not.toHaveBeenCalled();
});
