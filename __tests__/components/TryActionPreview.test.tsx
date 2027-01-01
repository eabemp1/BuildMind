// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { customerKit, KIT, limitField } from "@/lib/preview/customerKit";
import TryPage from "@/app/try/page";
import { trackActionPreviewStep } from "@/lib/funnel/source";
import { SAMPLE_STAGES, STAGE_SAMPLES } from "@/lib/preview/stageSample";

vi.mock("@/components/layout/logo", () => ({ BrandMark: () => null }));
vi.mock("@/lib/funnel/source", () => ({ trackActionPreviewStep: vi.fn() }));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as unknown as { React: typeof React }).React = React;

let host: HTMLElement;
let root: Root;
let writeText: ReturnType<typeof vi.fn>;
const track = vi.mocked(trackActionPreviewStep);
const stage = (s: string) => [...host.querySelectorAll<HTMLButtonElement>("button[aria-pressed]")].find(b => b.textContent === s)!;
const draft = () => host.querySelector<HTMLTextAreaElement>("textarea")!;
const copy = () => [...host.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.includes("Copy draft"))!;
async function edit(value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(draft(), value);
    draft().dispatchEvent(new Event("input", { bubbles: true }));
  });
}
beforeEach(async () => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  track.mockClear();
  await act(async () => { root.render(<TryPage />); });
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  Reflect.deleteProperty(navigator, "clipboard");
});

describe("public founder action sample", () => {
  it("shows a fixed free useful example and all five stages, with real outcome distinctions", async () => {
    expect(host.textContent).toContain("not an AI-generated recommendation");
    // Protect edited founder text from both autocapture and default session replay.
    for (const cls of ["ph-no-capture", "ph-mask", "ph-ignore-input", "rr-block", "rr-mask"]) expect(draft().classList.contains(cls)).toBe(true);
    expect(track.mock.calls).toEqual([["action_preview_view"]]);
    for (const s of SAMPLE_STAGES) {
      await act(async () => stage(s)!.click());
      expect(stage(s)?.getAttribute("aria-pressed")).toBe("true");
      expect(host.querySelector("#sample-action")?.textContent).toBe(STAGE_SAMPLES[s].action);
      expect(draft().value).toBe(customerKit(s));
      expect(host.querySelector("details")?.textContent).toContain(STAGE_SAMPLES[s].draft);
      expect(host.querySelector("#draft-label")?.textContent).toBe(KIT[s].title);
      expect(host.textContent).toContain(STAGE_SAMPLES[s].evidence);
    }
    expect(host.querySelectorAll('a[href="/auth/login?tab=signup"]')).toHaveLength(2);
    expect(host.querySelector('a[href="/break"]')).not.toBeNull();
  });
  it("copies edited text, preserves stage-local drafts and emits one copy event without content", async () => {
    await edit("An edited synthetic draft");
    await act(async () => copy().click());
    expect(writeText).toHaveBeenCalledWith("An edited synthetic draft");
    expect(host.querySelector('[role="status"]')?.textContent).toContain("Copied.");
    await act(async () => copy().click());
    await act(async () => stage("Growth")!.click());
    expect(host.querySelector('[role="status"]')?.textContent).toBe("");
    await act(async () => stage("Idea")!.click());
    expect(draft().value).toBe("An edited synthetic draft");
    expect(track.mock.calls).toEqual([["action_preview_view"], ["action_preview_copy"]]);
  });
  it("never claims success when clipboard fails and selects the draft instead", async () => {
    writeText.mockRejectedValueOnce(new Error("denied"));
    await act(async () => copy().click());
    expect(host.querySelector('[role="status"]')?.textContent).toContain("Couldn’t copy automatically");
    expect(document.activeElement).toBe(draft());
    expect(draft().selectionStart).toBe(0);
    expect(draft().selectionEnd).toBe(draft().value.length);
    expect(track.mock.calls).toEqual([["action_preview_view"]]);
  });
  it("does not show a stale clipboard success after a stage switch or allow copying empty edits", async () => {
    let resolve!: () => void;
    writeText.mockImplementationOnce(() => new Promise<void>(r => { resolve = r; }));
    await act(async () => copy().click());
    await act(async () => stage("Revenue")!.click());
    await act(async () => resolve());
    expect(host.querySelector('[role="status"]')?.textContent).toBe("");
    await edit("  ");
    expect(copy().disabled).toBe(true);
  });
});

async function enter(id: string, value: string) {
  const input = host.querySelector<HTMLInputElement>("#kit-" + id)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const clickButton = (label: string) => act(async () => {
  [...host.querySelectorAll("button")].find(b => b.textContent?.includes(label))!.click();
});

describe("first customer toolkit", () => {
  it("provides five actionable defaults and handles whitespace and partial context", () => {
    const actions = [/5\. What did you do/, /Tuesday or Thursday/, /\[product link\]/, /48 hours/, /\[amount\]/];
    SAMPLE_STAGES.forEach((s, i) => {
      expect(customerKit(s, "  ", "\n")).toMatch(actions[i]);
      expect(customerKit(s, "  ", "\n")).toBe(customerKit(s));
      expect(customerKit(s, "Designers")).not.toMatch(/tutors|lesson/i);
      expect(customerKit(s, "", "Learn X")).toContain("Learn X");
    });
  });

  it("keeps optional fields private and copies only the edited stage text", async () => {
    const literal = '<img src=x onerror=alert(1)> 🥭 $&';
    await enter("audience", literal);
    await enter("goal", "了解需求 • Accra");
    for (const s of SAMPLE_STAGES) {
      await act(async () => stage(s).click());
      expect(draft().value).toContain(literal);
      expect(draft().value).toContain("了解需求 • Accra");
      expect(host.querySelector("img")).toBeNull();
    }
    for (const field of host.querySelectorAll("input,textarea")) {
      expect(field.classList.contains("ph-no-capture")).toBe(true);
      expect(field.classList.contains("rr-block")).toBe(true);
      expect(field.getAttribute("autocomplete")).toBe("off");
    }
    await clickButton("Copy draft");
    expect(writeText).toHaveBeenCalledWith(draft().value);
    expect(track.mock.calls).toEqual([["action_preview_view"], ["action_preview_copy"]]);
    expect([...host.querySelectorAll("a")].some(a => a.href.includes("Accra"))).toBe(false);
  });

  it("bounds pasted context without splitting Unicode or treating it as markup", async () => {
    expect(limitField("a🥭", 2)).toBe("a");
    await enter("audience", "y".repeat(300));
    await enter("goal", "x".repeat(500));
    expect(draft().value).toContain("y".repeat(80));
    expect(draft().value).not.toContain("y".repeat(81));
    expect(draft().value).not.toContain("x".repeat(141));
  });

  it("does not overwrite manual edits, including a deliberately cleared field", async () => {
    await edit("Interview A");
    await enter("audience", "Makers");
    expect(draft().value).toBe("Interview A");
    await clickButton("Use updated draft");
    expect(draft().value).toContain("Makers");
    await clickButton("Undo reset");
    expect(draft().value).toBe("Interview A");
    await edit("");
    await enter("goal", "Find out why");
    expect(draft().value).toBe("");
    expect(copy().disabled).toBe(true);
    expect(host.querySelectorAll("button:disabled")).toHaveLength(2);
  });

  it("falls back to selected text with absent clipboard or file support", async () => {
    Reflect.deleteProperty(navigator, "clipboard");
    await clickButton("Copy draft");
    expect(draft().selectionEnd).toBe(draft().value.length);
    const old = URL.createObjectURL;
    try {
      URL.createObjectURL = () => { throw Error("unavailable"); };
      await clickButton("Save .txt");
      expect(host.querySelector('[role="status"]')?.textContent).toContain("Download unavailable");
      expect(document.activeElement).toBe(draft());
      expect(track.mock.calls).toEqual([["action_preview_view"]]);
    } finally { URL.createObjectURL = old; }
  });
});
