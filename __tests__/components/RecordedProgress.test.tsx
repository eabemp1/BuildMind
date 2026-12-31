// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { RecordedProgress } from "@/app/progress/components/RecordedProgress";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as unknown as { React: typeof React }).React = React;

it("shows the first saved check-in, never displays another project's work, and handles retry", async () => {
  const projectA = "11111111-1111-4111-8111-111111111111";
  const projectB = "22222222-2222-4222-8222-222222222222";
  const data = { checkins: [{ day: "2026-12-31", title: "Test onboarding", label: "Reported complete", suggestedStep: "Review the result." }], reflections: [] };
  let resolveOld!: (res: Response) => void;
  const delayed = new Promise<Response>(resolve => { resolveOld = resolve; });
  const fetcher = vi.fn()
    .mockResolvedValueOnce(new Response(JSON.stringify(data)))
    .mockReturnValueOnce(delayed)
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(new Response(JSON.stringify({ checkins: [], reflections: [] })));
  vi.stubGlobal("fetch", fetcher);
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<RecordedProgress projectId={null} />); });
    expect(fetcher).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Choose a project");
    await act(async () => { root.render(<RecordedProgress projectId={projectA} />); });
    expect(host.textContent).toContain("Test onboarding");
    expect(host.textContent).toContain("not independently verified");
    await act(async () => { root.render(<RecordedProgress projectId={projectB} />); });
    expect(host.textContent).not.toContain("Test onboarding");
    await act(async () => { root.render(<RecordedProgress projectId={projectA} />); });
    expect(host.textContent).toContain("Could not load recorded work");
    await act(async () => { resolveOld(new Response(JSON.stringify({ ...data, checkins: [{ ...data.checkins[0], title: "Other project secret" }] }))); });
    expect(host.textContent).not.toContain("Other project secret");
    await act(async () => { host.querySelector("button")?.click(); });
    expect(host.textContent).toContain("No saved check-ins or dated reflections");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("hydrates safely when the browser already knows an active project but the server does not", async () => {
  const project = "11111111-1111-4111-8111-111111111111";
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ checkins: [], reflections: [] }))));
  const host = document.createElement("div");
  const onRecoverableError = vi.fn();
  host.innerHTML = renderToString(<RecordedProgress projectId={null} />);
  expect(host.textContent).toContain("Loading recorded work");
  expect(host.textContent).not.toContain("Choose a project");
  let root: ReturnType<typeof hydrateRoot> | undefined;
  try {
    await act(async () => { root = hydrateRoot(host, <RecordedProgress projectId={project} />, { onRecoverableError }); });
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(host.textContent).toContain("No saved check-ins or dated reflections");
  } finally {
    if (root) await act(async () => root!.unmount());
    vi.unstubAllGlobals();
  }
});
