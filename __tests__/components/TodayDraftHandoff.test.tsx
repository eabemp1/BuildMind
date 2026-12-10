// @vitest-environment jsdom
/**
 * Today's button must never link a draft that belongs to a task that has since been replaced.
 * Mounts the real useTodayDraft hook and workHrefFor (the pieces Today's page uses) with a delayed draft lookup,
 * replaces task A with task B in the same project (identical wording on purpose), and "clicks" the button immediately.
 * Not proven here: the full Today page in a browser (the server-side check is in prep-channel.test.ts).
 */
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { useTodayDraft, workHrefFor } from "@/lib/today/useTodayDraft";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const P = "11111111-1111-4111-8111-111111111111";
const P2 = "22222222-2222-4222-8222-222222222222";
const DA = "99999999-0000-4000-8000-0000000000aa";
const DB = "99999999-0000-4000-8000-0000000000bb";
const WORDS = "Message three founders about how they pick what to drop";

type Pending = { url: string; resolve: (id: string | null) => void };
let pending: Pending[]; let clicked: string[]; let root: Root; let host: HTMLDivElement;
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

function Button({ instance, task = WORDS, project = P }: { instance: object; task?: string; project?: string }) {
  const draft = useTodayDraft({ task, missionKind: "outreach", projectId: project, day: "2026-12-07", instance });
  const href = workHrefFor({ action: task, missionKind: "outreach" }, project, draft);
  return <a id="cta" href={href} onClick={(e) => { e.preventDefault(); clicked.push(href); }}>BuildMind can draft this for you</a>;
}
const render = async (el: React.ReactElement) => { await act(async () => { root.render(el); }); await flush(); };
const click = async () => { await act(async () => { (host.querySelector("#cta") as HTMLElement).click(); }); };
const q = (href: string) => new URL(href, "http://x").searchParams;
const answer = async (i: number, id: string | null) => { await act(async () => { pending[i].resolve(id); }); await flush(); };

beforeEach(() => {
  pending = []; clicked = [];
  vi.stubGlobal("fetch", vi.fn((url: string) => new Promise<Response>((res) => {
    pending.push({ url, resolve: (id) => res(new Response(JSON.stringify({ ok: true, draft: id ? { id, instance: `inst-${id}`, variants: [1] } : null }), { status: 200 })) });
  })));
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

describe("Today to Work: the draft id only follows the task it was found for", () => {
  it("the found draft is linked, marked as coming from Today, with the project", async () => {
    const A = {};
    await render(<Button instance={A} />);
    await answer(0, DA);
    await click();
    const p = q(clicked[0]);
    expect([p.get("prep"), p.get("inst"), p.get("src"), p.get("project")]).toEqual([DA, `inst-${DA}`, "today", P]);
  });

  it("replace task A with task B (identical wording), delay B's lookup, click immediately: A's draft is never linked", async () => {
    const A = {}, B = {};
    await render(<Button instance={A} />);
    await answer(0, DA);
    await render(<Button instance={B} />); // B's lookup (pending[1]) is still out
    expect(pending).toHaveLength(2);
    await click();
    expect(clicked).toHaveLength(1);
    expect(q(clicked[0]).get("prep")).toBeNull();
    expect(q(clicked[0]).get("inst")).toBeNull();
    expect(clicked[0]).not.toContain(DA);
    expect(q(clicked[0]).get("project")).toBe(P); // still opens Work on this project
    await answer(1, DB);
    await click();
    expect(q(clicked[1]).get("prep")).toBe(DB);
  });

  it("an old lookup that answers after the task was replaced is thrown away", async () => {
    const A = {}, B = {};
    await render(<Button instance={A} />); // A's lookup (pending[0]) is out
    await render(<Button instance={B} />);
    await answer(1, DB);
    await answer(0, DA); // late
    await click();
    expect(q(clicked[0]).get("prep")).toBe(DB);
  });

  it("task B with no saved draft links no draft, even though A had one", async () => {
    const A = {}, B = {};
    await render(<Button instance={A} />);
    await answer(0, DA);
    await render(<Button instance={B} />);
    await answer(1, null);
    await click();
    expect(q(clicked[0]).get("prep")).toBeNull();
    expect(q(clicked[0]).get("inst")).toBeNull();
    expect(q(clicked[0]).get("src")).toBe("today"); // still marked from Today, so the server never opens a draft by wording
  });

  it("a different task or project never gets the previous draft either", async () => {
    const A = {};
    await render(<Button instance={A} />);
    await answer(0, DA);
    await render(<Button instance={A} task="Write the landing page headline" />);
    await click();
    expect(clicked[0]).not.toContain(DA);
    await render(<Button instance={A} project={P2} />);
    await click();
    expect(clicked[1]).not.toContain(DA);
  });
});
