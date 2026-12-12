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
