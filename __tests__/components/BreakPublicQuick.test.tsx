// @vitest-environment jsdom
import React, { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import BreakPublicPage from "@/app/break/page";

vi.mock("@/components/layout/logo", () => ({ BrandMark: () => null }));
vi.mock("@/components/break/SampleOutputs", () => ({ default: () => null }));
vi.mock("@/lib/funnel/source", () => ({ trackTeardownStep: vi.fn() }));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as unknown as { React: typeof React }).React = React;

let host: HTMLDivElement;
let root: Root;
let reply: Response;
const fetcher = vi.fn(async () => reply);
const ideaText = "A scheduling tool for independent barbers in Accra";

beforeEach(async () => {
  fetcher.mockClear();
  vi.stubGlobal("fetch", fetcher);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(<BreakPublicPage />); });
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); localStorage.clear(); vi.unstubAllGlobals(); });

async function submitIdea() {
  await act(async () => {
    const input = host.querySelector("textarea")!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, ideaText);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { host.querySelector('button[type="submit"]')!.click(); });
}

describe("public quick Break result presentation", () => {
  it("preserves the input and offers retry without a score when no assessment returned", async () => {
    reply = Response.json({ success: false, status: "retry", error: "The quick analysis did not finish." }, { status: 503 });
    await submitIdea();
    expect(host.querySelector("textarea")?.value).toBe(ideaText);
    expect(host.querySelector('button[type="submit"]')?.textContent).toBe("Try again");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("did not finish");
    expect(host.querySelector('[aria-label^="Heuristic score"]')).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("names partial results and does not save them over the last evidence scan", async () => {
    reply = Response.json({ success: true, status: "partial", preview: false, data: {
      verdict: "Ask whether schedule changes are a problem.",
      kill_reasons: ["The pain might not be frequent."], survive_reasons: [],
      brutal_advice: "Talk to one barber.", differentiation_plan: [], survival_probability: 40,
    } });
    await submitIdea();
    expect(host.querySelector('[role="status"]')?.textContent).toContain("not market evidence");
    expect(host.textContent).toContain("Ask whether schedule changes are a problem.");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
