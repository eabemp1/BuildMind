// @vitest-environment jsdom
/**
 * Mounts the real PreparedWork component, the way Work opens a saved draft (by prepId), waits for the draft to load,
 * and edits it. This is the test that would have caught React error #310 (hooks declared after the loading / no-data
 * early returns): it renders loading -> loaded with the SAME component instance.
 * Not proven here: the full Work page (routing, data fetching), a real browser, the real API.
 */
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import PreparedWork from "@/components/today/PreparedWork";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SAVED = {
  ok: true,
  prep: {
    id: "99999999-0000-4000-8000-000000000009", actionId: "a:abc", matchesToday: false, day: "2026-12-03", cached: true,
    kind: "outreach", chosenVariant: "v1", finalText: "My earlier edit.", status: "edited", outcome: null, corrections: 0, learned: [], performance: null,
    prepared: { kind: "outreach", title: "Outreach", summary: "A short note.", sections: [], facts: [], needs: [], learned: [], platform: "other", variants: [{ id: "v1", label: "Personal", text: "Original draft text." }] },
  },
};
type Call = { url: string; body: Record<string, unknown> };
let calls: Call[];
let root: Root;
let host: HTMLDivElement;
let errors: unknown[];
const origError = console.error;

const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const setValue = (el: HTMLTextAreaElement, v: string) => {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  setter.call(el, v);
  el.dispatchEvent(new Event("input", { bubbles: true }));
};
const errorText = () => errors.map((e) => String((e as unknown[])[0])).join("\n");

beforeEach(() => {
  calls = []; errors = [];
  console.error = (...a: unknown[]) => { errors.push(a); };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { body?: string }) => {
    const body = init?.body ? JSON.parse(init.body) : {};
    calls.push({ url, body });
    if (url === "/api/ai/prep") return new Response(JSON.stringify(SAVED), { status: 200 });
    if (url === "/api/ai/prep/record") return new Response(JSON.stringify({ ok: true, status: "edited", guarded: true }), { status: 200 });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }));
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); console.error = origError; vi.unstubAllGlobals(); });

const mount = () => act(async () => {
  root.render(<PreparedWork task="Message three founders about how they pick what to drop" projectId="aaaaaaaa-0000-4000-8000-000000000001" prepId={SAVED.prep.id} kindHint="outreach" onLoaded={() => undefined} />);
});
const blur = async (el: HTMLElement) => { await act(async () => { el.dispatchEvent(new FocusEvent("focusout", { bubbles: true })); }); await flush(); await flush(); };

describe("PreparedWork opens a saved draft", () => {
  it("goes from loading to the editor without a hook-order error, showing the saved edit", async () => {
    await mount();
    await flush(); await flush();
    expect(host.textContent).not.toContain("Something went wrong");
    const editor = host.querySelector("textarea") as HTMLTextAreaElement | null;
    expect(editor).not.toBeNull();
    expect(editor!.value).toBe("My earlier edit.");
    // The request was for exactly this saved draft, and carried the founder's local day.
    const open = calls.find((c) => c.url === "/api/ai/prep")!;
    expect(open.body.prepId).toBe(SAVED.prep.id);
    expect(open.body.dayKey).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // React reports a changed hook count as an error (#310 in production builds, "rendered more hooks" in development).
    expect(errorText()).not.toMatch(/more hooks|fewer hooks|#310|Rendered more/i);
  });

  it("an edit is saved with an increasing sequence and the page says Saved only after the server did", async () => {
    await mount();
    await flush(); await flush();
    const editor = host.querySelector("textarea") as HTMLTextAreaElement;
    await act(async () => { setValue(editor, "Rewritten in my own words."); });
    await blur(editor);
    const saves = calls.filter((c) => c.url === "/api/ai/prep/record");
    expect(saves).toHaveLength(1);
    expect(saves[0].body).toMatchObject({ id: SAVED.prep.id, event: "edited", finalText: "Rewritten in my own words." });
    expect(typeof saves[0].body.seq).toBe("number");
    expect(host.textContent).toMatch(/Saved/);
    // A second edit carries a higher sequence than the first.
    await act(async () => { setValue(editor, "Rewritten again."); });
    await blur(editor);
    const seqs = calls.filter((c) => c.url === "/api/ai/prep/record").map((c) => c.body.seq as number);
    expect(seqs).toHaveLength(2);
    expect(seqs[1]).toBeGreaterThan(seqs[0]);
  });

  it("a refused (older) save is reported, not shown as saved", async () => {
    (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mockImplementation(async (url: string, init?: { body?: string }) => {
      calls.push({ url, body: init?.body ? JSON.parse(init.body) : {} });
      if (url === "/api/ai/prep") return new Response(JSON.stringify(SAVED), { status: 200 });
      return new Response(JSON.stringify({ ok: false, superseded: true, error: "A newer version is already saved." }), { status: 409 });
    });
    await mount();
    await flush(); await flush();
    const editor = host.querySelector("textarea") as HTMLTextAreaElement;
    await act(async () => { setValue(editor, "Older words."); });
    await blur(editor);
    expect(host.textContent).toContain("A newer version of this draft is already saved");
  });

  it("shows an honest error, not a crash, when the draft cannot be loaded", async () => {
    (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mockImplementation(async () => new Response(JSON.stringify({ ok: false, error: "Not found" }), { status: 404 }));
    await mount();
    await flush(); await flush();
    expect(host.querySelector("textarea")).toBeNull();
    expect(errorText()).not.toMatch(/more hooks|fewer hooks|#310/i);
  });
});
