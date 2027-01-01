// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import ExperimentsPage from "@/app/(dashboard)/experiments/page";
import { contactFunnelReport, type ExperimentEvent } from "@/lib/experiments";

vi.mock("@/lib/queries", () => ({ useActiveProjectId: () => "project-a" }));
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const at = "2026-12-31T12:00:00.000Z";
const events: ExperimentEvent[] = [{ id: "fixture-event", who: "Fictional founder", kind: "booked", detail: "", created_at: at, synthetic: false, corrects_id: null, work_item_id: null, conversation_person_id: null }];
const running = { id: "running", project_id: "project-a", goal: "Test the booked call", hypothesis: "Shops need booking reminders", audience: "Independent owners", plan: "", status: "running", decision: null, decision_note: "", created_at: at, updated_at: at, loop_stage: "validation", events, funnelReport: contactFunnelReport(events, Date.parse(at)) };
const decided = { ...running, id: "decided", goal: "Prior decided experiment", status: "decided", decision: "change_message" };

async function mount(fetch: ReturnType<typeof vi.fn>, fn: (target: HTMLDivElement, button: (name: string) => HTMLButtonElement) => Promise<void>) {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", fetch);
  const target = document.createElement("div");
  document.body.append(target);
  const root = createRoot(target);
  const button = (name: string) => Array.from(target.querySelectorAll("button")).find(b => b.textContent === name)!;
  try { await act(async () => root.render(<ExperimentsPage />)); await fn(target, button); }
  finally { await act(async () => root.unmount()); target.remove(); }
}
function setValue(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}
it("prioritizes the running experiment and retains the optional form draft and keyboard focus", async () => {
  const fetch = vi.fn(async () => Response.json({ ok: true, experiments: [decided, running] }));
  await mount(fetch, async (target, button) => {
    const card = target.querySelector("#experiment-running")!;
    expect(target.querySelector('[aria-labelledby="your-experiments-title"] h3')?.textContent).toBe(running.goal);
    expect(card.textContent).toContain("Prepare for the booked customer call");
    expect(card.textContent).toContain("1 booked · 0 interviews completed · 0 reported paid");
    expect(target.querySelector("#experiment-decided")?.textContent).not.toContain("Next action");
    expect(target.querySelector("#experiment-decided")?.textContent).toContain("Your decision stays the same.");
    expect(target.querySelector("#new-experiment-form")?.hasAttribute("hidden")).toBe(true);
    await act(async () => button("New experiment").click());
    const field = target.querySelector<HTMLInputElement>('#new-experiment-form input')!;
    expect(document.activeElement).toBe(field);
    await act(async () => setValue(field, "Synthetic draft question"));
    await act(async () => field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(document.activeElement).toBe(button("New experiment"));
    expect(button("New experiment").getAttribute("aria-expanded")).toBe("false");
    await act(async () => button("New experiment").click());
    expect(target.querySelector<HTMLInputElement>('#new-experiment-form input')?.value).toBe("Synthetic draft question");
    await act(async () => button("Close").click());
    expect(document.activeElement).toBe(button("New experiment"));
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
it("offers the first experiment immediately after a confirmed empty read, then makes a single explicit create", async () => {
  let created = false;
  const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "POST") { created = true; return Response.json({ok:true}); }
    return Response.json({ok:true,experiments:created ? [running] : []});
  });
  await mount(fetch, async (target, button) => {
    expect(target.textContent).toContain("Start your first experiment");
    await act(async () => setValue(target.querySelector<HTMLInputElement>("#new-experiment-form input")!, "Synthetic new question"));
    await act(async () => button("Start experiment").click());
    const writes = fetch.mock.calls.filter(([, init]) => init?.method);
    expect(writes).toHaveLength(1);
    expect(JSON.parse(String(writes[0][1]?.body))).toEqual({goal:"Synthetic new question", hypothesis:"", audience:"", projectId:"project-a"});
    expect(target.querySelector("#new-experiment-form")?.hasAttribute("hidden")).toBe(true);
    expect(document.activeElement).toBe(button("New experiment"));
  });
});
it("moves completed decision into the overview without pretending the booked call is an interview", async () => {
  let saved = false;
  const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "PATCH") { saved = true; return Response.json({ok:true}); }
    return Response.json({ok:true,experiments:[saved ? {...running, status:"decided", decision:"change_message"} : running]});
  });
  await mount(fetch, async (target, button) => {
    await act(async () => button("Change the message").click());
    const card = target.querySelector("#experiment-running")!;
    expect(card.textContent).toContain("Decision: Change the message");
    expect(card.textContent).not.toContain("Next action");
    expect(card.textContent).toContain("1 booked · 0 interviews completed · 0 reported paid");
    expect(card.textContent).toContain("Your decision stays the same.");
    expect(document.activeElement?.textContent).toBe("Decision recorded");
    expect(fetch.mock.calls.filter(([, init]) => init?.method)).toHaveLength(1);
  });
});
it("does not label a failed or pending read as an empty list", async () => {
  let finish!: (r: Response) => void;
  const delayed = new Promise<Response>(r => { finish = r; });
  await mount(vi.fn(() => delayed), async (target) => {
    expect(target.textContent).toContain("Loading experiments");
    expect(target.querySelector("#new-experiment-form")?.hasAttribute("hidden")).toBe(true);
    await act(async () => finish(Response.json({ok:false})));
    expect(target.textContent).toContain("Could not load experiments");
    expect(target.textContent).not.toContain("No experiments yet");
  });
});
