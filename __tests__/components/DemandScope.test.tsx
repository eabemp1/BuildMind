// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DemandCheck } from "@/components/customers/DemandCheck";
const response = (body: unknown, status = 200) => Response.json(body, { status });
const result = (headline: string) => ({ id: headline, status: "done", created_at: "2026-12-27T12:00:00Z", input: { country: "Ghana", city: "Accra", customer: "Cafe owners", problem: "Track customers" }, result: { headline, themes: [], signals: [] } });
let host: HTMLDivElement; let root: ReturnType<typeof createRoot>;
beforeEach(() => { vi.stubGlobal("React", React); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
const render = (projectId: string, city = "Accra") => act(async () => root.render(<DemandCheck projectId={projectId} country="Ghana" city={city} customer="Cafe owners" defaultProblem="Track customers" />));
describe("Demand Check project and request identity", () => {
  it("drops an old project response after switching", async () => {
    let finish!: (r: Response) => void;
    vi.stubGlobal("fetch", vi.fn((url: string) => url.includes("projectId=A") ? new Promise<Response>(resolve => { finish = resolve; }) : Promise.resolve(response(url.includes("projectId=B") ? { ok: true, run: result("B only") } : { ok: true, links: [] }))));
    await render("A");
    expect(host.textContent).toContain("Loading your previous check");
    await render("B");
    expect(host.textContent).toContain("B only");
    await act(async () => finish(response({ ok: true, run: result("A must not appear") })));
    expect(host.textContent).toContain("B only");
    expect(host.textContent).not.toContain("A must not appear");
  });
  it("labels older input and does not turn stale evidence into a sign-up page", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => response({ ok: true, run: result("Earlier check") })));
    await render("A", "Kumasi");
    expect(host.textContent).toContain("Your details have changed");
    expect(host.textContent).toContain("Checked");
    expect(host.textContent).not.toContain("Create sign-up page");
  });
  it("distinguishes unavailable from a confirmed absence", async () => {
    const fetch = vi.fn(async () => response({ ok: false }, 503));
    vi.stubGlobal("fetch", fetch);
    await render("A");
    expect(host.textContent).toContain("Could not load the latest check");
    expect(host.textContent).not.toContain("No saved demand check yet");
    fetch.mockImplementation(async () => response({ ok: true, run: null }));
    await act(async () => Array.from(host.querySelectorAll("button")).find(b => b.textContent === "Retry")!.click());
    expect(host.textContent).toContain("No saved demand check yet");
  });
});
