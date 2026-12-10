// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const PROJECT = "aaaaaaaa-0000-4000-8000-000000000001";
const RECEIPT = "bbbbbbbb-0000-4000-8000-000000000002";
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: "founder" } } }) },
    from: (table: string) => {
      const query = {
        select: () => query, eq: () => query, order: () => query,
        limit: async () => ({ data: table === "project_summaries" ? [{ id: PROJECT, startup_stage: "Idea" }] : [] }),
        maybeSingle: async () => ({ data: null }),
      };
      return query;
    },
  }),
}));
vi.mock("@/lib/userBehaviorState", () => ({
  fetchBehaviorState: async () => ({}), persistBehaviorState: async () => true,
}));
vi.mock("@/components/ReflectionCelebration", () => ({ default: () => null }));

import ReflectPage from "@/app/reflect/page";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as unknown as { React: typeof React }).React = React;

let host: HTMLDivElement;
let root: Root | null;
const reads: URL[] = [];
const saves: Record<string, unknown>[] = [];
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
  window.history.replaceState(null, "", `/reflect?project=${PROJECT}&outcome=blocked`);
  reads.length = saves.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (input: string, options?: RequestInit) => {
    const url = new URL(input, window.location.origin);
    if (url.pathname === "/api/reflections/saved") {
      reads.push(url);
      return json({ reflection: url.searchParams.get("reflectionId") === RECEIPT ? {
        id: RECEIPT, outcome: "blocked", what_tried: "Saved exact reflection", created_at: new Date().toISOString(),
      } : null });
    }
    if (url.pathname === "/api/ai/reflect-action") {
      saves.push(JSON.parse(String(options?.body)));
      return json({ success: true, data: saves.length === 1 ? {} : { reflectionId: RECEIPT } });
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
});

describe("saved reflection receipts", () => {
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
});
