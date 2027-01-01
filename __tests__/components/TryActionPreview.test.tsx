// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { customerKit, KIT, limitField, adapt, briefFor, recommendation, outcomes, type Outcome } from "@/lib/preview/customerKit";
import TryPage from "@/app/try/page";
import { trackActionPreviewStep } from "@/lib/funnel/source";
import { SAMPLE_STAGES } from "@/lib/preview/stageSample";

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

const button = (label:string) => [...host.querySelectorAll("button")].find(b=>b.textContent?.trim()===label)!;
const click = (label:string) => act(async()=>{ button(label).click(); });
const sample = () => click("Use sample startup");
const text = (id: string) => host.querySelector("#"+id)?.textContent;
async function enter(id: string, value: string) {
  const el = host.querySelector<HTMLInputElement | HTMLTextAreaElement>("#"+id)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("local Reflexion demo", () => {
  it("offers the sample immediately and distinguishes all five exercises", async () => {
    expect(host.textContent).toContain("no live AI");
    expect(track.mock.calls).toEqual([["action_preview_view"]]);
    for (const [i,s] of SAMPLE_STAGES.entries()) {
      await click(s);
      expect(stage(s).getAttribute("aria-pressed")).toBe("true");
      await sample();
      expect(text("draft-label")).toBe(KIT[s].title);
      expect(text("sample-action")).toBe(recommendation(briefFor(s)).action);
      expect(draft().value).toBe(customerKit(s));
      expect(draft().value).toMatch([/workaround/,/Pass if/,/First pause/,/Conversion/,/Monthly cost/][i]);
      expect(customerKit(s,"  ","\n")).toBe(customerKit(s));
      expect(customerKit(s,"Designers")).not.toMatch(/tutors|lesson/i);
      expect(customerKit(s,"","Learn X")).toContain("Learn X");
      await click("Edit context");
    }
    expect(host.querySelectorAll('a[href="/auth/login?tab=signup"]')).toHaveLength(2);
    expect(host.querySelector('a[href="/break"]')).not.toBeNull();
  });
  it("changes the next move and rationale for every stage and outcome", () => {
    const all = new Set<string>();
    for (const stage of SAMPLE_STAGES) {
      const brief = briefFor(stage,"Bookshops","Find a bottleneck","Order tracker");
      const explanations = new Set<string>();
      for (const key of Object.keys(outcomes) as Outcome[]) {
        const branch = adapt(brief,key);
        expect(branch.next).not.toBe(recommendation(brief).action);
        expect(branch.audience).toBe("Bookshops");
        expect(branch.goal).toBe("Find a bottleneck");
        explanations.add(branch.reason);
        all.add(branch.next);
      }
      expect(explanations.size).toBe(6);
    }
    expect(all.size).toBe(30);
  });
  it("uses explicit startup context without silently inventing a market", () => {
    const invoice = briefFor("Launch","","","Daily helps makers to prepare an invoice.");
    expect(invoice.group).toBe("makers");
    expect(recommendation(invoice).action).toContain("prepare an invoice");
    expect(recommendation(briefFor("Launch","","","Inventory tool for shops")).action).toContain("restocking");
    const decision = briefFor("Idea","","","BuildMind helps founders decide what to do next.");
    expect(decision.group).toBe("founders");
    expect(decision.task).toBe("decide what to do next");
    expect(briefFor("Launch","","","A product for musicians","book a studio").task).toBe("book a studio");
    expect(briefFor("Idea","","","未知").group).toBe("one intended user");
    expect(limitField("a🥭",2)).toBe("a");
  });
  it("keeps markup literal, bounds inputs and excludes them from tracking and URLs", async () => {
    const literal = '<img src=x onerror=alert(1)> 🥭 $&';
    await enter("kit-description",literal);
    await enter("kit-audience","y".repeat(320));
    await enter("kit-goal","x".repeat(500));
    await click("Show my action");
    expect(draft().value).toContain(literal);
    expect(draft().value).toContain("y".repeat(80));
    expect(draft().value).not.toContain("x".repeat(141));
    expect(host.querySelector("img")).toBeNull();
    for(const cls of ["ph-no-capture","ph-mask","ph-ignore-input","rr-block","rr-mask"]) expect(draft().classList.contains(cls)).toBe(true);
    expect(draft().getAttribute("autocomplete")).toBe("off");
    await click("Copy draft");
    await click("Copy draft");
    expect(writeText).toHaveBeenCalledWith(draft().value);
    expect(track.mock.calls).toEqual([["action_preview_view"],["action_preview_copy"]]);
    expect([...host.querySelectorAll("a")].some(a=>a.href.includes("onerror"))).toBe(false);
  });
  it("does not classify a copy as a result or carry a result to another brief", async () => {
    await sample();
    await click("Copy draft");
    await click("Reflect and adapt");
    expect(text("adapted-action")).toBeUndefined();
    await click("No reply");
    await enter("observation","Private observation");
    const first = text("adapted-action");
    await click("Positive response");
    expect(text("adapted-action")).not.toBe(first);
    await click("Edit context");
    await click("Growth");
    await sample();
    await click("Reflect and adapt");
    expect(text("adapted-action")).toBeUndefined();
    expect(draft().value).toBe("");
    expect(track.mock.calls).toEqual([["action_preview_view"],["action_preview_copy"]]);
  });
  it("preserves edits per stage, protects stale work and supports undo", async () => {
    await sample(); await edit("Edited guide");
    await click("Edit context"); await click("Launch"); await sample();
    expect(draft().value).not.toBe("Edited guide");
    await click("Edit context"); await click("Idea");
    await enter("kit-description","Scheduling for clinics");
    await click("Show my action");
    expect(draft().value).toBe("Edited guide");
    expect(button("Reflect and adapt").disabled).toBe(true);
    await click("Use updated draft"); await click("Keep edits");
    expect(draft().value).toBe("Edited guide");
    await click("Use updated draft"); await click("Replace edits");
    expect(draft().value).toContain("clinics");
    await click("Undo reset");
    expect(draft().value).toBe("Edited guide");
    await edit(""); expect(copy().disabled).toBe(true);
    await click("Start over"); await click("Clear everything"); await sample();
    expect(draft().value).toBe(customerKit("Idea"));
  });
  it("ignores a stale clipboard response", async () => {
    await sample();
    let resolve!: () => void;
    writeText.mockImplementationOnce(()=>new Promise<void>(r=>{resolve=r;}));
    await click("Copy draft"); await click("Edit context"); await click("Launch"); await sample();
    await act(async()=>resolve());
    expect(host.querySelector('[role="status"]')?.textContent).toBe("");
    expect(track.mock.calls).toEqual([["action_preview_view"]]);
  });
  it("selects text on denial or missing clipboard and file support", async () => {
    await sample();
    writeText.mockRejectedValueOnce(new Error("denied"));
    await click("Copy draft");
    expect(document.activeElement).toBe(draft());
    expect(draft().selectionEnd).toBe(draft().value.length);
    Reflect.deleteProperty(navigator,"clipboard");
    await click("Copy draft"); expect(draft().selectionStart).toBe(0);
    const old = URL.createObjectURL;
    try {
      URL.createObjectURL=()=>{throw Error("unsupported");};
      await click("Save .txt");
      expect(host.querySelector('[role="status"]')?.textContent).toContain("Download unavailable");
    } finally { URL.createObjectURL=old; }
    expect(track.mock.calls).toEqual([["action_preview_view"]]);
  });
});
