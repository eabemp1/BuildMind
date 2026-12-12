// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { webcrypto } from "node:crypto";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import EvidenceOutcomeForm from "@/components/work/EvidenceOutcomeForm";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const projectId = "22222222-2222-4222-8222-222222222222";
const workId = "33333333-3333-4333-8333-333333333333";
const resultId = "88888888-8888-4888-8888-888888888888";
const pointer = `bm:work-result:v1:${projectId}:${workId}`;
let node: HTMLDivElement, root: ReturnType<typeof createRoot>;
const button = (text: string) => Array.from(node.querySelectorAll("button")).find(x => x.textContent === text)!;
const getReceipt = (operationId: string | null, operationState = "none", saved = false) =>
  Response.json({ ok: true, projectId, workId, operationId, operationState, hasHistory: saved,
    current: saved ? { id: resultId, kind: "pilot_agreed" } : null });
const signedFetch = (_url: string, _init?: RequestInit) => Promise.resolve(getReceipt(null));

beforeEach(async () => {
  sessionStorage.clear();
  vi.stubGlobal("crypto", webcrypto);
  node = document.createElement("div"); document.body.append(node);
  root = createRoot(node);
  await act(async () => root.render(<EvidenceOutcomeForm projectId={projectId} workId={workId} />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  node.remove(); vi.unstubAllGlobals();
});

async function chooseOutcome(subject = "Shop A") {
  await act(async () => {
    const select = node.querySelector("select")!;
    select.value = "pilot_agreed";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    const input = node.querySelector<HTMLInputElement>('input[type="text"]')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, subject);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("Explicit Work result", () => {
  it("never auto-saves; requires a category, subject and exact confirmation before the single request", async () => {
    let op = "";
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") { op = JSON.parse(String(init.body)).operationId; return Response.json({ ok: true, code: "recorded", projectId, workId, operationId: op }, { status: 201 }); }
      return op ? getReceipt(new URL(url, "http://example.com").searchParams.get("operationId"), "active", true) : getReceipt(null);
    }); vi.stubGlobal("fetch", fetch);
    expect(fetch).not.toHaveBeenCalled();
    await act(async () => button("Record what happened").click());
    expect(fetch).toHaveBeenCalledTimes(1);
    await chooseOutcome();
    expect(button("Save confirmed result").disabled).toBe(true);
    await act(async () => node.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await act(async () => { button("Save confirmed result").click(); button("Save confirmed result").click(); });
    expect(fetch.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
    expect(JSON.parse(String(fetch.mock.calls[1][1]?.body))).toMatchObject({
      projectId, workId, operationId: op, confirmed: true, subject: "Shop A", kind: "pilot_agreed",
    });
    expect(node.textContent).toContain("They agreed to an unpaid pilot");
    expect(sessionStorage.getItem(pointer)).toBeNull();
  });

  it("recovers a committed result after response loss and reload with a read-only receipt", async () => {
    let pending = "";
    let online = true;
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        pending = JSON.parse(String(init.body)).operationId;
        online = false;
        throw Error("response lost after commit");
      }
      if (pending && !online) throw Error("still offline");
      return pending ? getReceipt(new URL(url, "http://example.com").searchParams.get("operationId"), "active", true) : getReceipt(null);
    }); vi.stubGlobal("fetch", fetch);
    await act(async () => button("Record what happened").click());
    await chooseOutcome("Private label");
    await act(async () => node.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await act(async () => button("Save confirmed result").click());
    expect(sessionStorage.getItem(pointer)).toBe(pending);
    expect(sessionStorage.getItem(pointer)).not.toContain("Private");
    await act(async () => root.unmount());
    root = createRoot(node);
    await act(async () => root.render(<EvidenceOutcomeForm projectId={projectId} workId={workId} />));
    online = true;
    await act(async () => button("Record what happened").click());
    expect(fetch.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
    expect(fetch.mock.calls.at(-1)?.[0]).toContain(pending);
    expect(node.textContent).toContain("They agreed to an unpaid pilot");
    expect(sessionStorage.getItem(pointer)).toBeNull();
  });

  it("withdraws an exact active result only after separate confirmation and leaves no active result", async () => {
    let operation = "";
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        operation = JSON.parse(String(init.body)).operationId;
        return Response.json({ok: true}, {status: 201});
      }
      const received = new URL(url, "http://example.com").searchParams.get("operationId");
      if (!operation) return getReceipt(null, "none", true);
      return Response.json({ ok: true, workId, projectId, operationId: received, operationState: "withdrawn", hasHistory: true, current: null });
    });
    vi.stubGlobal("fetch", fetch);
    await act(async () => button("Record what happened").click());
    await act(async () => button("Withdraw result").click());
    expect(button("Confirm withdrawal").disabled).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
    await act(async () => node.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await act(async () => button("Confirm withdrawal").click());
    expect(JSON.parse(String(fetch.mock.calls[1][1]?.body))).toMatchObject({
      projectId, workId, correctsId: resultId, kind: "retracted", subject: "", confirmed: true,
    });
    expect(node.textContent).toContain("previous result is no longer active");
    expect(node.textContent).not.toContain("Saved result:");
    expect(sessionStorage.getItem(pointer)).toBeNull();
  });

  it("does not save if classification was denied and avoids treating a draft as done", async () => {
    const fetch = vi.fn(signedFetch).mockResolvedValueOnce(Response.json({ ok: false, code: "live_project_not_verified" }, {status: 403}));
    vi.stubGlobal("fetch", fetch);
    await act(async () => button("Record what happened").click());
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(node.querySelector("select")).toBeNull();
    expect(node.textContent).toContain("confirmed live projects");
  });
});
