// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CoachPage from "@/app/(dashboard)/ai-coach/page";
import CoachPane from "@/components/layout/panes/CoachPane";
import { SidePaneProvider } from "@/components/layout/side-pane-context";

const fixture = vi.hoisted(() => ({
  project: "project-a",
  stats: vi.fn(),
  auth: vi.fn(),
  persist: vi.fn(),
  router: { push: vi.fn() },
  projects: [
    { id: "project-a", title: "Project A", startup_stage: "Idea" },
    { id: "project-b", title: "Project B", startup_stage: "MVP" },
  ],
}));
vi.mock("next/navigation", () => ({ useRouter: () => fixture.router }));
vi.mock("@/lib/queries", () => ({
  selectActiveProject: (projects: typeof fixture.projects, id: string) => projects.find(p => p.id === id),
  useActiveProjectId: () => fixture.project,
  useProjectSummariesQuery: () => ({ data: fixture.projects, isLoading: false }),
  useDashboardOverviewQuery: () => ({ data: undefined, isLoading: false }),
}));
vi.mock("@/lib/plan", () => ({
  fetchAndSyncStoredPlanFromBillingStatus: async () => {},
  getLimits: () => ({ aiMessagesPerDay: 99 }),
}));
vi.mock("@/lib/usePlan", () => ({ usePlan: () => ({ plan: "builder" }) }));
vi.mock("@/components/LimitModal", () => ({ useLimitModal: () => ({ showLimitModal: vi.fn() }) }));
vi.mock("@/lib/achievements", () => ({
  getAchievementStats: () => ({}), checkAndUnlockAchievements: vi.fn(), updateAchievementStats: vi.fn(),
}));
vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({ auth: { getUser: fixture.auth } }),
}));
vi.mock("@/lib/storage", () => ({
  storage: {
    getJSON: () => ["legacy account-wide note"], setJSON: vi.fn(), set: vi.fn(),
    recordCoachMessage: fixture.stats, getCoachMessagesToday: () => 0,
  },
}));
vi.mock("@/lib/userBehaviorState", () => ({
  fetchBehaviorState: async () => ({ coach_memory: ["legacy account-wide note"] }),
  persistBehaviorState: fixture.persist,
}));
vi.mock("@/components/coach/FactsCard", () => ({ FactsCard: () => null }));
vi.mock("@/components/AIUsageBadge", () => ({ default: () => null }));
vi.mock("@/components/ui/Markdown", () => ({ Markdown: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("framer-motion", async () => {
  const r = await import("react");
  const cache: Record<string, React.ComponentType<any>> = {};
  return {
    AnimatePresence: ({ children }: { children: React.ReactNode }) => r.createElement(r.Fragment, null, children),
    motion: new Proxy(cache, {
      get: (target, tag: string) => (target[tag] ??= r.forwardRef<HTMLElement, Record<string, unknown>>(
        ({ initial, animate, exit, transition, whileTap, layout, ...props }, ref) => r.createElement(tag, { ...props, ref }),
      )),
    }),
  };
});

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
type Call = {
  url: string;
  body?: { projectId: string; message: string; messages: Array<{ content: string }> };
  signal?: AbortSignal;
  respond: (body: Record<string, unknown>) => void;
};
let calls: Call[];
let root: Root;
let host: HTMLDivElement;

async function show(project = fixture.project, pane = true, req: { kind: "coach"; key: number; prompt?: string } = { kind: "coach", key: 1 }) {
  fixture.project = project;
  await act(async () => {
    root.render(<SidePaneProvider>
      <main data-surface="page"><CoachPage /></main>
      {pane && <aside data-surface="pane"><CoachPane req={req} /></aside>}
    </SidePaneProvider>);
  });
}
function panel(which: "page" | "pane"): HTMLElement {
  return host.querySelector<HTMLElement>(`[data-surface="${which}"]`)!;
}
async function ask(which: "page" | "pane", value: string) {
  const area = panel(which).querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, value);
    area.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const send = panel(which).querySelector<HTMLButtonElement>('button[aria-label^="Send"]')!;
  await act(async () => { send.click(); });
}
const chat = () => calls.filter(c => c.url === "/api/ai/coach");
async function reply(call: Call, message: string) {
  await act(async () => { call.respond({ success: true, data: { reply: message } }); });
}

describe("both Coach surfaces scope in-flight replies to the selected project", () => {
  beforeEach(() => {
    fixture.project = "project-a";
    calls = [];
    fixture.auth.mockResolvedValue({ data: { user: { id: "owner" } } });
    vi.stubGlobal("React", React);
    vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { value: vi.fn(), configurable: true });
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) => new Promise<Response>((resolve) => {
      calls.push({
        url, body: init?.body ? JSON.parse(String(init.body)) : undefined,
        signal: init?.signal ?? undefined,
        respond: body => resolve(new Response(JSON.stringify(body), { status: 200 })),
      });
    }));
    host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it("drops a delayed page reply/activity for A and keeps B's reply and active controls", async () => {
    await show();
    await ask("page", "Private context from A");
    const a = chat()[0];
    expect(a.body).toMatchObject({ projectId: "project-a" });
    await show("project-b");
    expect(a.signal?.aborted).toBe(true);
    expect(host.textContent).not.toContain("Private context from A");
    expect(host.textContent).not.toContain("legacy account-wide note");
    await ask("page", "Fresh question for B");
    const b = chat()[1];
    expect(b.body).toMatchObject({ projectId: "project-b", messages: [] });
    await reply(b, "Current reply for B");
    const priorActivity = calls.find(c => c.url.endsWith("/project-a/activity"))!;
    expect(priorActivity.signal?.aborted).toBe(true);
    await act(async () => {
      priorActivity.respond({ ok: true, events: [{ label: "A-only recent activity", occurredAt: "2026-12-11" }] });
    });
    await reply(a, "Late answer from A");
    expect(host.textContent).toContain("Current reply for B");
    expect(host.textContent).not.toMatch(/Late answer from A|A-only recent activity/);
    expect(fixture.stats).toHaveBeenCalledTimes(1);
    expect(fixture.persist).not.toHaveBeenCalled();
  });

  it("shares same-project history between page and pane without sending A's context to B", async () => {
    await show();
    await ask("pane", "Question in A's pane");
    const a = chat()[0];
    await reply(a, "Same project answer");
    expect(panel("page").textContent).toContain("Same project answer");
    expect(panel("pane").textContent).toContain("Same project answer");
    await show("project-b");
    expect(host.textContent).not.toContain("Same project answer");
    await ask("pane", "Question in B's pane");
    const b = chat()[1];
    expect(b.body).toMatchObject({ projectId: "project-b", messages: [] });
    await show("project-a");
    await reply(b, "Stale B reply");
    expect(b.signal?.aborted).toBe(true);
    expect(panel("page").textContent).toContain("Same project answer");
    expect(host.textContent).not.toContain("Stale B reply");
  });
  it("does not forward a panel prompt opened on A after the app switches to B during auth", async () => {
    let resolveAuth: (() => void) | undefined;
    fixture.auth
      .mockResolvedValueOnce({ data: { user: { id: "owner" } } })
      .mockImplementationOnce(() => new Promise(resolve => {
        resolveAuth = () => resolve({ data: { user: { id: "owner" } } });
      }));
    const req = { kind: "coach" as const, key: 2, prompt: "Auto prompt belongs to A" };
    await show("project-a", false);
    await show("project-a", true, req);
    await show("project-b", true, req);
    await act(async () => { resolveAuth?.(); });
    expect(typeof resolveAuth).toBe("function");
    expect(chat()).toHaveLength(0);
    await ask("pane", "Explicit B question");
    expect(chat()).toHaveLength(1);
    expect(chat()[0].body).toMatchObject({ projectId: "project-b", message: "Explicit B question" });
  });

  it("keeps all quick actions available without clipping and labels the active project", async () => {
    await show("project-a", false);
    expect(panel("page").textContent).toContain("Project: Project A");
    const more = Array.from(panel("page").querySelectorAll("button")).find(b=>b.textContent?.includes("More actions"))!;
    expect(more.getAttribute("aria-expanded")).toBe("false");
    expect(panel("page").textContent).not.toContain("Export my intelligence data");
    await act(async()=>more.click());
    expect(more.getAttribute("aria-expanded")).toBe("true");
    expect(panel("page").textContent).toContain("Export my intelligence data");
  });
  it("does not claim research or preserve simulated reasoning while awaiting a reply", async () => {
    await show("project-a", false);
    await ask("page", "Research competitors");
    expect(panel("page").textContent).toContain("Preparing a reply");
    expect(panel("page").textContent).not.toContain("Searching the web for this");
    await reply(chat()[0], "Actual reply");
    expect(panel("page").textContent).toContain("Actual reply");
    expect(panel("page").textContent).not.toContain("How I got here");
  });
});
