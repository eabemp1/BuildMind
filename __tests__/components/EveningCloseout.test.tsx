// @vitest-environment jsdom
import React, { act } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import EveningCloseout from "@/components/today/EveningCloseout";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as unknown as { React: typeof React }).React = React;

let host: HTMLDivElement; let root: Root; let reply: (() => Response) | null; let release: (() => void) | null;
const sent: { url: string; body: Record<string, unknown> }[] = [];
const setValue = (el: HTMLTextAreaElement, v: string) => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, v); el.dispatchEvent(new Event("input", { bubbles: true })); };
const button = (re: RegExp) => Array.from(host.querySelectorAll("button")).find((b) => re.test(b.textContent ?? ""))!;
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

beforeEach(() => {
  sent.length = 0; reply = () => new Response(JSON.stringify({ ok: true, saved: true })); release = null;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { body?: string }) => {
    sent.push({ url, body: JSON.parse(init?.body ?? "{}") });
    if (release === null && (globalThis as { __hold?: boolean }).__hold) await new Promise<void>((res) => { release = res; });
    return reply!();
  }));
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); delete (globalThis as { __hold?: boolean }).__hold; });

async function fillAndSave(project: string) {
  await act(async () => { root.render(<EveningCloseout task="Message five hawkers" projectId={project} />); });
  await act(async () => { button(/^Done$/).click(); });
  await act(async () => { setValue(host.querySelector("textarea") as HTMLTextAreaElement, "Sent five messages, two replied"); });
  await act(async () => { button(/Close out the day/).click(); });
}

describe("evening close-out UI", () => {
  it("shows done only when the server says it saved", async () => {
    await fillAndSave("p1"); await flush();
    expect(sent[0].body.projectId).toBe("p1");
    expect(host.textContent).not.toContain("Evening close-out"); // replaced by the closing line
  });

  it("a reply of ok:true, saved:false is not shown as done and can be retried", async () => {
    reply = () => new Response(JSON.stringify({ ok: true, saved: false }));
    await fillAndSave("p1"); await flush();
    expect(host.textContent).toContain("We couldn't confirm that saved. Try again.");
    expect(host.textContent).toContain("Evening close-out");
    expect(button(/Close out the day/).disabled).toBe(false);
  });

  it("switching project while the save is pending does not mark the other project done, and the save stays with the project it was written for", async () => {
    (globalThis as { __hold?: boolean }).__hold = true;
    await fillAndSave("p1");
    await act(async () => { root.render(<EveningCloseout task="Message five hawkers" projectId="p2" />); }); // moved to project two mid-save
    await act(async () => { release?.(); }); await flush();
    expect(sent[0].body.projectId).toBe("p1");
    expect(host.textContent).toContain("Evening close-out"); // project two still shows its own, unfinished close-out
  });
});
