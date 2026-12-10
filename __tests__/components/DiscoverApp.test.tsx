// @vitest-environment jsdom
/**
 * Mounts the real Discover screen with a scripted network. Covers D01 (a failed request ends "Working", retry exists,
 * a slow reply for old assumptions or another route never fills the wrong card) and D02 (nothing reaches Today before an
 * explicit approval, and replacing a task names the project and the task). Synthetic data; no provider is called.
 */
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";

vi.mock("@/lib/queries", () => ({ useProjectsQuery: () => ({ data: [{ id: "p1", title: "Project One" }, { id: "p2", title: "Project Two" }] }) }));
vi.mock("next/link", () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));
import { RESEARCH_RULES } from "@/lib/discovery/research";
import DiscoverApp from "@/components/discover/DiscoverApp";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as unknown as { React: typeof React }).React = React; // the components use the automatic JSX runtime; vitest does not

const route = (id: string, segment: string, place: string) => ({ id, label: `Local buyers: ${place}`, geography: { kind: "local", place }, segment, user: segment, payer: segment, businessType: "service", workflow: "payments", assumptions: [], question: null });
const day = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
const claim = (o: Record<string, unknown>) => ({ id: "c", section: "who", text: "Claim text", type: "current_demand", kind: "self_report", sourceUrl: "https://a.example.org/1", publishedAt: day(20), observedAt: day(30), geography: "Accra", segment: "hawkers", quote: "quote one for the claim", ...o });
const result = (claims: unknown[], extra: Record<string, unknown> = {}) => ({ claims, sourcesRead: 2, partial: false, note: null, leads: [], rules: RESEARCH_RULES, ...extra });

type Req = { url: string; body: Record<string, unknown> };
let reqs: Req[];
let handlers: Array<(r: Req) => Promise<Response> | Response | undefined>;
let root: Root;
let host: HTMLDivElement;
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
const deferred = () => { let resolve!: (r: Response) => void; const p = new Promise<Response>((r) => { resolve = r; }); return { p, resolve }; };
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const buttons = (re: RegExp) => Array.from(host.querySelectorAll("button")).filter((b) => re.test(b.textContent ?? ""));
const click = async (re: RegExp, i = 0) => { await act(async () => { buttons(re)[i].click(); }); await flush(); };
const setValue = (el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, v: string) => {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, v);
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
};

beforeEach(() => {
  reqs = []; handlers = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { body?: string }) => {
    const r = { url, body: init?.body ? JSON.parse(init.body) : {} };
    reqs.push(r);
    for (const h of handlers) { const out = h(r); if (out) return out; }
    return json({ ok: true });
  }));
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

/** Opens the "I have an idea" form and submits it; the explore reply gives the routes. */
async function startExploration(routes: unknown[]) {
  handlers.unshift((r) => (r.url === "/api/discovery/explore" ? json({ ok: true, id: "e1", routes }) : undefined));
  await act(async () => { root.render(<DiscoverApp />); });
  await click(/I have an idea/);
  await act(async () => { setValue(host.querySelector("textarea") as HTMLTextAreaElement, "Laundry pickup for office workers in Accra"); });
  await act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  await flush();
}
const research = (r: Req) => r.url === "/api/discovery/research";

describe("D01: requests that fail, repeat or arrive late", () => {
  it("a network failure on explore ends Working and the form can be sent again", async () => {
    handlers.push((r) => (r.url === "/api/discovery/explore" ? Promise.reject(new Error("offline")) : undefined));
    await act(async () => { root.render(<DiscoverApp />); });
    await click(/I have an idea/);
    await act(async () => { setValue(host.querySelector("textarea") as HTMLTextAreaElement, "Laundry pickup"); });
    await act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await flush();
    expect(host.textContent).toContain("Could not reach the server");
    expect(buttons(/Working/)).toHaveLength(0);
    expect(buttons(/Find evidence/)[0].disabled).toBe(false);
  });

  it("a network failure on research keeps the search button, with a message", async () => {
    await startExploration([route("local:accra", "hawkers", "Accra")]);
    handlers.unshift((r) => (research(r) ? Promise.reject(new Error("offline")) : undefined));
    await click(/Search for evidence/);
    expect(host.textContent).toContain("Could not reach the server");
    expect(buttons(/Searching/)).toHaveLength(0);
    expect(buttons(/Search for evidence/)[0].disabled).toBe(false);
  });

  it("a partial result offers Search again, and the retry replaces it", async () => {
    await startExploration([route("local:accra", "hawkers", "Accra")]);
    handlers.unshift((r) => (research(r) ? json({ ok: true, result: result([], { partial: true, note: "The search provider did not answer. Nothing was lost. Try again." }) }) : undefined));
    await click(/Search for evidence/);
    expect(host.textContent).toContain("did not answer");
    expect(buttons(/Search again/)).toHaveLength(1);
    handlers.unshift((r) => (research(r) ? json({ ok: true, result: result([claim({ text: "Retry found this claim" })]) }) : undefined));
    await click(/Search again/);
    expect(host.textContent).toContain("Retry found this claim");
    expect(buttons(/Search again/)).toHaveLength(0);
    expect(reqs.filter(research)).toHaveLength(2);
  });

  it.each([
    ["limit", "Daily search limit reached"],
    ["unavailable", "Search unavailable"],
  ])("when no new search can run (%s), the evidence already on screen stays and the reason is said", async (failure, text) => {
    await startExploration([route("local:accra", "hawkers", "Accra")]);
    handlers.unshift((r) => (research(r) ? json({ ok: true, result: result([claim({ text: "Evidence already held" })], { partial: true, note: "Reading the sources took too long. Try again." }) }) : undefined));
    await click(/Search for evidence/);
    expect(host.textContent).toContain("Evidence already held");
    handlers.unshift((r) => (research(r) ? json({ ok: true, failure, note: text, result: null }) : undefined));
    await click(/Search again/);
    expect(host.textContent).toContain("Evidence already held");
    expect(host.textContent).toContain(text);
    expect(host.textContent).not.toContain("No readable sources");
  });

  it.each([
    ["limit", "Daily search limit reached"],
    ["unavailable", "Search unavailable"],
  ])("an older evidence card restored by a %s keeps a manual retry, which works once search recovers", async (failure, text) => {
    await startExploration([route("local:accra", "hawkers", "Accra")]);
    const older = result([claim({ text: "Older evidence" })]); // a complete, saved result: normally no retry button
    handlers.unshift((r) => (research(r) ? json({ ok: true, failure, note: text, result: older }) : undefined));
    await click(/Search for evidence/);
    expect(host.textContent).toContain("Older evidence");
    expect(host.textContent).toContain(text);
    const again = () => Array.from(host.querySelectorAll("button")).find((b) => /Search again/.test(b.textContent ?? ""));
    expect(again()).toBeTruthy(); // the retry is still there, on top of a card that is not partial
    handlers.unshift((r) => (research(r) ? json({ ok: true, result: result([claim({ text: "Fresh evidence" })]) }) : undefined));
    await click(/Search again/);
    expect(host.textContent).toContain("Fresh evidence");
    expect(again()).toBeUndefined(); // recovered: the card is current, the retry goes away
  });

  it("the tracker outage message itself is shown as-is (503), and the genuine 'switched off' answers still say so", async () => {
    await startExploration([route("local:accra", "hawkers", "Accra")]);
    const tracker = "AI usage tracking is temporarily unavailable. Please try again in a moment.";
    handlers.unshift((r) => (research(r) ? json({ ok: false, success: false, error: tracker }, 503) : undefined));
    await click(/Search for evidence/);
    expect(host.textContent).toContain(tracker);
    expect(host.textContent).not.toContain("not switched on");
    for (const reply of [json({ ok: false, error: "Live research is not switched on.", code: "live_research_off" }, 503), json({ ok: false, error: "Not found" }, 404), json({ ok: false, error: "Not available." }, 503)]) {
      const copy = reply.clone();
      handlers.unshift((r) => (research(r) ? copy.clone() : undefined));
      await click(/Search for evidence/);
      expect(host.textContent).toContain("not switched on");
    }
  });

  it("a refused retry (tracker outage or allowance used up) keeps the evidence on screen and the retry available", async () => {
    await startExploration([route("local:accra", "hawkers", "Accra")]);
    handlers.unshift((r) => (research(r) ? json({ ok: true, result: result([claim({ text: "Evidence already held" })], { partial: true, note: "Reading the sources took too long. Try again." }) }) : undefined));
    await click(/Search for evidence/);
    for (const [status, error] of [[503, "AI usage tracking is temporarily unavailable. Please try again in a moment."], [429, "Daily AI limit reached for AI Coach and other AI features (3 calls/day on the free plan)."]] as const) {
      handlers.unshift((r) => (research(r) ? json({ ok: false, success: false, error }, status) : undefined));
      await click(/Search again/);
      expect(host.textContent).toContain("Evidence already held");
      expect(host.textContent).toContain(error);
      expect(Array.from(host.querySelectorAll("button")).some((b) => /Search again/.test(b.textContent ?? ""))).toBe(true);
    }
  });

  it("a reply for assumptions the founder has since edited never fills the card", async () => {
    await startExploration([route("local:accra", "hawkers", "Accra")]);
    const slow = deferred();
    handlers.unshift((r) => (research(r) ? slow.p : undefined));
    await click(/Search for evidence/);
    expect(buttons(/Searching/)).toHaveLength(1);
    // The founder edits and re-saves while the search runs: same route id, new buyers.
    handlers.unshift((r) => (r.url === "/api/discovery/explore" ? json({ ok: true, id: "e1", routes: [route("local:accra", "market traders", "Accra")] }) : undefined));
    await act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await flush();
    await act(async () => { slow.resolve(json({ ok: true, result: result([claim({ text: "OLD ASSUMPTIONS CLAIM" })]) })); });
    await flush();
    expect(host.textContent).not.toContain("OLD ASSUMPTIONS CLAIM");
    expect(buttons(/Search for evidence/)).toHaveLength(1); // the edited route is ready for its own search
  });

  it("two routes searched together keep their own results, whichever reply comes first", async () => {
    await startExploration([route("local:accra", "hawkers", "Accra"), route("international:germany", "merchants", "Germany")]);
    const a = deferred(), b = deferred();
    handlers.unshift((r) => (research(r) ? (r.body.routeId === "local:accra" ? a.p : b.p) : undefined));
    await click(/Search for evidence/, 0);
    await click(/Search for evidence/, 0); // the first button is now "Searching…", so this is the second route's
    await act(async () => { b.resolve(json({ ok: true, result: result([claim({ text: "GERMANY ONLY CLAIM", geography: "Germany", segment: "merchants" })]) })); });
    await flush();
    await act(async () => { a.resolve(json({ ok: true, result: result([claim({ text: "ACCRA ONLY CLAIM" })]) })); });
    await flush();
    const sections = Array.from(host.querySelectorAll("section")).filter((s) => /Local buyers|International|Germany|Accra/.test(s.querySelector("h2")?.textContent ?? ""));
    const accra = sections.find((s) => s.querySelector("h2")?.textContent?.includes("Accra"))!;
    const germany = sections.find((s) => s.querySelector("h2")?.textContent?.includes("Germany"))!;
    expect(accra.textContent).toContain("ACCRA ONLY CLAIM");
    expect(accra.textContent).not.toContain("GERMANY ONLY CLAIM");
    expect(germany.textContent).toContain("GERMANY ONLY CLAIM");
    expect(germany.textContent).not.toContain("ACCRA ONLY CLAIM");
  });

  it("Back discards a search still in flight", async () => {
    await startExploration([route("local:accra", "hawkers", "Accra")]);
    const slow = deferred();
    handlers.unshift((r) => (research(r) ? slow.p : undefined));
    await click(/Search for evidence/);
    await click(/^Back$/);
    await act(async () => { slow.resolve(json({ ok: true, result: result([claim({ text: "LATE CLAIM" })]) })); });
    await flush();
    expect(host.textContent).not.toContain("LATE CLAIM");
  });
});

describe("D02: nothing reaches Today without an explicit approval", () => {
  const supported = [
    claim({ id: "w", section: "who", text: "Who claim", sourceUrl: "https://alpha.example.org/1", quote: "hawkers lose sales when customers have no change at all" }),
    claim({ id: "d", section: "do_now", text: "Do now claim", sourceUrl: "https://beta.example.net/2", quote: "traders ask neighbours for change before opening each morning" }),
  ];
  async function toApproval() {
    await startExploration([route("local:accra", "hawkers", "Accra")]);
    handlers.unshift((r) => (research(r) ? json({ ok: true, result: result(supported) }) : undefined));
    await click(/Search for evidence/);
    await click(/Prepare this check/);
    await act(async () => { setValue(host.querySelector("select") as HTMLSelectElement, "p2"); });
  }
  const decides = () => reqs.filter((r) => r.url === "/api/discovery/decide");

  it("exploring and preparing a check write nothing; Put this on Today names the project and sends the founder's own words", async () => {
    await toApproval();
    expect(decides()).toHaveLength(0);
    await act(async () => { setValue(host.querySelector("textarea[maxlength='300']") as HTMLTextAreaElement, "Ask five hawkers how they get paid today."); });
    await click(/Put this on Today/);
    expect(decides()).toHaveLength(1);
    expect(decides()[0].body).toMatchObject({ explorationId: "e1", decision: "explore", projectId: "p2", approvedCheck: "Ask five hawkers how they get paid today." });
    expect(decides()[0].body.dayKey).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(decides()[0].body.confirmReplace).toBeUndefined();
    expect(decides()[0].body.approvalId).toMatch(/^[0-9a-f-]{36}$/);
    expect(host.textContent).toContain("on Today for Project Two");
  });

  it("an existing different task is shown by name and replaced only after the founder confirms THAT task", async () => {
    await toApproval();
    const existing = { taskId: "a:1234567890abcdef", revision: "2026-12-05T10:00:00.000Z", existingProjectId: "p1", day: "2026-12-05", targetProjectId: "p2", replacement: "x" };
    handlers.unshift((r) => (r.url === "/api/discovery/decide" && !r.body.confirmReplace ? json({ ok: false, needsConfirm: true, existingTask: "Existing task text", existingProjectName: "Project One", targetProjectName: "Project Two", existing, error: "x" }, 409) : undefined));
    await click(/Put this on Today/);
    expect(host.textContent).toContain("Existing task text");
    expect(host.textContent).toContain("project: Project One");
    expect(host.textContent).toContain("Project Two");
    expect(decides()).toHaveLength(1);
    handlers.unshift((r) => (r.url === "/api/discovery/decide" && r.body.confirmReplace ? json({ ok: true, replacedTask: "Existing task text", stillOnToday: true }) : undefined));
    await click(/Replace it/);
    expect(decides()).toHaveLength(2);
    expect(decides()[1].body.confirmReplace).toEqual(existing); // exactly what the server showed, not the wording
    expect(decides()[1].body.approvalId).toBe(decides()[0].body.approvalId);
    expect(host.textContent).toContain("was replaced on Today");
  });

  it("declining the replacement sends nothing more and says nothing changed", async () => {
    await toApproval();
    handlers.unshift((r) => (r.url === "/api/discovery/decide" ? json({ ok: false, needsConfirm: true, existingTask: "Existing task text", existingProjectName: null, targetProjectName: "Project Two", existing: { taskId: "a:1", revision: "r", existingProjectId: null, day: "2026-12-05", targetProjectId: "p2", replacement: "x" }, error: "x" }, 409) : undefined));
    await click(/Put this on Today/);
    await click(/Keep what is there/);
    expect(decides()).toHaveLength(1);
    expect(host.textContent).toContain("Nothing changed");
  });

  it("a refused or failed save never claims the task was added", async () => {
    await toApproval();
    handlers.unshift((r) => (r.url === "/api/discovery/decide" ? json({ ok: false, pinned: true, error: "Today is showing the Break test you chose for this project." }, 409) : undefined));
    await click(/Put this on Today/);
    expect(host.textContent).toContain("Break test you chose");
    expect(host.textContent).not.toMatch(/Done\./);
  });

  const UNCONFIRMED = "We couldn't confirm the save. Try again to check.";
  it("a lost reply or an unconfirmed save says so, never 'nothing was changed', and is retried with the SAME approval id", async () => {
    await toApproval();
    handlers.unshift((r) => (r.url === "/api/discovery/decide" ? Promise.reject(new Error("offline")) : undefined));
    await click(/Put this on Today/);
    expect(host.textContent).toContain(UNCONFIRMED);
    expect(host.textContent).not.toMatch(/Nothing was changed|Nothing was added/);
    handlers.shift();
    handlers.unshift((r) => (r.url === "/api/discovery/decide" ? json({ ok: false, unconfirmed: true, error: UNCONFIRMED }, 500) : undefined));
    await click(/Try again/);
    expect(host.textContent).toContain(UNCONFIRMED);
    expect(host.textContent).not.toMatch(/Done\.|Nothing was changed/);
    handlers.unshift((r) => (r.url === "/api/discovery/decide" ? json({ ok: true, alreadyApplied: true, replacedTask: null }) : undefined));
    await click(/Try again/);
    const ids = decides().map((r) => r.body.approvalId);
    expect(ids).toHaveLength(3);
    expect(new Set(ids).size).toBe(1);
    expect(new Set(decides().map((r) => JSON.stringify({ ...r.body, dayKey: 0 }))).size).toBe(1); // same payload every time
    expect(host.textContent).toContain("already added");
  });

  it("a retry after midnight sends the original local day with the same approval id", async () => {
    await toApproval();
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date(2026, 11, 5, 23, 59, 30)); // local, just before midnight
      handlers.unshift((r) => (r.url === "/api/discovery/decide" ? Promise.reject(new Error("offline")) : undefined));
      await click(/Put this on Today/);
      expect(host.textContent).toContain(UNCONFIRMED);
      vi.setSystemTime(new Date(2026, 11, 6, 0, 0, 30)); // local, after midnight
      await click(/Try again/);
      const sent = decides();
      expect(sent).toHaveLength(2);
      expect(sent[0].body.dayKey).toBe("2026-12-05");
      expect(sent[1].body).toEqual(sent[0].body); // identical request: id, day, check, project
      // Changing the check is a new approval, so it takes the new day.
      await act(async () => { setValue(host.querySelector("textarea[maxlength='300']") as HTMLTextAreaElement, "A different check, worded another way."); });
      await click(/Put this on Today/);
      expect(decides()[2].body.dayKey).toBe("2026-12-06");
      expect(decides()[2].body.approvalId).not.toBe(sent[0].body.approvalId);
    } finally { vi.useRealTimers(); }
  });

  it("a retry after a confirmed replacement sends the same confirmation again", async () => {
    await toApproval();
    const existing = { taskId: "a:1234567890abcdef", revision: "2026-12-05T10:00:00.000Z", existingProjectId: "p1", day: "2026-12-05", targetProjectId: "p2", replacement: "x" };
    handlers.unshift((r) => (r.url === "/api/discovery/decide" && !r.body.confirmReplace ? json({ ok: false, needsConfirm: true, existingTask: "Existing task text", existingProjectName: "Project One", targetProjectName: "Project Two", existing, error: "x" }, 409) : undefined));
    await click(/Put this on Today/);
    handlers.unshift((r) => (r.url === "/api/discovery/decide" && r.body.confirmReplace ? json({ ok: false, unconfirmed: true, error: UNCONFIRMED }, 500) : undefined));
    await click(/Replace it/);
    expect(host.textContent).toContain(UNCONFIRMED);
    await click(/Try again/);
    const sent = decides().slice(1);
    expect(sent).toHaveLength(2);
    expect(sent[1].body.confirmReplace).toEqual(existing);
    expect(sent[1].body.approvalId).toBe(sent[0].body.approvalId);
  });

  it("changing the check or the project mid-retry gives a new approval id", async () => {
    await toApproval();
    handlers.unshift((r) => (r.url === "/api/discovery/decide" ? Promise.reject(new Error("offline")) : undefined));
    await click(/Put this on Today/);
    await act(async () => { setValue(host.querySelector("textarea[maxlength='300']") as HTMLTextAreaElement, "A different check, worded another way."); });
    await click(/Put this on Today/);
    const ids = decides().map((r) => r.body.approvalId);
    expect(ids).toHaveLength(2);
    expect(ids[0]).not.toBe(ids[1]);
  });
});
