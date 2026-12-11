// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { lookupCheckInReceipt, PendingCheckInReceipt, type PendingTodayCheckIn } from "@/app/today/components/PendingCheckInReceipt";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as unknown as { React: typeof React }).React = React;

it("checks the stored Sunday receipt after Monday shows a replacement task", async () => {
  const pending: PendingTodayCheckIn = {
    scope: "fixture", createdAt: 10, dayKey: "2026-12-13", projectId: "project-1",
    taskTitle: "Original Sunday task", operationId: "original-uuid", stage: "Idea",
    outcome: "partial", log_row_id: null, recommendation_id: "original-rec",
  };
  const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true })));
  vi.stubGlobal("fetch", fetcher);
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    const check = vi.fn((attempt: PendingTodayCheckIn) => lookupCheckInReceipt(attempt));
    const view = (task: string, projectId = pending.projectId) => <><div>{task}</div>
      <PendingCheckInReceipt pending={pending} activeProjectId={projectId}
        busy={false} mayDismiss={false} onCheck={check} onDismiss={() => {}} /></>;
    await act(async () => { root.render(view("Original Sunday task")); });
    await act(async () => { root.render(view("Monday replacement task")); });
    expect(host.textContent).toContain("Monday replacement task");
    expect(host.textContent).toContain("2026-12-13): Original Sunday task");
    await act(async () => { host.querySelector("button")?.click(); });
    expect(check).toHaveBeenCalledWith(pending);
    expect(fetcher).toHaveBeenCalledOnce();
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({
      confirmOnly: true, dayKey: pending.dayKey, projectId: pending.projectId, taskTitle: pending.taskTitle,
      operationId: pending.operationId, stage: pending.stage, outcome: pending.outcome,
      log_row_id: null, recommendation_id: pending.recommendation_id,
    });
    await act(async () => { root.render(view("Different project task", "project-2")); });
    expect(host.querySelector("button")).toBeNull();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
