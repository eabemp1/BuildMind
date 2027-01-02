// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import EvidenceDraftView from "@/components/work/EvidenceDraftView";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
describe("project-linked Work test worksheet", () => {
  let host: HTMLDivElement;
  let root: Root;
  const fetcher = vi.fn();
  const clipboard = vi.fn(async (_text: string) => {});
  const back = vi.fn();
  beforeEach(() => {
    host = document.createElement("div"); document.body.append(host); root = createRoot(host);
    vi.stubGlobal("fetch", fetcher);
    clipboard.mockReset(); clipboard.mockResolvedValue(undefined); back.mockClear(); fetcher.mockClear();
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: clipboard } });
  });
  afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
  async function render(project = "Cedar", linked = true, text = "Action: Contact five founders.\nWhat to record: Replies.") {
    await act(async () => root.render(<EvidenceDraftView title="Test from experiment evidence" text={text} projectName={project} projectLinked={linked} onBack={back} />));
  }
  function button(name: string) { return Array.from(host.querySelectorAll("button")).find(b => b.textContent === name)!; }
  async function click(name: string) { await act(async () => button(name).click()); }
  async function fill(label: string, value: string) {
    const el = Array.from(host.querySelectorAll("label")).find(l => l.firstChild?.textContent?.trim() === label)?.querySelector("input,textarea") as HTMLInputElement | HTMLTextAreaElement;
    const proto = el.tagName === "INPUT" ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
    await act(async () => {
      Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  it("records, calculates, reviews and copies real reported observations with no API request", async () => {
    await render();
    await click("Open test worksheet");
    expect(button("Review notes").disabled).toBe(true);
    await fill("Attempts made", "5");
    await fill("Attempts with desired result", "6");
    expect(host.textContent).toContain("Desired results cannot exceed");
    expect(button("Review notes").disabled).toBe(true);
    await fill("Attempts with desired result", "2");
    await fill("What did you actually observe?", "Two replied.");
    expect(host.textContent).toContain("40.0%");
    await click("Review notes");
    const report = host.querySelector("textarea[readonly]") as HTMLTextAreaElement;
    expect(report.getAttribute("aria-label")).toBe("Notes for reflection");
    expect(report.value).toContain("Project: Cedar");
    expect(report.value).toContain("Two replied.");
    await click("Copy notes");
    expect(clipboard).toHaveBeenCalledWith(report.value);
    expect(fetcher).not.toHaveBeenCalled();
    await fill("What did you actually observe?", "Three replied; counts need checking.");
    expect(host.querySelector("textarea[readonly]")).toBeNull();
  });
  it("keeps the manual report available after clipboard failure and cancels accidental leave", async () => {
    await render();
    await click("Open test worksheet");
    await fill("What did you actually observe?", "No example observed.");
    clipboard.mockRejectedValueOnce(new Error("Denied"));
    await click("Review notes");
    await click("Copy notes");
    expect(host.textContent).toContain("Automatic copy failed");
    await click("Select notes");
    const report = host.querySelector("textarea[readonly]") as HTMLTextAreaElement;
    expect(document.activeElement).toBe(report);
    expect(report.selectionEnd).toBe(report.value.length);
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    await click("Back to Work");
    expect(back).not.toHaveBeenCalled();
    expect(report.value).toContain("No example observed.");
    await click("Back to Work");
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(back).toHaveBeenCalledTimes(1);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("resets notes on a changed source and never exposes the worksheet for unlinked drafts", async () => {
    await render();
    await click("Open test worksheet");
    await fill("What did you actually observe?", "Private Cedar note.");
    await render("Oak", true, "Action: Test the purchase flow.");
    expect(host.textContent).not.toContain("Private Cedar note.");
    expect(button("Open test worksheet")).toBeTruthy();
    await click("Open test worksheet");
    expect(button("Review notes").disabled).toBe(true);
    await render("Oak", false);
    expect(button("Open test worksheet")).toBeUndefined();
    expect(fetcher).not.toHaveBeenCalled();
  });
});
