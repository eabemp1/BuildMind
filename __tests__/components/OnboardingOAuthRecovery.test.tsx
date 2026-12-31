// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OnboardingPage from "@/app/onboarding/page";

const fixture = vi.hoisted(() => ({
  user: vi.fn(),
  status: vi.fn(),
  save: vi.fn(),
  setActive: vi.fn(),
  getActive: vi.fn(),
  router: { replace: vi.fn(), push: vi.fn() },
}));
vi.mock("next/navigation", () => ({ useRouter: () => fixture.router }));
vi.mock("framer-motion", async () => {
  const r = await import("react");
  const cache: Record<string, React.ComponentType<any>> = {};
  return {
    AnimatePresence: ({ children }: { children: React.ReactNode }) => r.createElement(r.Fragment, null, children),
    motion: new Proxy(cache, {
      get: (target, tag: string) => (target[tag] ??= r.forwardRef<HTMLElement, Record<string, unknown>>(
        ({ initial, animate, exit, transition, whileHover, whileTap, layout, ...props }, ref) =>
          r.createElement(tag, { ...props, ref }),
      )),
    }),
  };
});
vi.mock("@/lib/buildmind", () => ({
  createProjectWithRoadmap: fixture.save,
  getCurrentUser: fixture.user,
  getOnboardingStatus: fixture.status,
}));
vi.mock("@/lib/api", () => ({ getActiveProjectId: fixture.getActive, setActiveProjectId: fixture.setActive }));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({ auth: { updateUser: vi.fn(async () => ({ error: null })) } }),
}));
vi.mock("@/lib/analytics", () => ({ identifyUser: vi.fn() }));
vi.mock("@/lib/onboarding-analytics", () => ({ trackFunnelStep: vi.fn() }));
vi.mock("@/lib/funnel/source", () => ({ firstTouch: vi.fn(() => null) }));
vi.mock("@/lib/break/frontDoor", () => ({ clearTeardownDraft: vi.fn(), readTeardownDraft: vi.fn(() => "") }));
vi.mock("@/components/BuildMindLoader", () => ({ default: () => null }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const oauthDraftKey = "bm_onboarding_oauth_draft_v1";
let host: HTMLDivElement;
let root: Root;
async function mountCallback() {
  window.history.replaceState({}, "", "/onboarding?integration=notion&status=connected");
  sessionStorage.setItem("bm_onboarding_return_screen", "integrations"); // legacy tab marker
  await act(async () => { root.render(<OnboardingPage />); });
  await act(async () => {});
}
function setDraft(userId = "user-a", savedAt = Date.now(), worries = ["no_users"]) {
  sessionStorage.setItem(oauthDraftKey, JSON.stringify({
    userId, savedAt, founderName: "Fixture founder", startupName: "Fixture startup",
    idea: "Interview recruiters who already test candidate skills.",
    startupStage: "Validation",
    depthAnswers: { avoidance: "One real call", revenueModel: "", targetUsers: "Recruiters" },
    worries,
  }));
}
async function clickContinue() {
  const continueButton = [...host.querySelectorAll("button")].find(e => /Continue(?: with connected tools)? →/.test(e.textContent ?? ""));
  if (!continueButton) throw Error("A valid onboarding draft should reopen the integrations step");
  await act(async () => { continueButton.click(); });
  await act(async () => {});
}

async function clickButton(label: string | RegExp) {
  const button = [...host.querySelectorAll("button")].find(e => {
    const text = e.textContent?.trim() ?? "";
    return typeof label === "string" ? text === label : label.test(text);
  });
  if (!button) throw Error("Missing button: " + label);
  await act(async () => { button.click(); });
}
async function fillField(field: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const prototype = field instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function startFreshOnboarding() {
  window.history.replaceState({}, "", "/onboarding");
  await act(async () => { root.render(<OnboardingPage />); });
  await fillField(host.querySelectorAll("input")[0], "Fixture founder");
  await fillField(host.querySelectorAll("input")[1], "Fixture startup");
  await clickButton("Continue");
  await fillField(host.querySelector("textarea")!, "Interview recruiters who already test candidate skills.");
  await clickButton("Building the first version");
  await clickButton("Continue");
  expect(host.textContent).toContain("Founder state");
}
function calledRoute(path: string): boolean {
  return vi.mocked(fetch).mock.calls.some(([input]) => input === path);
}

describe("recover onboarding after returning from integrations", () => {
  beforeEach(() => {
    vi.stubGlobal("React", React);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ notion: true }), { status: 200 })));
    fixture.user.mockResolvedValue({ id: "user-a", email: "fixture@example.invalid" });
    fixture.status.mockResolvedValue(false);
    fixture.save.mockResolvedValue({ id: "new-project" });
    fixture.getActive.mockReturnValue("new-project");
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    sessionStorage.clear();
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await act(async () => root.unmount());
    host.remove();
    sessionStorage.clear();
    window.history.replaceState({}, "", "/");
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("reopens the step with the same founder inputs and submits those inputs, not a blank project", async () => {
    setDraft();
    await mountCallback();
    await clickContinue();
    expect(fixture.save).toHaveBeenCalledTimes(1);
    expect(fixture.save).toHaveBeenCalledWith(expect.objectContaining({
      project_name: "Fixture startup",
      idea_description: "Interview recruiters who already test candidate skills.",
      target_users: "Recruiters",
      startup_stage: "Validation",
    }));
    expect(fixture.setActive).toHaveBeenCalledWith("new-project");
    expect(sessionStorage.getItem(oauthDraftKey)).toBeNull();
  });

  it.each([
    ["I need customers", "/customers"],
    ["Don't know if people want this", "/experiments"],
    ["A competitor is ahead of me", "/break"],
    ["Production costs are too high", "/work"],
  ])("opens the scoped tool for %s when onboarding completes", async (worry, route) => {
    setDraft("user-a", Date.now(), [worry]);
    await mountCallback();
    await clickContinue();
    expect(fixture.setActive).toHaveBeenCalledWith("new-project");
    expect(fixture.router.push).toHaveBeenCalledWith(route);
  });

  it("does not mistake time, money or lack of tools for a competing goal", async () => {
    setDraft("user-a", Date.now(), ["No budget for this", "I don't have the tools or help I need", "Too little time", "I need customers"]);
    await mountCallback();
    await clickContinue();
    expect(fixture.router.push).toHaveBeenCalledWith("/customers");
  });

  it("does not force a tool when two primary goals remain selected", async () => {
    setDraft("user-a", Date.now(), ["No budget for this", "I need customers", "A competitor is ahead of me"]);
    await mountCallback();
    await clickContinue();
    expect(fixture.router.push).toHaveBeenCalledWith("/today?first_session=true");
  });

  it("does not open a tool scoped to a different active project", async () => {
    fixture.getActive.mockReturnValue("other-project");
    setDraft("user-a", Date.now(), ["I need customers"]);
    await mountCallback();
    await clickContinue();
    expect(fixture.router.push).toHaveBeenCalledWith("/today?first_session=true");
  });

  it.each(["missing", "wrong account", "expired"])("does not offer empty completion for a %s draft", async (kind) => {
    if (kind === "wrong account") setDraft("user-b");
    if (kind === "expired") setDraft("user-a", Date.now() - 31 * 60 * 1000);
    await mountCallback();
    expect(host.textContent).toMatch(/could not recover|couldn’t recover/i);
    expect(host.textContent).not.toContain("Continue with connected tools");
    expect(fixture.save).not.toHaveBeenCalled();
  });

  it("keeps the inputs and blocks optional navigation if session storage refuses a save", async () => {
    setDraft();
    await mountCallback();
    const connect = [...host.querySelectorAll("button")].find(e => /^Connect →$/.test(e.textContent ?? ""));
    expect(connect).toBeDefined();
    vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => { throw new Error("storage denied"); });
    await act(async () => { connect!.click(); });
    expect(host.querySelector('[role="alert"]')?.textContent).toMatch(/continue without it/i);
    expect(window.location.pathname).toBe("/onboarding");
    expect(fixture.save).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(oauthDraftKey)).not.toBeNull();
  });

  it("keeps the inputs after a canceled connection and does not show a success message from the URL", async () => {
    setDraft();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ notion: false }), { status: 200 })));
    window.history.replaceState({}, "", "/onboarding?integration=notion&status=denied");
    await act(async () => { root.render(<OnboardingPage />); });
    expect(host.querySelector('[role="alert"]')?.textContent).toMatch(/connection didn’t finish/i);
    expect(host.textContent).not.toMatch(/Connected ✓/);
    await clickContinue();
    expect(fixture.save).toHaveBeenCalledWith(expect.objectContaining({ project_name: "Fixture startup" }));
  });

  it("shows a refused save and keeps the draft available for a retry", async () => {
    setDraft();
    fixture.save.mockRejectedValue(new Error("fixture failed save"));
    await mountCallback();
    await clickContinue();
    expect(host.querySelector('[role="alert"]')?.textContent).toMatch(/saving your project/i);
    expect(sessionStorage.getItem(oauthDraftKey)).not.toBeNull();
    expect(fixture.router.push).not.toHaveBeenCalled();
  });
  it.each([
    ["I need customers", "Start with Find Customers", "/customers"],
    ["Don't know if people want this", "Start with Experiments", "/experiments"],
    ["A competitor is ahead of me", "Start with Break My Startup", "/break"],
    ["Production costs are too high", "Start with Work", "/work"],
  ])("starts a fresh founder directly on the selected tool for %s", async (worry, label, href) => {
    await startFreshOnboarding();
    await clickButton(worry);
    await fillField(host.querySelector("textarea")!, "One real call");
    await clickButton(label);
    expect(fixture.save).toHaveBeenCalledTimes(1);
    expect(fixture.save).toHaveBeenCalledWith(expect.objectContaining({
      project_name: "Fixture startup",
      idea_description: "Interview recruiters who already test candidate skills.",
      startup_stage: "Building the first version",
      biggest_blocker: worry + ".",
    }));
    expect(fixture.router.push).toHaveBeenCalledWith(href);
    expect(JSON.parse(sessionStorage.getItem("bm_first_step")!)).toMatchObject({
      ownerId: "user-a", projectId: "new-project", href,
    });
    expect(calledRoute("/api/integrations/status")).toBe(false);
    expect(calledRoute("/api/ai/reflexion-strike")).toBe(false);
    expect(calledRoute("/api/onboarding/depth-answers")).toBe(true);
  });

  it("can start with Today without an optional model request or forced tool", async () => {
    await startFreshOnboarding();
    await clickButton("Start with Today instead");
    expect(fixture.save).toHaveBeenCalledTimes(1);
    expect(fixture.router.push).toHaveBeenCalledWith("/today?first_session=true");
    expect(calledRoute("/api/integrations/status")).toBe(false);
    expect(calledRoute("/api/ai/reflexion-strike")).toBe(false);
    expect(sessionStorage.getItem("bm_first_step")).toBeNull();
  });

  it("starts with Today when distinct primary goals compete", async () => {
    await startFreshOnboarding();
    await clickButton("I need customers");
    await clickButton("A competitor is ahead of me");
    await clickButton("Start with Today");
    expect(fixture.save).toHaveBeenCalledWith(expect.objectContaining({ biggest_blocker: null }));
    expect(fixture.router.push).toHaveBeenCalledWith("/today?first_session=true");
    expect(calledRoute("/api/ai/reflexion-strike")).toBe(false);
  });

  it("keeps integrations available as an explicit pre-start choice", async () => {
    await startFreshOnboarding();
    await clickButton("I need customers");
    await clickButton("Connect tools first (optional)");
    expect(host.textContent).toContain("Connect your tools (optional)");
    expect(fixture.save).not.toHaveBeenCalled();
    expect(calledRoute("/api/integrations/status")).toBe(true);
    await clickContinue();
    expect(fixture.router.push).toHaveBeenCalledWith("/customers");
  });

  it("preserves the direct start details after a refused save", async () => {
    fixture.save.mockRejectedValueOnce(new Error("fixture refused save"));
    await startFreshOnboarding();
    await clickButton("I need customers");
    await fillField(host.querySelector("textarea")!, "One real call");
    await clickButton("Start with Find Customers");
    expect(host.querySelector('[role="alert"]')?.textContent).toMatch(/saving your project/i);
    expect(host.querySelector('button[aria-pressed="true"]')?.textContent).toBe("I need customers");
    expect(host.querySelector("textarea")?.value).toBe("One real call");
    expect(fixture.router.push).not.toHaveBeenCalled();
    await clickButton("Start with Find Customers");
    expect(fixture.save).toHaveBeenCalledTimes(2);
    expect(fixture.router.push).toHaveBeenCalledWith("/customers");
  });

  it("still offers analysis when no specific tool has been chosen", async () => {
    await startFreshOnboarding();
    await clickButton("Run Break My Startup");
    expect(calledRoute("/api/ai/reflexion-strike")).toBe(true);
    expect(fixture.save).not.toHaveBeenCalled();
  });

});
