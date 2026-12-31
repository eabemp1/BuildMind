// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { buildFunnel, type FunnelInput } from "@/lib/funnel/report";
import { firstTouch, trackTeardownStep, trackActionPreviewStep } from "@/lib/funnel/source";
import { countsAsDone } from "@/lib/taskOutcome";

const now = new Date("2026-12-17T10:00:00Z");
const at = (hour: number) => `2026-12-17T0${hour}:00:00Z`;
const emitted = vi.fn().mockResolvedValue({});
beforeEach(() => {
  localStorage.clear();
  emitted.mockClear();
  vi.stubGlobal("fetch", emitted);
});
afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

it("keeps one first touch through tagged landing and direct preview, without counting partial as a completed check-in", () => {
  // A signed-out browser lands on a tagged link, then continues to /break.
  history.replaceState({}, "", "/?utm_source=linkedin&utm_medium=founder-post&utm_campaign=rescue");
  const landing = firstTouch();
  expect(landing).toMatchObject({ source: "linkedin", medium: "founder-post", campaign: "rescue" });
  history.replaceState({}, "", "/break?utm_source=x");
  trackTeardownStep("teardown_view");
  trackTeardownStep("teardown_preview_completed");
  trackTeardownStep("teardown_signup_click");
  const landingEvents = emitted.mock.calls.map(([, init]) => JSON.parse(init.body));
  expect(landingEvents).toHaveLength(3);
  expect(landingEvents.every(e => e.source === "linkedin" && e.vid === landing?.vid)).toBe(true);

  // A separate synthetic browser lands directly on the free preview.
  localStorage.clear();
  emitted.mockClear();
  history.replaceState({}, "", "/break?utm_source=youtube&utm_medium=demo&utm_campaign=rescue");
  trackTeardownStep("teardown_view");
  const direct = firstTouch(false);
  history.replaceState({}, "", "/auth/login?tab=signup");
  expect(firstTouch(false)).toEqual(direct);
  expect(direct).toMatchObject({ source: "youtube", medium: "demo" });
  expect(direct?.vid).not.toBe(landing?.vid);

  const input = {
    now, days: 7, isExcluded: () => false,
    visits: [
      { vid: landing!.vid, source: landing!.source, at: at(6) },
      { vid: landing!.vid, source: landing!.source, at: at(7) },
      { vid: direct!.vid, source: direct!.source, at: at(6) },
    ],
    accounts: [
      { id: "landing-user", email: null, createdAt: at(7) },
      { id: "preview-user", email: null, createdAt: at(7) },
    ],
    signupTouches: [
      { userId: "landing-user", source: landing!.source, at: at(7) },
      { userId: "landing-user", source: "x", at: at(8) },
      { userId: "preview-user", source: direct!.source, at: at(7) },
      { userId: "preview-user", source: direct!.source, at: at(8) },
    ],
    // task-complete emits this for partial and learned as well as completed.
    activity: ["partial", "learned"].filter(countsAsDone).map(() => ({
      userId: "landing-user", type: "task_completed", at: at(8),
    })),
    completedCheckins: [
      { userId: "preview-user", at: at(8) },
      { userId: "preview-user", at: at(9) },
    ],
  } satisfies FunnelInput;

  expect(buildFunnel(input).bySource).toEqual([
    expect.objectContaining({ source: "linkedin", visitors: 1, signups: 1, firstAction: 0 }),
    expect.objectContaining({ source: "youtube", visitors: 1, signups: 1, firstAction: 1 }),
  ]);
});

it("attributes all sample steps to the existing anonymous first touch and excludes QA", () => {
  history.replaceState({}, "", "/?utm_source=linkedin&utm_campaign=sample");
  const t = firstTouch()!;
  history.replaceState({}, "", "/try?utm_source=x");
  trackActionPreviewStep("action_preview_view");
  trackActionPreviewStep("action_preview_copy");
  trackActionPreviewStep("action_preview_signup_click");
  const events = emitted.mock.calls.map(([, init]) => JSON.parse(init.body));
  expect(events).toEqual(["action_preview_view", "action_preview_copy", "action_preview_signup_click"].map(step =>
    ({ step, vid: t.vid, source: "linkedin", medium: "tagged", campaign: "sample" })));
  history.replaceState({}, "", "/try?qa=1");
  trackActionPreviewStep("action_preview_view");
  history.replaceState({}, "", "/try");
  trackActionPreviewStep("action_preview_copy");
  expect(emitted).toHaveBeenCalledTimes(3);
});
