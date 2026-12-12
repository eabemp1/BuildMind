// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import EvidenceTestForm from "@/components/work/EvidenceTestForm";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const E = { id: "11111111-1111-4111-8111-111111111111", kind: "observation" as const, status: "founder_report" as const, note: "Rough notes aren’t a verbatim quote.", source: "Interview notes", source_date: "2026-12-09", synthetic: false, last_checked: null, created_at: "2026-12-09" };
const P = "22222222-2222-4222-8222-222222222222";
const X = "33333333-3333-4333-8333-333333333333";
let target: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const button = (label: string) => Array.from(target.querySelectorAll("button")).find((b) => b.textContent === label)!;
const change = async (el: HTMLTextAreaElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
});
beforeEach(async () => {
  window.sessionStorage.clear();
  vi.stubGlobal("crypto", webcrypto);
  target = document.createElement("div");
  document.body.append(target);
  root = createRoot(target);
  await act(async () => root.render(<EvidenceTestForm projectId={P} experimentId={X} evidence={E} />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  target.remove(); vi.unstubAllGlobals();
});

describe("evidence-to-Work approval interaction", () => {
  it("recovers a committed save after the response is lost and the form is reopened", async () => {
    let id: string;
    const fetch = vi.fn(async (_url: string, options?: RequestInit) => {
      if (options?.method === "POST") {
        id = JSON.parse(options.body as string).workId;
        throw new Error("Response lost after commit");
      }
      return Response.json({ ok: true, workHref: `/work?item=${id}` });
    }); vi.stubGlobal("fetch", fetch);
    await act(async () => button("Prepare a test in Work").click());
    const [action, measure] = Array.from(target.querySelectorAll("textarea"));
    await change(action, "Ask one shop to try a manual queue.");
    await change(measure, "Record whether they agree to try.");
    await act(async () => target.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await act(async () => button("Save private Work draft").click());
    await act(async () => { await vi.waitFor(() => expect(fetch.mock.calls.filter(([, opts]) => opts?.method === "POST")).toHaveLength(1)); });
    expect(target.textContent).toContain("save wasn’t confirmed");
    await act(async () => root.unmount());
    root = createRoot(target);
    await act(async () => root.render(<EvidenceTestForm projectId={P} experimentId={X} evidence={E} />));
    await act(async () => button("Prepare a test in Work").click());
    expect(fetch.mock.calls.filter(([, opts]) => opts?.method === "POST")).toHaveLength(1);
    expect(fetch.mock.calls[1]?.[0] ?? "").toContain("workId=");
    expect(target.querySelector("a")?.getAttribute("href")).toBe("/work?item=" + id!);
  });
  it("reuses the pending ID after a read-only miss while the original save may be in flight", async () => {
    const pending = "44444444-4444-4444-8444-444444444444";
    const pointerKey = `bm:evidence-work:v1:${P}:${X}:${E.id}`;
    sessionStorage.setItem(pointerKey, pending);
    const fetch = vi.fn(async (_url: string, options?: RequestInit) => {
      if (options?.method !== "POST") return Response.json({ ok: false, code: "receipt_not_found" }, { status: 404 });
      return Response.json({ ok: true, workHref: `/work?item=${pending}` }, { status: 201 });
    });
    vi.stubGlobal("fetch", fetch);
    await act(async () => button("Prepare a test in Work").click());
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][1]?.method).toBeUndefined();
    const [action, measure] = Array.from(target.querySelectorAll("textarea"));
    await change(action, "Ask one shop to try a manual queue.");
    await change(measure, "Record whether they agree to try.");
    await act(async () => target.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await act(async () => button("Save private Work draft").click());
    await act(async () => { await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2)); });
    expect(JSON.parse(fetch.mock.calls[1][1]!.body as string).workId).toBe(pending);
    expect(sessionStorage.getItem(pointerKey)).toBe(pending);
  });
  it("recovers the original saved draft when a reapproved retry collides with it", async () => {
    const pending = "44444444-4444-4444-8444-444444444444";
    const pointerKey = `bm:evidence-work:v1:${P}:${X}:${E.id}`;
    sessionStorage.setItem(pointerKey, pending);
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ ok: false, code: "receipt_not_found" }, { status: 404 }))
      .mockResolvedValueOnce(Response.json({ ok: false, error: "That save ID names a different draft." }, { status: 409 }))
      .mockResolvedValueOnce(Response.json({ ok: true, workHref: `/work?item=${pending}` }));
    vi.stubGlobal("fetch", fetch);
    await act(async () => button("Prepare a test in Work").click());
    const [action, measure] = Array.from(target.querySelectorAll("textarea"));
    await change(action, "Ask one shop to try a different queue.");
    await change(measure, "Record whether they agree.");
    await act(async () => target.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await act(async () => button("Save private Work draft").click());
    await act(async () => { await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(3)); });
    expect(fetch.mock.calls.filter(([, opts]) => opts?.method === "POST")).toHaveLength(1);
    expect(fetch.mock.calls[2][0]).toContain(pending);
    expect(target.querySelector("a")?.getAttribute("href")).toBe(`/work?item=${pending}`);
    expect(sessionStorage.getItem(pointerKey)).toBe(pending);
  });
  it("requires new approval and a new ID when a confirmed conflict has no matching receipt", async () => {
    const pending = "44444444-4444-4444-8444-444444444444";
    const pointerKey = `bm:evidence-work:v1:${P}:${X}:${E.id}`;
    sessionStorage.setItem(pointerKey, pending);
    const missing = () => Response.json({ ok: false, code: "receipt_not_found" }, { status: 404 });
    const fetch = vi.fn()
      .mockResolvedValueOnce(missing())
      .mockResolvedValueOnce(Response.json({ ok: false, error: "That save ID names a different draft." }, { status: 409 }))
      .mockResolvedValueOnce(missing())
      .mockImplementation(async (_url: string, options: RequestInit) => {
        const id = JSON.parse(options.body as string).workId;
        return Response.json({ ok: true, workHref: `/work?item=${id}` }, { status: 201 });
      });
    vi.stubGlobal("fetch", fetch);
    await act(async () => button("Prepare a test in Work").click());
    const [action, measure] = Array.from(target.querySelectorAll("textarea"));
    await change(action, "Ask one shop to try a manual queue.");
    await change(measure, "Record whether they agree.");
    await act(async () => target.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await act(async () => button("Save private Work draft").click());
    await act(async () => { await vi.waitFor(() => expect(sessionStorage.getItem(pointerKey)).toBeNull()); });
    expect(fetch.mock.calls.filter(([, opts]) => opts?.method === "POST")).toHaveLength(1);
    expect(button("Save private Work draft").disabled).toBe(true);
    await act(async () => target.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await act(async () => button("Save private Work draft").click());
    await act(async () => { await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(4)); });
    const newId = JSON.parse(fetch.mock.calls[3][1]!.body as string).workId;
    expect(newId).not.toBe(pending);
    expect(target.querySelector("a")?.getAttribute("href")).toBe(`/work?item=${newId}`);
  });
  it("focuses the form on selection and restores focus on keyboard cancel, without saving", async () => {
    const fetch = vi.fn(); vi.stubGlobal("fetch", fetch);
    const open = button("Prepare a test in Work"); open.focus();
    await act(async () => open.click());
    expect(document.activeElement).toBe(target.querySelector("textarea"));
    expect(target.textContent).toContain("Rough notes aren’t a verbatim quote.");
    expect(button("Save private Work draft").disabled).toBe(true);
    await act(async () => document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(document.activeElement).toBe(open);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("requires edited test and explicit checkbox, saves once and links only to the acknowledged draft", async () => {
    const fetch = vi.fn(async (_url: string, { body }: RequestInit) => {
      const id = JSON.parse(body as string).workId;
      return new Response(JSON.stringify({ ok: true, workHref: `/work?item=${id}` }), { status: 201 });
    }); vi.stubGlobal("fetch", fetch);
    await act(async () => button("Prepare a test in Work").click());
    const [action, measure] = Array.from(target.querySelectorAll("textarea"));
    await change(action, "Ask one shop to try a manual queue.");
    await change(measure, "Record whether they agree to try.");
    expect(button("Save private Work draft").disabled).toBe(true);
    const confirm = target.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    await act(async () => confirm.click());
    await change(measure, "Record whether they agree to try next week.");
    expect(confirm.checked).toBe(false);
    await act(async () => confirm.click());
    await act(async () => { const b = button("Save private Work draft"); b.click(); b.click(); });
    // The submit handler awaits a real Web Crypto digest before the first send.
    // act(click) does not promise that native Web Crypto has completed.
    await act(async () => { await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1)); });
    expect(fetch).toHaveBeenCalledTimes(1);
    const payload = JSON.parse(fetch.mock.calls[0][1].body as string);
    expect(payload).toMatchObject({ projectId: P, experimentId: X, evidenceId: E.id, approved: true, evidenceRevision: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(JSON.stringify(payload)).not.toContain(E.note);
    expect(target.querySelector("a")?.getAttribute("href")).toBe("/work?item=" + payload.workId);
  });
});
