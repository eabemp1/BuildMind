// @vitest-environment jsdom
import React, { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import PostHogSnapshotCard from "@/components/integrations/PostHogSnapshotCard";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
beforeEach(() => { host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
async function mount() { await act(async () => root.render(<PostHogSnapshotCard />)); }
const button = (text: string) => [...host.querySelectorAll("button")].find(el => el.textContent === text)!;
const field = (text: string) => [...host.querySelectorAll("label")].find(el => el.textContent?.startsWith(text))!.querySelector("input, select") as HTMLInputElement | HTMLSelectElement;
async function fill(text: string, value: string) {
  await act(async () => {
    const el = field(text);
    const select = el instanceof HTMLSelectElement;
    Object.getOwnPropertyDescriptor(select ? HTMLSelectElement.prototype : HTMLInputElement.prototype, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event(select ? "change" : "input", { bubbles: true }));
  });
}
const click = (text: string) => act(async () => button(text).click());

describe("PostHog snapshot Settings", () => {
  it("only imports after an explicit submit, keeps zero scoped to pageviews, and removes the selected snapshot", async () => {
    const project = { id: "b1", name: "Calico Books" };
    const key = "phx_FAKE_NEVER_REAL_123";
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") return new Response(JSON.stringify({ snapshot: { region: "eu", posthogProjectId: "47", importedAt: "2026-12-15T09:00:00Z", start: "2026-12-08", end: "2026-12-15", pageviews: 0, distinctPageviewIds: 0 } }));
      if (init?.method === "DELETE") return new Response(JSON.stringify({ ok: true }));
      if (url.includes("projectId")) return new Response(JSON.stringify({ snapshot: null }));
      return new Response(JSON.stringify({ projects: [project] }));
    });
    vi.stubGlobal("fetch", fetcher);
    await mount();
    await click("Set up PostHog snapshot");
    await fill("BuildMind project", project.id);
    await fill("PostHog Cloud region", "eu");
    await fill("PostHog project ID", "47");
    await fill("PostHog read key", key);
    expect(fetcher.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
    await click("Import PostHog snapshot");
    expect(host.textContent).toContain("0 tracked pageviews");
    expect(host.textContent).toContain("distinct tracking IDs");
    expect(host.textContent).toContain("may include preview and other hosts");
    expect(host.textContent).toContain("Check that pageview tracking is installed");
    expect(field("PostHog read key").value).toBe("");
    expect(fetcher.mock.calls.find(([, init]) => init?.method === "POST")?.[1]?.body).toBe(JSON.stringify({buildmindProjectId: "b1", region: "eu", project: "47", token: key}));
    await click("Remove saved snapshot");
    expect(host.textContent).toContain("Snapshot removed.");
    expect(host.textContent).not.toContain("0 tracked pageviews");
    expect(fetcher.mock.calls.find(([, init]) => init?.method === "DELETE")?.[0]).toContain("projectId=b1");
  });
  it("lets owners remove a saved snapshot when new imports are disabled", async () => {
    const project = { id: "b1", name: "Calico Books" };
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "DELETE") return new Response(JSON.stringify({ ok: true }));
      if (url.includes("projectId")) return new Response(JSON.stringify({ snapshot: { region: "eu", posthogProjectId: "47", importedAt: "2026-12-15T09:00:00Z", start: "2026-12-08", end: "2026-12-15", pageviews: 2, distinctPageviewIds: 1 } }));
      return new Response(JSON.stringify({ projects: [project], importsEnabled: false }));
    });
    vi.stubGlobal("fetch", fetcher);
    await mount();
    await click("Manage saved PostHog snapshot");
    await fill("BuildMind project", project.id);
    expect(host.querySelector("form")).toBeNull();
    expect(host.textContent).toContain("2 tracked pageviews");
    await click("Remove saved snapshot");
    expect(host.textContent).toContain("Snapshot removed.");
    expect(fetcher.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
  });
  it("renders no setup entry for a disabled rollout", async () => {
    const fetcher = vi.fn(async () => new Response("", {status: 404}));
    vi.stubGlobal("fetch", fetcher);
    await mount();
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    expect(host.textContent).toBe("");
  });
});
