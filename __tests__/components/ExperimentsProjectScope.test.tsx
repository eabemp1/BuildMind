// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import ExperimentsPage from "@/app/(dashboard)/experiments/page";

const scope = vi.hoisted(() => ({ project: "project-a" }));
vi.mock("@/lib/queries", () => ({ useActiveProjectId: () => scope.project }));

afterEach(() => vi.unstubAllGlobals());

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
