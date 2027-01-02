// @vitest-environment jsdom
import React, { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import ResultView, { type WorkItem } from "@/components/work/ResultView";
import { SPEC_BY_ID } from "@/lib/work/registry";

vi.mock("@/lib/queries", () => ({ useActiveProjectId: () => "current-project" }));
vi.mock("@/components/today/PublishPage", () => ({ default: () => <p>Publish page</p> }));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const draft = (id = "survey-one", kind = "survey", project = "project-one"): WorkItem => ({
  id, kind, title: "Founder survey", project_id: project, inputs: {},
  payload: { title: "Founder survey", summary: "Ask these questions.", variants: [], needs: [], sections: [
    { heading: "Questions", bullets: ["What happened last time?", "What did it cost?"] },
    { heading: "How to run it", body: "Ask five people." },
  ] },
  edits: {}, status: "draft", note: null,
});

describe("survey result session", () => {
  let root: Root; let host: HTMLDivElement;
  const writeText = vi.fn(async (_text: string) => {});
  const fetchSpy = vi.fn();
  beforeEach(() => {
    host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    vi.stubGlobal("fetch", fetchSpy);
    writeText.mockReset(); writeText.mockResolvedValue(undefined); fetchSpy.mockClear();
  });
  afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  const render = async (item: WorkItem) => {
    await act(async () => root.render(<ResultView item={item} spec={SPEC_BY_ID[item.kind]} regenerating={false}
      onRegenerate={() => {}} onEditBrief={() => {}} onBack={() => {}} onDeleted={() => {}} />));
  };
  const button = (name: string) => Array.from(host.querySelectorAll("button")).find((b) => b.textContent === name)!;
  const click = async (name: string) => { await act(async () => button(name).click()); };
  const enter = async (answer: string) => {
    const el = host.querySelector('textarea[aria-label="Response to prompt 1"]') as HTMLTextAreaElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, answer);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  it("captures actual notes, copies them only on request, never posts or saves them", async () => {
    await render(draft());
    await click("Open survey workspace");
    expect(host.textContent).toContain("Session only");
    expect(button("Copy notes for reflection").disabled).toBe(true);
    await enter("Spent three hours.");
    expect(host.textContent).toContain("1 of 2 prompts answered");
    expect(writeText).not.toHaveBeenCalled();
    await click("Copy notes for reflection");
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("Recorded response: Spent three hours."));
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("No response recorded."));
    expect(host.textContent).toContain("Copied. Review the notes");
    expect(fetchSpy).not.toHaveBeenCalled();
    await click("Hide workspace"); await click("Open survey workspace");
    expect(host.textContent).toContain("1 of 2 prompts answered");
  });
  it("offers the exact report for manual copy when clipboard access is denied", async () => {
    await render(draft());
    await click("Open survey workspace");
    await enter("Three hours — founder report.");
    writeText.mockRejectedValueOnce(new Error("Clipboard denied"));
    await click("Copy notes for reflection");
    const manual = Array.from(host.querySelectorAll("textarea")).find(el => el.readOnly)!;
    expect(manual.value).toBe(writeText.mock.calls[0][0]);
    expect(manual.value).toContain("not independently verified");
    expect(manual.value).toContain("No response recorded.");
    await click("Select notes");
    expect(document.activeElement).toBe(manual);
    expect(manual.selectionStart).toBe(0);
    expect(manual.selectionEnd).toBe(manual.value.length);
    await enter("Updated observation.");
    expect(host.querySelector("textarea[readonly]")).toBeNull();
    expect(host.textContent).not.toContain("Could not copy automatically");
    expect(fetchSpy).not.toHaveBeenCalled();
  });
  it("provides a manual report even when download creation fails", async () => {
    await render(draft());
    await click("Open survey workspace");
    await enter("No repeat workaround.");
    // jsdom has no createObjectURL; override explicitly for a browser failure.
    const original = Object.getOwnPropertyDescriptor(URL, "createObjectURL");
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: () => { throw new Error("Download unavailable"); } });
    try {
      await click("Download notes");
      expect(host.textContent).toContain("Could not start a download");
      const manual = host.querySelector("textarea[readonly]") as HTMLTextAreaElement;
      expect(manual.value).toContain("Recorded response: No repeat workaround.");
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      if (original) Object.defineProperty(URL, "createObjectURL", original);
      else Reflect.deleteProperty(URL, "createObjectURL");
    }
  });
  it("ignores a late clipboard failure after the observation has changed", async () => {
    await render(draft());
    await click("Open survey workspace");
    await enter("Original observation.");
    let reject!: (reason: Error) => void;
    writeText.mockImplementationOnce(() => new Promise<void>((_resolve, fail) => { reject = fail; }));
    await click("Copy notes for reflection");
    await enter("New observation.");
    await act(async () => reject(new Error("Old clipboard request failed")));
    expect(host.querySelector("textarea[readonly]")).toBeNull();
    expect(host.textContent).not.toContain("Could not copy automatically");
    expect(fetchSpy).not.toHaveBeenCalled();
  });
  it("does not carry survey responses or confirmations across Work items or projects", async () => {
    await render(draft());
    await click("Open survey workspace");
    await enter("Private first project.");
    await click("Copy notes for reflection");
    await render(draft("survey-two", "survey", "project-two"));
    await click("Open survey workspace");
    expect(host.textContent).toContain("0 of 2 prompts answered");
    expect(host.textContent).not.toContain("Copied. Review the notes");
    expect((host.querySelector('textarea[aria-label="Response to prompt 1"]') as HTMLTextAreaElement).value).toBe("");
    expect(fetchSpy).not.toHaveBeenCalled();
  });
  it("does not erase a conversation without confirmation", async () => {
    await render(draft());
    await click("Open survey workspace");
    await enter("We use spreadsheets.");
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    await click("Start another conversation");
    expect(host.textContent).toContain("1 of 2 prompts answered");
    await click("Start another conversation");
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(host.textContent).toContain("0 of 2 prompts answered");
    expect(fetchSpy).not.toHaveBeenCalled();
  });
  it("does not show the workspace on other artifacts", async () => {
    await render(draft("faq-one", "faq"));
    expect(host.textContent).not.toContain("Open survey workspace");
    expect(host.textContent).not.toContain("Survey workspace");
  });
});
