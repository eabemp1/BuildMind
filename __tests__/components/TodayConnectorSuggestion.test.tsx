// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import TodayConnectorSuggestion from "@/components/today/TodayConnectorSuggestion";
import { storage } from "@/lib/storage";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
let fetchStatus: ReturnType<typeof vi.fn>;
const props = { userId: "founder", projectId: "one", task: "Review which search terms receive impressions but few clicks in Search Console" };
const res = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
const ready = { searchConsole: false, suggestionReady: { search_console: true, linear: true } };
async function render(p = props) { await act(async () => { root.render(<TodayConnectorSuggestion {...p} />); }); }
beforeEach(() => {
  storage.onSignIn("founder");
  window.localStorage.clear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  fetchStatus = vi.fn(async () => res(ready));
  vi.stubGlobal("fetch", fetchStatus);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
describe("one optional connector under Today", () => {
  it("shows the relevant scope and takes no connector action before a click", async () => {
    await render();
    expect(host.querySelectorAll("aside")).toHaveLength(1);
    expect(host.querySelector("a")?.getAttribute("href")).toBe("/api/integrations/search-console/connect?return=/today");
    expect(host.textContent).toContain("queries");
    expect(fetchStatus.mock.calls.map(([url]) => url)).toEqual(["/api/integrations/status"]);
  });
  it("dismisses just this project/task, including after returning from another task", async () => {
    await render();
    await act(async () => { host.querySelector("button")?.click(); });
    expect(host.querySelector("aside")).toBeNull();
    await render({ ...props, projectId: "two" });
    expect(host.querySelector("aside")).not.toBeNull();
    await render();
    expect(host.querySelector("aside")).toBeNull();
    expect(fetchStatus).toHaveBeenCalledTimes(2);
  });
  it("ignores a slow response when the active task changes", async () => {
    let resolve = (_r: Response) => {};
    fetchStatus.mockImplementationOnce(() => new Promise<Response>((r) => { resolve = r; }));
    await render();
    await render({ ...props, task: "Triage the Linear issues blocking release" });
    expect(host.textContent).toContain("Connect Linear");
    await act(async () => { resolve(res(ready)); });
    expect(host.textContent).not.toContain("Connect Search Console");
  });
  it("nothing appears for a generic task, failed status, or connected source", async () => {
    await render({ ...props, task: "Speak to one founder" });
    expect(fetchStatus).toHaveBeenCalledTimes(0);
    fetchStatus.mockImplementationOnce(async () => res({ error: "DB unavailable" }, 503));
    await render();
    expect(host.querySelector("aside")).toBeNull();
    fetchStatus.mockImplementationOnce(async () => res({ ...ready, searchConsole: true }));
    await render({ ...props, projectId: "two" });
    expect(host.querySelector("aside")).toBeNull();
  });
});
