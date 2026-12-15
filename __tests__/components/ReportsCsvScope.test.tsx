// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import ReportsPage from "@/app/reports/page";

type ActionRow = { user_id: string; project_id: string | null; action_shown: string; outcome: string; created_at: string };
const fixture = vi.hoisted(() => ({
  project: "project-a" as string | null,
  auth: vi.fn(),
  actions: vi.fn(),
  filters: [] as Array<Record<string, unknown>>,
  downloaded: [] as Blob[],
  projects: [
    { id: "project-a", title: "Project A", startup_stage: "Idea" },
    { id: "project-b", title: "Project B", startup_stage: "MVP" },
  ],
}));

vi.mock("@/lib/queries", () => ({
  selectActiveProject: (summary: typeof fixture.projects, id: string) => summary.find(p => p.id === id),
  useActiveProjectId: () => fixture.project,
  useProjectSummariesQuery: () => ({ data: fixture.projects, isLoading: false }),
  useWeeklyReportMetricsQuery: () => ({ isLoading: false }),
  useFounderScorecardQuery: () => ({}),
}));
vi.mock("@/lib/buildmind", () => ({ computeStartupScore: () => 0 }));
vi.mock("@/lib/scoring", () => ({ getScoreHistory: () => [], syncScoreHistory: async () => {}, syncXP: async () => {} }));
vi.mock("@/lib/plan", () => ({ syncStreakFromServer: async () => {} }));
vi.mock("@/lib/usePlan", () => ({ usePlan: () => ({ plan: "builder" }) }));
vi.mock("@/components/PaywallGate", () => ({ default: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@/components/charts", () => ({ ScoreArc: () => null, Sparkline: () => null, DotCalendar: () => null }));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: { getUser: fixture.auth },
    from: (name: string) => {
      expect(name).toBe("action_logs");
      const filters: Record<string, unknown> = {};
      const q = {
        select: () => q,
        eq: (field: string, value: unknown) => { filters[field] = value; return q; },
        gte: (field: string, value: unknown) => { filters[`gte_${field}`] = value; return q; },
        order: () => {
          fixture.filters.push(filters);
          return fixture.actions(filters);
        },
      };
      return q;
    },
  }),
}));
vi.mock("framer-motion", async () => {
  const r = await import("react");
  const cache: Record<string, React.ComponentType<any>> = {};
  return {
    AnimatePresence: ({ children }: { children: React.ReactNode }) => r.createElement(r.Fragment, null, children),
    motion: new Proxy(cache, {
      get: (target, tag: string) => (target[tag] ??= r.forwardRef<HTMLElement, Record<string, unknown>>(
        ({ initial, animate, exit, transition, ...props }, ref) => r.createElement(tag, { ...props, ref }),
      )),
    }),
  };
});

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: Root;
function fakeRows(filters: Record<string, unknown>) {
  const rows: ActionRow[] = [
    { user_id: "owner", project_id: "project-a", action_shown: "A-only action", outcome: "completed", created_at: new Date().toISOString() },
    { user_id: "owner", project_id: "project-b", action_shown: "B-only action", outcome: "blocked", created_at: new Date().toISOString() },
    { user_id: "owner", project_id: null, action_shown: "Legacy unscoped action", outcome: "completed", created_at: new Date().toISOString() },
    { user_id: "another-owner", project_id: "project-a", action_shown: "Another owner action", outcome: "completed", created_at: new Date().toISOString() },
  ];
  return {
    data: rows.filter(row => Object.entries(filters).every(([key, val]) => key.startsWith("gte_") || row[key as keyof ActionRow] === val)),
    error: null,
  };
}
const tick = async () => {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
};
async function renderPage(project = fixture.project) {
  fixture.project = project;
  await act(async () => { root.render(<ReportsPage />); });
  await tick();
}
async function exportCsv() {
  const button = [...host.querySelectorAll("button")].find(e => e.textContent?.trim() === "Export");
  if (!button) throw Error("Export menu unavailable");
  await act(async () => { button.click(); });
  const csv = [...host.querySelectorAll("button")].find(e => e.textContent?.includes("CSV Spreadsheet"));
  if (!csv) throw Error("CSV item unavailable");
  await act(async () => { csv.click(); });
  await tick();
}
const textOf = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = reject;
  reader.readAsText(blob);
});

describe("Weekly Report CSV exports only the current project's account-scoped actions", () => {
  beforeEach(() => {
    vi.stubGlobal("React", React);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
    vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
    vi.stubGlobal("URL", Object.assign(class extends URL {}, {
      createObjectURL: vi.fn((blob: Blob) => { fixture.downloaded.push(blob); return "blob:report-test"; }),
      revokeObjectURL: vi.fn(),
    }));
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    fixture.auth.mockResolvedValue({ data: { user: { id: "owner" } }, error: null });
    fixture.actions.mockImplementation(async (filters: Record<string, unknown>) => fakeRows(filters));
    fixture.project = "project-a";
    fixture.filters.length = 0;
    fixture.downloaded.length = 0;
    host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.restoreAllMocks();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it("writes the selected project's actual CSV bytes without another project, owner or unscoped row", async () => {
    await renderPage();
    await exportCsv();
    expect(fixture.downloaded).toHaveLength(1);
    const csv = await textOf(fixture.downloaded[0]);
    expect(csv).toContain('"Project","Project A"');
    expect(csv).toContain('"A-only action","completed"');
    expect(csv).not.toMatch(/B-only action|Legacy unscoped action|Another owner action/);
    expect(fixture.filters.at(-1)).toMatchObject({ user_id: "owner", project_id: "project-a" });

    await renderPage("project-b");
    await exportCsv();
    const switched = await textOf(fixture.downloaded[1]);
    expect(switched).toContain('"Project","Project B"');
    expect(switched).toContain('"B-only action","blocked"');
    expect(switched).not.toMatch(/A-only action|Legacy unscoped action|Another owner action/);
    expect(fixture.filters.at(-1)).toMatchObject({ user_id: "owner", project_id: "project-b" });
  });

  it("discards an earlier request when the project changes before the data returns", async () => {
    let finish: (() => void) | undefined;
    fixture.actions.mockImplementation(async (filters: Record<string, unknown>) => {
      if (filters.project_id !== "project-a") return fakeRows(filters);
      return new Promise(resolve => { finish = () => resolve(fakeRows(filters)); });
    });
    await renderPage();
    await exportCsv();
    expect(finish).toBeTypeOf("function");
    expect(fixture.downloaded).toHaveLength(0);
    await renderPage("project-b");
    await act(async () => { finish?.(); });
    expect(fixture.downloaded).toHaveLength(0);
  });

  it("does not claim a download when the scoped database query fails", async () => {
    fixture.actions.mockResolvedValue({ data: null, error: new Error("fixture DB unavailable") });
    await renderPage();
    await exportCsv();
    expect(fixture.downloaded).toHaveLength(0);
    expect(host.querySelector('[role="alert"]')?.textContent).toMatch(/could not export|couldn’t export/i);
    expect(host.textContent).not.toContain("CSV downloaded");
  });

  it("does not reach actions without an authenticated account or selected project", async () => {
    await renderPage(null);
    await exportCsv();
    expect(fixture.downloaded).toHaveLength(0);
    expect(fixture.filters).toHaveLength(0);
    await renderPage("project-a");
    fixture.auth.mockResolvedValue({ data: { user: null }, error: null });
    await exportCsv();
    expect(fixture.downloaded).toHaveLength(0);
    expect(fixture.filters).toHaveLength(0);
  });
});
