// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const PROJECT = "aaaaaaaa-0000-4000-8000-000000000001";
const mocks = vi.hoisted(() => ({ history: [] as object[], persist: vi.fn(), broadcast: vi.fn() }));
const RECEIPT = "bbbbbbbb-0000-4000-8000-000000000002";
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: "founder" } } }) },
    from: (table: string) => {
      const query = {
        select: () => query, eq: () => query, order: () => query,
        limit: async () => ({ data: table === "project_summaries" ? [{ id: PROJECT, startup_stage: "Idea" }] : mocks.history }),
        maybeSingle: async () => ({ data: null }),
      };
      return query;
    },
  }),
}));
vi.mock("@/lib/userBehaviorState", () => ({
  fetchBehaviorState: async () => ({}), persistBehaviorState: mocks.persist,
}));
vi.mock("@/lib/tabSync", () => ({ broadcastTabEvent: mocks.broadcast }));
vi.mock("@/components/ReflectionCelebration", () => ({ default: () => null }));

import ReflectPage from "@/app/reflect/page";
import { storage } from "@/lib/storage";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as unknown as { React: typeof React }).React = React;

let host: HTMLDivElement;
let root: Root | null;
const reads: URL[] = [];
let checkin: { action: string; outcome: string } | null;
const saves: Record<string, unknown>[] = [];
const loopRequests: Record<string, unknown>[] = [];
let replyMode: "retry" | "fresh" | "replay";
let loopReply: Record<string, unknown>;
const json = (value: unknown) => new Response(JSON.stringify(value));
const mount = async () => {
  root = createRoot(host);
  await act(async () => root!.render(<ReflectPage />));
};
const setField = (label: string, value: string) => {
  const input = host.querySelector<HTMLTextAreaElement>(`textarea[aria-label="${label}"]`)!;
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
};
const clickSave = async () => {
  const submit = [...host.querySelectorAll("button")].find((button) => /save reflection/i.test(button.textContent ?? ""))!;
  expect(submit.disabled).toBe(false);
  await act(async () => submit.click());
};

beforeEach(() => {
  localStorage.clear();
  mocks.history = [];
  mocks.persist.mockReset();
  mocks.broadcast.mockReset();
  window.history.replaceState(null, "", `/reflect?project=${PROJECT}&outcome=blocked`);
  reads.length = saves.length = loopRequests.length = 0;
  replyMode = "retry";
  loopReply = { ok: true, id: "test-loop", due_at: "2026-12-31T14:00:00Z" };
  window.scrollTo = vi.fn();
  checkin = null;
  vi.stubGlobal("fetch", vi.fn(async (input: string, options?: RequestInit) => {
    const url = new URL(input, window.location.origin);
    if (url.pathname === "/api/reflections/saved") {
      reads.push(url);
      return json({ reflection: url.searchParams.get("reflectionId") === RECEIPT ? {
        id: RECEIPT, outcome: "blocked", what_tried: "Saved exact reflection", created_at: new Date().toISOString(),
      } : null, checkin });
    }
    if (url.pathname === "/api/ai/reflect-action") {
      saves.push(JSON.parse(String(options?.body)));
      const submitted = saves.at(-1)!;
      const receipt = replyMode === "replay"
        ? { id: RECEIPT, outcome: "partial", what_tried: "Original report", what_happened: "Original result", created_at: new Date().toISOString() }
        : { id: RECEIPT, outcome: submitted.outcome, what_tried: submitted.what_tried, what_happened: submitted.what_happened, what_learned: submitted.what_learned, blocker: submitted.blocker, today_action: submitted.todayAction, created_at: new Date().toISOString() };
      return json({ success: true, data: replyMode === "retry" && saves.length === 1
        ? {} : { reflectionId: RECEIPT, receipt, replayed: replyMode === "replay" } });
    }
    if (url.pathname === "/api/today/loops" && options?.method === "POST") {
      loopRequests.push(JSON.parse(String(options.body)));
      return json(loopReply);
    }
    return json({});
  }));
  host = document.createElement("div");
  document.body.appendChild(host);
});

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = null;
  host.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("saved reflection receipts", () => {
  it("shows saved report and next suggestion without inventing external evidence or automatically scheduling a reminder", async () => {
    replyMode = "fresh";
    await mount();
    await act(async () => {
      setField("What did you actually try?", "I contacted café owners");
      setField("What exactly is blocking you?", "Still waiting for a reply");
    });
    expect(host.textContent).toContain("Choose a time if you want a follow-up");
    const noReminder = [...host.querySelectorAll("button")].find(button => button.textContent === "No reminder");
    expect(noReminder?.getAttribute("aria-pressed")).toBe("true");
    const pane = document.createElement("main");
    document.body.appendChild(pane); pane.appendChild(host); pane.scrollTop = 500;
    await clickSave();
    expect(pane.scrollTop).toBe(0);
    expect(document.activeElement?.textContent).toBe("Reflection saved");
    document.body.appendChild(host); pane.remove();
    expect(loopRequests).toHaveLength(0);
    expect(host.textContent).toContain("Blocker recorded");
    expect(host.textContent).toContain("Still waiting for a reply");
    expect(host.textContent).toContain("From your report");
    expect(host.textContent).toContain("Suggested next step");
    expect(host.textContent).not.toContain("Follow-up saved");
  });

  it.each([true, false])("reports explicit follow-up only when server acknowledged it (confirmed=%s)", async confirmed => {
    replyMode = "fresh";
    if (!confirmed) loopReply = { ok: true };
    await mount();
    await act(async () => {
      setField("What did you actually try?", "Contacted café owners");
      setField("What exactly is blocking you?", "Still waiting for an answer");
      [...host.querySelectorAll("button")].find(button => button.textContent === "Tomorrow")!.click();
    });
    await clickSave();
    expect(loopRequests).toHaveLength(1);
    expect(loopRequests[0]).toMatchObject({ projectId: PROJECT, choice: "1d", task_text: "Contacted café owners" });
    expect(host.textContent).toContain(confirmed ? "Follow-up saved" : "Follow-up not confirmed");
    expect(host.textContent).toContain("Reflection saved");
  });

  it("replays the actual persisted report, never the edited draft or another reward/reminder", async () => {
    replyMode = "replay";
    await mount();
    await act(async () => {
      setField("What did you actually try?", "New unsaved draft");
      setField("What exactly is blocking you?", "Still waiting for an answer");
      [...host.querySelectorAll("button")].find(button => button.textContent === "Tomorrow")!.click();
    });
    const today = new Date();
    const dayKey = `${today.getFullYear()}-${String(today.getMonth()+1).padStart(2,"0")}-${String(today.getDate()).padStart(2,"0")}`;
    await clickSave();
    expect(host.textContent).toContain("Reported partial progress");
    expect(host.textContent).toContain("Original result");
    expect(host.textContent).not.toContain("New unsaved draft");
    expect(host.textContent).toContain("No new reminder was requested by this retry");
    expect(loopRequests).toHaveLength(0);
    expect(storage.get(`bm_reflection_count_${dayKey}`)).toBeNull();
    expect(mocks.persist).not.toHaveBeenCalled();
  });

  it("restores the committed check-in and never borrows an unscoped local task", async () => {
    window.history.replaceState(null, "", `/reflect?project=${PROJECT}`);
    storage.setJSON("bm_today_action", { action: "Unscoped advice from another project" });
    checkin = { action: "Draft two bike-shop questions", outcome: "partial" };
    await mount();
    expect(host.textContent).toContain("Draft two bike-shop questions");
    expect(host.textContent).not.toContain("Unscoped advice from another project");
    expect(host.textContent).toContain("momentum and streak were already updated");
    await act(async () => {
      setField("What did you actually try?", "Drafted one question");
    });
    await clickSave();
    expect(saves[0]).toMatchObject({ projectId: PROJECT, outcome: "partial", todayAction: checkin.action });
  });
  it("keeps the note and retry key without a receipt, then refreshes the exact confirmed reflection", async () => {
    await mount();
    await act(async () => {
      setField("What did you actually try?", "Visited the market");
      setField("What exactly is blocking you?", "The shop was closed");
    });
    await clickSave();
    expect(host.textContent).toContain("not saved yet");
    expect(host.querySelector<HTMLTextAreaElement>("textarea")?.value).toBe("Visited the market");
    expect(new URL(window.location.href).searchParams.has("reflectionId")).toBe(false);
    await clickSave();
    expect(saves[1].idempotencyKey).toBe(saves[0].idempotencyKey);
    const saved = new URL(window.location.href);
    expect(saved.searchParams.get("reflectionId")).toBe(RECEIPT);
    expect(saved.searchParams.get("dayKey")).toBe(saves[0].dayKey);

    await act(async () => root!.unmount());
    root = null;
    await mount();
    expect(reads.at(-1)?.searchParams.get("reflectionId")).toBe(RECEIPT);
    expect(reads.at(-1)?.searchParams.get("projectId")).toBe(PROJECT);
    expect(host.textContent).toContain("Saved exact reflection");
  });
  it("credits a lost-response retry after midnight to the original day only", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 9, 23, 59));
    await mount();
    await act(async () => {
      setField("What did you actually try?", "Visited the market");
      setField("What exactly is blocking you?", "The shop was closed");
    });
    await clickSave();
    vi.setSystemTime(new Date(2026, 11, 10, 0, 1));
    await clickSave();
    expect(saves.map((save) => save.dayKey)).toEqual(["2026-12-09", "2026-12-09"]);
    expect(storage.get("bm_reflect_done_2026-12-09")).toBe("1");
    expect(storage.get("bm_reflect_done_2026-12-10")).toBeNull();
    expect(storage.get("bm_reflection_count_2026-12-09")).toBe("1");
    expect(storage.get("bm_reflection_count_2026-12-10")).toBeNull();
    expect(mocks.persist.mock.calls.some(([value]) => "reflect_done_date" in value || "today_action" in value)).toBe(false);
    expect(mocks.broadcast).toHaveBeenCalledWith({ type: "reflection_done", date: "2026-12-09" });
  });

  it("reopens a receipt without requesting new synthesis, even with five history rows", async () => {
    mocks.history = Array.from({ length: 5 }, () => ({
      created_at: new Date().toISOString(), outcome: "learned", note: "Earlier note", confidence: 3,
    }));
    window.history.replaceState(null, "", `/reflect?project=${PROJECT}&dayKey=2026-12-09&reflectionId=${RECEIPT}`);
    await mount();
    expect(host.textContent).toContain("Saved exact reflection");
    expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes("/api/ai/reflect-synthesis"))).toBe(false);
  });
});
