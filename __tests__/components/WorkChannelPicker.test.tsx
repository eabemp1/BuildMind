// @vitest-environment jsdom
/**
 * Mounts the real PreparedWork the way Work opens a draft from Today (project and draft id in hand) against a small
 * in-memory stand-in for the prep API, so choosing, saving, reopening and switching can be exercised end to end in the component.
 * Not proven here: the real API and database (see __tests__/api/prep-channel.test.ts), a real browser (see e2e), layout.
 */
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import PreparedWork from "@/components/today/PreparedWork";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const P1 = "aaaaaaaa-0000-4000-8000-000000000001";
const P2 = "aaaaaaaa-0000-4000-8000-000000000002";
const D1 = "99999999-0000-4000-8000-000000000001";
const D2 = "99999999-0000-4000-8000-000000000002";
const KIT = "99999999-0000-4000-8000-000000000003";
const TASK = "Message three founders about how they pick what to drop";

type Row = { id: string; project: string; kind: string; channel?: string; finalText: string | null; text: string; text2?: string };
let rows: Record<string, Row>;
let calls: Array<{ url: string; body: Record<string, unknown> }>;
let failRecord: boolean;
let holdEdit: Promise<void> | null;
let savedSeq: Record<string, number>;
let gate: Promise<void> | null; // holds the rewrite answer back until a test releases it
let rewriteReply: { ok: boolean; status?: number; body: Record<string, unknown> };
let root: Root; let host: HTMLDivElement; let errors: unknown[];
const origError = console.error;

const prepOf = (r: Row) => ({
  id: r.id, matchesToday: true, day: "2026-12-07", cached: true, kind: r.kind, chosenVariant: r.finalText ? "v1" : null, finalText: r.finalText, status: "prepared", outcome: null, corrections: 0, learned: [], performance: null,
  prepared: { kind: r.kind, title: "Outreach", summary: "", sections: [], facts: [], needs: [], learned: [], platform: "other", ...(r.channel ? { channel: r.channel } : {}), variants: [{ id: "v1", label: "Personal", text: r.text }, ...(r.text2 ? [{ id: "v2", label: "Direct", text: r.text2 }] : [])] },
});
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status });

beforeEach(() => {
  errors = []; calls = []; failRecord = false; gate = null; holdEdit = null; savedSeq = {}; rewriteReply = { ok: true, body: { ok: true, channel: "whatsapp", subject: "", text: "Hi Sam. How do you pick what to drop?" } };
  rows = {
    [D1]: { id: D1, project: P1, kind: "outreach", text: "Project one starting text.", finalText: null },
    [D2]: { id: D2, project: P2, kind: "outreach", text: "Project two starting text.", finalText: null, channel: "email" },
    [KIT]: { id: KIT, project: P1, kind: "validation_kit", text: "Interview kit text.", finalText: null },
  };
  console.error = (...a: unknown[]) => { errors.push(a); };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { body?: string }) => {
    const body = init?.body ? JSON.parse(init.body) : {};
    calls.push({ url, body });
    if (url === "/api/ai/prep") {
      const r = rows[body.prepId as string];
      if (!r) return json({ ok: false, error: "not found" }, 404);
      if (body.expectProject && r.project !== body.expectProject) return json({ ok: false, error: "That draft belongs to a different project, so it was not opened here.", reason: "prep_other_project" }, 409);
      return json({ ok: true, prep: prepOf(r) });
    }
    if (url === "/api/ai/prep/record") {
      if (failRecord) return json({ ok: false, error: "x" }, 500);
      if (body.event === "edited" && holdEdit) await holdEdit;
      const id = body.id as string;
      const seq = body.seq as number;
      if (seq <= (savedSeq[id] ?? 0)) return json({ ok: false, error: "stale draft save" }, 409);
      savedSeq[id] = seq;
      const r = rows[id];
      if (body.event === "channel") r.channel = body.channel as string;
      else if (typeof body.finalText === "string") r.finalText = body.finalText;
      return json({ ok: true });
    }
    if (url === "/api/ai/prep/rewrite") { const reply = rewriteReply; if (gate) await gate; return json(reply.body, reply.status ?? 200); }
    return json({ ok: true });
  }));
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); console.error = origError; vi.unstubAllGlobals(); });

const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const open = async (id: string, project = rows[id].project, extra: Record<string, unknown> = {}) => {
  await act(async () => { root.render(<PreparedWork key={`${project}|${id}`} task={TASK} projectId={project} prepId={id} kindHint={rows[id].kind} lockProject {...extra} />); });
  await flush(); await flush();
};
const pill = () => host.querySelector(".bm-ch-pill") as HTMLButtonElement | null;
const ta = () => host.querySelector("textarea") as HTMLTextAreaElement;
const setValue = (el: HTMLInputElement | HTMLTextAreaElement, v: string) => {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, v); el.dispatchEvent(new Event("input", { bubbles: true }));
};
const click = async (el: Element | null) => { await act(async () => { (el as HTMLElement).click(); }); await flush(); await flush(); };
const choose = async (label: string) => { await click(pill()); await click([...host.querySelectorAll('[role="option"]')].find((o) => o.textContent?.includes(label)) ?? null); };
const buttons = () => [...host.querySelectorAll("button")].map((b) => b.textContent ?? "");
const blur = async (el: HTMLElement) => { await act(async () => { el.dispatchEvent(new FocusEvent("focusout", { bubbles: true })); }); await flush(); await flush(); };
const recordCalls = () => calls.filter((c) => c.url === "/api/ai/prep/record");

describe("channel control on an outreach draft", () => {
  it("an older draft with no stored channel shows 'Choose channel', keeps its text and picks nothing for the founder", async () => {
    await open(D1);
    expect(pill()!.textContent).toBe("Choose channel");
    expect(ta().value).toBe("Project one starting text.");
    expect(buttons()).toContain("Copy");
    expect(buttons().join("|")).not.toMatch(/Send/);
    expect(recordCalls()).toHaveLength(0);
  });

  it("choosing a channel saves it with the draft only: text untouched, no model call, Copy label changes, nothing sent", async () => {
    await open(D1);
    await act(async () => { setValue(ta(), "My own edit."); }); await blur(ta());
    const before = recordCalls().length;
    await choose("WhatsApp");
    expect(pill()!.textContent).toContain("WhatsApp");
    expect(pill()!.textContent).toContain("Change");
    expect(ta().value).toBe("My own edit.");
    expect(buttons()).toContain("Copy WhatsApp draft");
    const added = recordCalls().slice(before);
    expect(added).toHaveLength(1);
    expect(added[0].body).toMatchObject({ id: D1, event: "channel", channel: "whatsapp" });
    expect(added[0].body.finalText).toBeUndefined();
    expect(calls.some((c) => c.url.includes("rewrite") || c.url === "/api/ai/prep" && c.body.regenerate === true)).toBe(false);
    await choose("LinkedIn DM");
    expect(buttons()).toContain("Copy LinkedIn DM");
    await choose("Email");
    expect(buttons()).toContain("Copy email draft");
    expect(rows[D1].finalText).toBe("My own edit.");
  });

  it("reopening restores that draft's channel and edits", async () => {
    await open(D1);
    await act(async () => { setValue(ta(), "Kept across reopen."); }); await blur(ta());
    await choose("LinkedIn DM");
    await act(async () => root.unmount()); root = createRoot(host);
    await open(D1);
    expect(pill()!.textContent).toContain("LinkedIn DM");
    expect(ta().value).toBe("Kept across reopen.");
  });

  it("two projects with identical task wording keep separate channels and text, and nothing carries over when switching", async () => {
    await open(D1); await choose("WhatsApp");
    await act(async () => { setValue(ta(), "One edit."); }); await blur(ta());
    await open(D2);
    expect(pill()!.textContent).toContain("Email");
    expect((host.querySelector('[aria-label="Email body"]') as HTMLTextAreaElement).value).toBe("Project two starting text.");
    expect(host.textContent).not.toContain("One edit.");
    await open(D1);
    expect(pill()!.textContent).toContain("WhatsApp");
    expect(ta().value).toBe("One edit.");
  });

  it("a Copied confirmation does not follow the founder to another project", async () => {
    Object.assign(navigator, { clipboard: { writeText: vi.fn(async () => undefined) } });
    await open(D1); await choose("WhatsApp");
    await click([...host.querySelectorAll("button")].find((b) => b.textContent === "Copy WhatsApp draft") ?? null);
    expect(host.textContent).toContain("Copied");
    await open(D2);
    expect(host.textContent).not.toContain("Copied");
  });

  it("only outreach drafts have the picker", async () => {
    await open(KIT);
    expect(pill()).toBeNull();
  });

  it("a channel the handoff genuinely carried is used only when the draft has none, and is saved", async () => {
    await open(D1, P1, { channelHint: "whatsapp" });
    expect(pill()!.textContent).toContain("WhatsApp");
    expect(rows[D1].channel).toBe("whatsapp");
    await open(D2, P2, { channelHint: "whatsapp" });
    expect(pill()!.textContent).toContain("Email"); // the draft's own saved channel wins
    expect(rows[D2].channel).toBe("email");
  });

  it("an invalid hint is ignored", async () => {
    await open(D1, P1, { channelHint: "sms" });
    expect(pill()!.textContent).toBe("Choose channel");
  });
});

describe("saving and copying honestly", () => {
  it("keeps both an in-flight text edit and a newly chosen channel after reopening", async () => {
    await open(D1);
    let release!: () => void;
    holdEdit = new Promise<void>((resolve) => { release = resolve; });
    try {
      await act(async () => { setValue(ta(), "Keep this exact edit after reopening."); });
      await blur(ta());
      expect(recordCalls().map((c) => c.body.event)).toEqual(["edited"]);
      await choose("WhatsApp");
      expect(recordCalls().map((c) => c.body.event)).toEqual(["edited"]);
    } finally {
      release();
      await flush();
    }
    expect(recordCalls().map((c) => c.body.event)).toEqual(["edited", "channel"]);
    await open(D2);
    await open(D1);
    expect(ta().value).toBe("Keep this exact edit after reopening.");
    expect(pill()!.textContent).toContain("WhatsApp");
  });

  it("says the choice is not saved when the save fails, and keeps it selected on the page", async () => {
    await open(D1); failRecord = true;
    await choose("Email");
    expect(host.textContent).toContain("Channel not saved");
    expect(pill()!.textContent).toContain("Email");
    expect(rows[D1].channel).toBeUndefined();
  });

  it("clipboard failure: no confirmation, the text is selected, and the draft is not counted as used", async () => {
    Object.assign(navigator, { clipboard: { writeText: vi.fn(async () => { throw new Error("denied"); }) } });
    await open(D1); await choose("WhatsApp");
    const before = recordCalls().length;
    await click([...host.querySelectorAll("button")].find((b) => b.textContent === "Copy WhatsApp draft") ?? null);
    expect(host.textContent).not.toMatch(/Copied/);
    expect(host.textContent).toContain("Could not copy automatically");
    expect(ta().selectionStart).toBe(0);
    expect(ta().selectionEnd).toBe(ta().value.length);
    expect(recordCalls().slice(before).some((c) => c.body.event === "used")).toBe(false);
  });

  it("clipboard success says Copied and that nothing was sent", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    await open(D1); await choose("LinkedIn DM");
    await click([...host.querySelectorAll("button")].find((b) => b.textContent === "Copy LinkedIn DM") ?? null);
    expect(writeText).toHaveBeenCalledWith("Project one starting text.");
    expect(host.textContent).toContain("Nothing was sent");
  });

  it("email keeps subject and body separate and copies them together", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    await open(D1); await choose("Email");
    const subject = host.querySelector('[aria-label="Email subject"]') as HTMLInputElement;
    expect(subject).not.toBeNull();
    await act(async () => { setValue(subject, "A question"); });
    expect((host.querySelector('[aria-label="Email body"]') as HTMLTextAreaElement).value).toBe("Project one starting text.");
    await click([...host.querySelectorAll("button")].find((b) => b.textContent === "Copy email draft") ?? null);
    expect(writeText).toHaveBeenCalledWith("Subject: A question\n\nProject one starting text.");
  });
});

describe("Rewrite for the channel is a separate, explicit action", () => {
  it("is only offered once a channel is chosen, and changing channel never calls it", async () => {
    await open(D1);
    expect(buttons().join("|")).not.toMatch(/Rewrite for/);
    await choose("WhatsApp");
    expect(buttons()).toContain("Rewrite for WhatsApp");
    expect(calls.some((c) => c.url.includes("rewrite"))).toBe(false);
  });

  it("keeps the existing draft if the founder keeps it, and replaces it only when the rewrite is used", async () => {
    await open(D1); await choose("WhatsApp");
    await click([...host.querySelectorAll("button")].find((b) => b.textContent === "Rewrite for WhatsApp") ?? null);
    expect(host.textContent).toContain("Your draft is not changed yet");
    expect(ta().value).toBe("Project one starting text.");
    await click([...host.querySelectorAll("button")].find((b) => b.textContent === "Keep my draft") ?? null);
    expect(ta().value).toBe("Project one starting text.");
    expect(rows[D1].finalText).toBeNull();
    await click([...host.querySelectorAll("button")].find((b) => b.textContent === "Rewrite for WhatsApp") ?? null);
    await click([...host.querySelectorAll("button")].find((b) => b.textContent === "Use this rewrite") ?? null);
    expect(ta().value).toBe("Hi Sam. How do you pick what to drop?");
    expect(rows[D1].finalText).toBe("Hi Sam. How do you pick what to drop?");
  });

  it("a failed rewrite leaves the draft and says so", async () => {
    rewriteReply = { ok: false, status: 502, body: { ok: false, error: "Could not rewrite this just now. Your draft is unchanged." } };
    await open(D1); await choose("WhatsApp");
    await click([...host.querySelectorAll("button")].find((b) => b.textContent === "Rewrite for WhatsApp") ?? null);
    expect(host.textContent).toContain("Your draft is unchanged.");
    expect(ta().value).toBe("Project one starting text.");
  });
});

describe("project named by the link", () => {
  it("a draft of another project is refused and never shown", async () => {
    await open(D1, P2);
    expect(host.querySelector("textarea")).toBeNull();
    expect(host.textContent).toContain("different project");
    expect(pill()).toBeNull();
  });
});

describe("keyboard and motion", () => {
  it("arrow keys move through the options, Escape closes and returns focus to the pill", async () => {
    await open(D1);
    pill()!.focus();
    await click(pill());
    const opts = () => [...host.querySelectorAll('[role="option"]')] as HTMLButtonElement[];
    expect(opts()).toHaveLength(3);
    expect(document.activeElement).toBe(opts()[0]);
    await act(async () => { opts()[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); }); await flush();
    expect(document.activeElement).toBe(opts()[1]);
    await act(async () => { opts()[1].dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); }); await flush();
    expect(host.querySelector('[role="listbox"]')).toBeNull();
    expect(document.activeElement).toBe(pill());
    expect(rows[D1].channel).toBeUndefined();
  });

  it("choosing returns focus to the pill; options carry an icon and a text label", async () => {
    await open(D1);
    await click(pill());
    for (const o of host.querySelectorAll('[role="option"]')) { expect(o.querySelector("svg")).not.toBeNull(); expect((o.textContent ?? "").trim().length).toBeGreaterThan(3); }
    await click(host.querySelector('[role="option"]'));
    expect(document.activeElement).toBe(pill());
  });

  it("the fade is declared only for people who have not asked for reduced motion", async () => {
    await open(D1);
    const css = host.querySelector("style")!.textContent ?? "";
    const outside = css.replace(/@media \(prefers-reduced-motion:no-preference\)\{[\s\S]*$/, "");
    expect(css).toContain("@media (prefers-reduced-motion:no-preference)");
    expect(outside).not.toMatch(/animation/);
  });
});

describe("a rewrite is bound to its draft, channel, variant and text revision", () => {
  const PROPOSAL = "Hi Sam. How do you pick what to drop?";
  const hold = () => { let release!: () => void; gate = new Promise<void>((r) => { release = r; }); return release; };
  const button = (name: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === name) ?? null;
  const tab = (name: string) => [...host.querySelectorAll('[role="tab"]')].find((b) => b.textContent === name) ?? null;
  const area = () => host.querySelector("textarea") as HTMLTextAreaElement;
  const settle = async (release: () => void) => { await act(async () => { release(); }); await flush(); await flush(); };
  const startRewrite = async () => { await click(button("Rewrite for WhatsApp")); };
  const setup = async () => { rows[D1].text2 = "Second variant text."; await open(D1); await choose("WhatsApp"); };

  it("editing the text while the rewrite is in flight drops the answer and keeps the newer text", async () => {
    await setup(); const release = hold();
    await startRewrite();
    expect(buttons()).toContain("Rewriting…");
    await act(async () => { setValue(area(), "Newer text I typed meanwhile."); });
    await settle(release);
    expect(host.textContent).not.toContain("Use this rewrite");
    expect(host.textContent).not.toContain("Your draft is not changed yet");
    expect(area().value).toBe("Newer text I typed meanwhile.");
    expect(buttons()).toContain("Rewrite for WhatsApp"); // free to ask again
  });

  it("an edit that is typed and then undone still counts as a change", async () => {
    await setup(); const release = hold();
    await startRewrite();
    await act(async () => { setValue(area(), "Something else."); });
    await act(async () => { setValue(area(), "Project one starting text."); });
    await settle(release);
    expect(host.textContent).not.toContain("Use this rewrite");
    expect(area().value).toBe("Project one starting text.");
  });

  it("switching variant while the rewrite is in flight drops the answer and touches neither variant", async () => {
    await setup(); const release = hold();
    await startRewrite();
    await click(tab("Direct"));
    await settle(release);
    expect(host.textContent).not.toContain("Use this rewrite");
    expect(area().value).toBe("Second variant text.");
    await click(tab("Personal"));
    expect(area().value).toBe("Project one starting text.");
    expect(host.textContent).not.toContain("Use this rewrite"); // not revived by switching back
    expect(rows[D1].finalText).toBeNull();
  });

  it("changing channel while the rewrite is in flight drops the answer", async () => {
    await setup(); const release = hold();
    await startRewrite();
    await choose("LinkedIn DM");
    await settle(release);
    expect(host.textContent).not.toContain("Use this rewrite");
    expect(area().value).toBe("Project one starting text.");
  });

  it("a late rewrite cannot replace the newer answer after switching away and back", async () => {
    await setup();
    rewriteReply = { ok: true, body: { ok: true, channel: "whatsapp", text: "Older rewrite A" } };
    const releaseA = hold();
    await startRewrite();
    await choose("LinkedIn DM");
    await choose("WhatsApp");
    rewriteReply = { ok: true, body: { ok: true, channel: "whatsapp", text: "Newer rewrite B" } };
    const releaseB = hold();
    await startRewrite();
    await settle(releaseB);
    expect(host.textContent).toContain("Newer rewrite B");
    await settle(releaseA);
    expect(host.textContent).toContain("Newer rewrite B");
    expect(host.textContent).not.toContain("Older rewrite A");
    expect(area().value).toBe("Project one starting text.");
    expect(rows[D1].finalText).toBeNull();
  });

  it("a proposal already on screen is discarded when the text is edited, and its Use button cannot overwrite the edit", async () => {
    await setup();
    await startRewrite();
    expect(host.textContent).toContain("Use this rewrite");
    await act(async () => { setValue(area(), "My edit after the proposal."); });
    expect(host.textContent).not.toContain("Use this rewrite");
    expect(area().value).toBe("My edit after the proposal.");
    expect(rows[D1].finalText).not.toBe(PROPOSAL);
  });

  it("a proposal already on screen is discarded when the variant changes", async () => {
    await setup();
    await startRewrite();
    expect(host.textContent).toContain("Use this rewrite");
    await click(tab("Direct"));
    expect(host.textContent).not.toContain("Use this rewrite");
    expect(area().value).toBe("Second variant text.");
  });

  it("with nothing changed, the answer is shown and applies only to the variant it was asked for", async () => {
    await setup(); const release = hold();
    await click(tab("Direct"));
    await startRewrite();
    await settle(release);
    await click(button("Use this rewrite"));
    expect(area().value).toBe(PROPOSAL);
    await click(tab("Personal"));
    expect(area().value).toBe("Project one starting text.");
  });
});
