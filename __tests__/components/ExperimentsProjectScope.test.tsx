// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import ExperimentsPage from "@/app/(dashboard)/experiments/page";

const scope = vi.hoisted(() => ({ project: "project-a" }));
vi.mock("@/lib/queries", () => ({ useActiveProjectId: () => scope.project }));

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("a late evidence update in the previous project cannot reload its data into the current project", async () => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let finish!: (response: Response) => void;
  const delayed = new Promise<Response>((resolve) => { finish = resolve; });
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "PATCH") return delayed;
    const project = new URL(url, location.origin).searchParams.get("projectId");
    return Response.json({ ok: true, experiments: [{
      id: "experiment-" + project, project_id: project, goal: "Experiment for " + project,
      audience: "", hypothesis: "", plan: "", status: "running", decision: null, decision_note: "",
      created_at: "2026-12-01", updated_at: "2026-12-01", loop_stage: "idea",
      evidence: [{ id: "evidence-" + project, note: "Observation for " + project, kind: "observation",
        status: "observed", synthetic: false, source: "", source_date: "2026-12-01", created_at: "2026-12-01" }],
    }] });
  });
  vi.stubGlobal("fetch", fetch);
  const target = document.createElement("div");
  document.body.append(target);
  const root = createRoot(target);
  try {
    await act(async () => root.render(<ExperimentsPage />));
    expect(target.textContent).toContain("Observation for project-a");
    const check = Array.from(target.querySelectorAll("button")).find((button) => button.textContent === "I checked this again today")!;
    await act(async () => { check.click(); });
    scope.project = "project-b";
    await act(async () => root.render(<ExperimentsPage />));
    expect(target.textContent).toContain("Observation for project-b");
    await act(async () => finish(Response.json({ ok: true })));
    expect(target.textContent).toContain("Observation for project-b");
    expect(target.textContent).not.toContain("Observation for project-a");
    expect(fetch.mock.calls.filter(([url, init]) => url.includes("projectId=project-a") && !init?.method)).toHaveLength(1);
  } finally {
    await act(async () => root.unmount());
    target.remove();
  }
});

it("records, corrects and withdraws later customer results without changing a decided experiment", async () => {
  vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-31T00:00:00Z"));
  scope.project = "project-a";
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const experimentId = "10000000-0000-4000-8000-000000000001";
  const originalId = "10000000-0000-4000-8000-000000000002";
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method) return Response.json({ ok: true });
    return Response.json({ ok: true, experiments: [{
      id: experimentId, project_id: "project-a", goal: "Try a different message",
      audience: "", hypothesis: "", plan: "", status: "decided", decision: "change_message", decision_note: "",
      created_at: "2026-12-01", updated_at: "2026-12-02", loop_stage: "idea",
      events: [{ id: originalId, who: "Fictional founder", kind: "declined", detail: "", created_at: "2026-12-01" }],
    }] });
  });
  vi.stubGlobal("fetch", fetch);
  const target = document.createElement("div");
  document.body.append(target);
  const root = createRoot(target);
  const button = (label: string) => Array.from(target.querySelectorAll("button")).find((b) => b.textContent === label)!;
  try {
    await act(async () => root.render(<ExperimentsPage />));
    expect(target.textContent).toContain("Your decision stays the same.");
    const who = target.querySelector<HTMLInputElement>('input[aria-label="Who"]')!;
    const result = target.querySelector<HTMLSelectElement>('select[aria-label="What happened"]')!;
    expect(who).not.toBeNull();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(who, "Another fictional founder");
      who.dispatchEvent(new Event("input", { bubbles: true }));
      result.value = "pilot_agreed";
      result.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => { button("Save").click(); });
    await act(async () => { button("Correct").click(); });
    await act(async () => { button("Save correction").click(); });
    await act(async () => { button("Withdraw").click(); });
    const writes = fetch.mock.calls.filter(([, init]) => init?.method);
    expect(writes.map(([url, init]) => [url, init?.method])).toEqual([
      ["/api/experiments/events", "POST"], ["/api/experiments/events", "POST"], ["/api/experiments/events", "DELETE"],
    ]);
    expect(JSON.parse(String(writes[0][1]?.body))).toMatchObject({
      experimentId, who: "Another fictional founder", kind: "pilot_agreed", clientKey: expect.any(String),
    });
    expect(JSON.parse(String(writes[1][1]?.body))).toMatchObject({ experimentId, correctsId: originalId });
    expect(JSON.parse(String(writes[2][1]?.body))).toMatchObject({ id: originalId });
    expect(target.textContent).toContain("Decision:");
    expect(target.textContent).not.toContain("Make a decision");
  } finally {
    await act(async () => root.unmount());
    target.remove();
  }
});

it.each([
  ["decided", "2026-12-30T23:59:59.999Z", false],
  ["decided", "2026-12-31T00:00:00.000Z", true],
  ["decided", "2027-01-01T00:00:00.000Z", true],
  ["running", "2026-12-30T23:59:59.999Z", false],
  ["running", "2026-12-31T00:00:00.000Z", true],
  ["running", "2027-01-01T00:00:00.000Z", true],
] as const)("%s experiment at %s keeps its actual decision state", async (status, now, expired) => {
  vi.spyOn(Date, "now").mockReturnValue(Date.parse(now));
  scope.project = "project-a";
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({ ok: true, experiments: [{
    id: "experiment-window", project_id: scope.project, goal: "Observe a customer workflow", audience: "",
    hypothesis: "", plan: "", status, decision: status === "decided" ? "change_message" : null, decision_note: "",
    created_at: "2026-12-01T00:00:00.000Z", updated_at: "2026-12-02T00:00:00.000Z", loop_stage: "idea",
    events: [{ id: "reply-1", who: "Synthetic founder", kind: "replied", detail: "", created_at: "2026-12-02T00:00:00.000Z" }],
  }] }));
  vi.stubGlobal("fetch", fetch);
  const target = document.createElement("div");
  document.body.append(target);
  const root = createRoot(target);
  try {
    await act(async () => root.render(<ExperimentsPage />));
    expect(target.textContent?.includes("Day 30 is over.")).toBe(expired);
    expect(target.textContent).toContain("Get a first reply (done)");
    const decisionControl = Array.from(target.querySelectorAll("summary")).find(s => s.textContent === "Make a decision");
    if (status === "decided") {
      expect(target.textContent).toContain("Decision recorded.");
      expect(target.textContent).toContain("Your decision stays the same.");
      expect(target.textContent).toContain("Decision: Change the message");
      expect(target.textContent).not.toContain("Make a decision");
      expect(decisionControl).toBeUndefined();
    } else {
      expect(target.textContent).not.toContain("Decision recorded.");
      expect(target.textContent?.includes("Make a decision: keep going, change something, or stop.")).toBe(expired);
      expect(decisionControl).toBeDefined();
    }
    expect(target.querySelector('input[aria-label="Who"]')).not.toBeNull();
    expect(fetch.mock.calls.some(([, init]) => init?.method)).toBe(false);
  } finally {
    await act(async () => root.unmount());
    target.remove();
  }
});
