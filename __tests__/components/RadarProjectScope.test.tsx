// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({ active: "alpha" }));
vi.mock("@/lib/queries", () => ({ useActiveProjectId: () => h.active }));
vi.mock("@/components/radar/RadarItemCard", () => ({ default: ({ item }: { item: { title: string } }) => <p>{item.title}</p> }));
import RadarPage from "@/app/(dashboard)/radar/page";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as unknown as { React: typeof React }).React = React;
const json = (o: unknown) => new Response(JSON.stringify(o));

afterEach(() => vi.unstubAllGlobals());

describe("Radar current project", () => {
  it("requests the active project and does not let an older response replace the result after switching", async () => {
    let alpha!: (r: Response) => void;
    const fetcher = vi.fn(async (url: string, init?: { body?: string }) => {
      if (url.includes("settings")) return json({ ok: true });
      if (url.includes("discover")) return json({ ok: true, added: [], stats: {} });
      if (url.includes("projectId=alpha")) return new Promise<Response>(resolve => { alpha = resolve; });
      if (url.includes("projectId=bravo")) return json({ ok: true, items: [{ id: "b", title: "Bravo programme" }] });
      return json({ ok: true, items: [{ id: "global", title: "Unassigned programme" }] });
    });
    vi.stubGlobal("fetch", fetcher);
    const host = document.createElement("div"), root = createRoot(host);
    h.active = "alpha";
    try {
      await act(async () => root.render(<RadarPage />));
      expect(fetcher.mock.calls.some(c => c[0].includes("projectId=alpha"))).toBe(true);
      h.active = "bravo";
      await act(async () => root.render(<RadarPage />));
      expect(host.textContent).toContain("Bravo programme");
      await act(async () => alpha(json({ ok: true, items: [{ id: "a", title: "Stale Alpha programme" }] })));
      expect(host.textContent).not.toContain("Stale Alpha programme");
      const discover = Array.from(host.querySelectorAll("button")).find(x => x.textContent === "Find opportunities for me");
      await act(async () => discover?.click());
      const post = fetcher.mock.calls.find(([u]) => u === "/api/radar/discover");
      expect(JSON.parse(post?.[1]?.body ?? "{}").projectId).toBe("bravo");
      const library = Array.from(host.querySelectorAll("button")).find(x => x.textContent === "All tracked items");
      await act(async () => library?.click());
      expect(host.textContent).toContain("Unassigned programme");
    } finally {
      await act(async () => root.unmount());
    }
  });
});
