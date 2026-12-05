import { describe, it, expect, vi, beforeEach } from "vitest";
import { FakeDb } from "../helpers/fakeAdmin";

const UID = "0b328401-d620-482e-87b6-a2ad032cd683";
const PID = "3c952be8-0da3-4683-9ece-ce33257225ac";

const h = vi.hoisted(() => ({ db: null as unknown, model: vi.fn(), search: vi.fn(), gate: vi.fn(async () => null as unknown) }));

vi.mock("@/app/api/ai/_planCheck", () => ({ getRouteUser: async () => ({ ok: true, userId: "0b328401-d620-482e-87b6-a2ad032cd683", plan: "free" }) }));
vi.mock("@/app/api/ai/_usageGate", () => ({ gateAIUsage: (...a: unknown[]) => h.gate(...(a as [])) }));
vi.mock("@/app/api/ai/_utils", () => ({ hasAdminEnv: () => true }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.db }));
vi.mock("@/lib/ai-providers", () => ({ callModelJSON: (...a: unknown[]) => h.model(...a) }));
vi.mock("@/lib/search", () => ({ webSearch: (...a: unknown[]) => h.search(...a) }));
vi.mock("@/lib/server/founderSnapshot", () => ({ getFounderSnapshot: async () => ({ streak: 3, activeDaysThisWeek: 4 }) }));

import { POST as prep } from "@/app/api/ai/prep/route";
import { POST as reply } from "@/app/api/ai/prep/reply/route";
import { POST as notes } from "@/app/api/ai/prep/notes/route";
import { POST as link } from "@/app/api/ai/prep/link/route";
import type { FakeDb as Db } from "../helpers/fakeAdmin";

const req = (body: unknown) => new Request("http://x/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const json = async (r: Response) => ({ status: r.status, body: await r.json() });
const db = () => h.db as Db;

const OUTREACH = { variants: [
  { label: "Personal", text: "Hi Sam, I'm researching how solo founders plan their week. What did you do the last time a plan fell apart mid-week?", why: "opens on them" },
  { label: "Curious", text: "Hi Sam, how do you decide what gets dropped when a week goes wrong? I'm asking a few founders who ship every Friday.", why: "asks about a decision" },
  { label: "Direct", text: "Hi Sam, I'm researching how solo founders pick their next task. Could I ask you two questions about your last week?", why: "clear ask" },
], sections: [{ heading: "Before you send", bullets: ["Pick someone who posted about planning this month.", "Quote one line from their post."] }], title: "Outreach", summary: "Three openers." };

beforeEach(() => {
  h.db = new FakeDb({ projects: [{ id: PID, user_id: UID, name: "BuildMind", description: "Daily execution system for solo founders", problem: "Founders lose momentum", target_users: "solo founders", startup_stage: "Growth", updated_at: "2026-10-19" }] });
  h.model.mockReset(); h.search.mockReset(); h.gate.mockReset(); h.gate.mockResolvedValue(null);
  h.search.mockResolvedValue({ results: [], scraped: false, provider: "none" });
});

describe("POST /api/ai/prep", () => {
  it("opens the exact saved draft by id, as the kind it was saved as, even when the task text reads like outreach", async () => {
    const KIT = "5b1f2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
    const payload = { title: "Interview kit", summary: "Questions about the last missed pickup.", variants: [], sections: [{ heading: "Questions", bullets: ["Tell me about the last bike that was not picked up."] }], facts: [], needs: [], learned: [] };
    await db().from("prepared_work").insert({ id: KIT, user_id: UID, project_id: PID, day: "2026-01-01", task_hash: "old", task_text: "Message three shops that missed a bike pickup", kind: "validation_kit", payload, status: "prepared" });
    h.model.mockResolvedValue(OUTREACH);
    const r = await json(await prep(req({ task: "Message three shops that missed a bike pickup", missionKind: null, projectId: PID, prepId: KIT })));
    expect(r.body.prep.id).toBe(KIT);
    expect(r.body.prep.kind).toBe("validation_kit");
    expect(r.body.prep.prepared.sections[0].heading).toBe("Questions");
    expect(h.model).not.toHaveBeenCalled();
    // Without the id the same words are guessed as outreach and a new draft is written: the bug.
    const guessed = await json(await prep(req({ task: "Message three shops that missed a bike pickup", missionKind: null, projectId: PID })));
    expect(guessed.body.prep.kind).toBe("outreach");
  });

  it("never opens somebody else's draft by id", async () => {
    const OTHER = "6c2a3d4e-5f60-4b7c-8d8e-0f1a2b3c4d5e";
    await db().from("prepared_work").insert({ id: OTHER, user_id: "11111111-1111-4111-8111-111111111111", project_id: null, day: "2026-01-01", task_hash: "z", task_text: "Message three shops that missed a bike pickup", kind: "validation_kit", payload: { title: "Theirs", summary: "", variants: [], sections: [{ heading: "Private", bullets: ["x"] }], facts: [], needs: [], learned: [] }, status: "prepared" });
    h.model.mockResolvedValue(OUTREACH);
    const r = await json(await prep(req({ task: "Message three shops that missed a bike pickup", missionKind: null, projectId: PID, prepId: OTHER })));
    expect(r.body.prep?.id).not.toBe(OTHER);
    expect(JSON.stringify(r.body)).not.toContain("Private");
  });

  it("a Redo that fails keeps the earlier draft instead of replacing it with a starting structure", async () => {
    const task = "Send a personalized WhatsApp message to a founder to book a 15 minute call";
    h.model.mockResolvedValue(OUTREACH);
    const first = await json(await prep(req({ task, missionKind: "outreach", projectId: PID })));
    expect(first.body.prep.prepared.variants).toHaveLength(3);
    h.model.mockReset(); h.model.mockRejectedValue(new Error("model down"));
    const redo = await json(await prep(req({ task, missionKind: "outreach", projectId: PID, regenerate: true })));
    expect(redo.body.reason).toBe("redo_failed");
    expect(redo.body.prep.prepared.variants).toHaveLength(3);
    expect(redo.body.prep.prepared.degraded).toBeFalsy();
    expect(db().rows("prepared_work")).toHaveLength(1);
    expect((db().rows("prepared_work")[0] as { payload: { degraded?: boolean } }).payload.degraded).toBeFalsy();
  });

  it("prepares outreach drafts, saves them, and serves the same ones from cache", async () => {
    h.model.mockResolvedValue(OUTREACH);
    const r = await json(await prep(req({ task: "Send a personalized WhatsApp message to a founder to book a 15 minute call", missionKind: "outreach", projectId: PID })));
    expect(r.status).toBe(200);
    expect(r.body.prep.kind).toBe("outreach");
    expect(r.body.prep.prepared.variants).toHaveLength(3);
    expect(db().rows("prepared_work")).toHaveLength(1);
    const calls = h.model.mock.calls.length;
    const again = await json(await prep(req({ task: "Send a personalized WhatsApp message to a founder to book a 15 minute call", missionKind: "outreach", projectId: PID })));
    expect(again.body.prep.cached).toBe(true);
    expect(again.body.prep.id).toBe(r.body.prep.id);
    expect(h.model.mock.calls.length).toBe(calls);
  });

  it("covers every task kind with something to show", async () => {
    h.model.mockResolvedValue({ title: "x", summary: "s", variants: OUTREACH.variants, sections: [{ heading: "Smallest version", body: "Ship the toggle only." }, { heading: "Steps", bullets: ["a", "b", "c"] }] });
    const tasks: Array<[string, string | null]> = [
      ["Rewrite the landing page headline", null], ["Write an SEO brief for founder drift", null], ["Send the October investor update", null],
      ["Record a 30 second demo video", null], ["Build the export button", "build"], ["Launch on Show HN", null], ["Share one lesson from this week", "publish"],
    ];
    for (const [task, mk] of tasks) {
      const r = await json(await prep(req({ task, missionKind: mk, projectId: PID })));
      expect(r.status, task).toBe(200);
      expect(r.body.prep, `no panel for: ${task}`).not.toBeNull();
    }
  });

  it("never returns nothing: if the model is down the founder still gets a starting structure; an ordinary reopen returns it as saved and only Redo replaces it", async () => {
    h.model.mockRejectedValue(new Error("model down"));
    const task = "Send a personalized WhatsApp message to a founder";
    const r = await json(await prep(req({ task, missionKind: "outreach", projectId: PID })));
    expect(r.body.prep).not.toBeNull();
    expect(r.body.prep.prepared.degraded).toBe(true);
    expect(r.body.prep.prepared.sections.length).toBeGreaterThan(0);
    h.model.mockResolvedValue(OUTREACH);
    const again = await json(await prep(req({ task, missionKind: "outreach", projectId: PID })));
    expect(again.body.prep.cached).toBe(true);
    expect(again.body.prep.prepared.degraded).toBe(true);
    const redo = await json(await prep(req({ task, missionKind: "outreach", projectId: PID, regenerate: true })));
    expect(redo.body.prep.cached).toBe(false);
    expect(redo.body.prep.prepared.degraded).toBeFalsy();
    expect(redo.body.prep.prepared.variants).toHaveLength(3);
  });

  it("gives every task an action plan, including rest days and tasks that match no specific kind", async () => {
    h.model.mockResolvedValue({ title: "Plan", summary: "s", variants: [], sections: [{ heading: "First move", body: "Open the notes." }, { heading: "Steps", bullets: ["a", "b", "c"] }] });
    for (const [task, mk] of [["Tidy your task list and close old tabs", "reset"], ["Think about the next quarter", null]] as Array<[string, string | null]>) {
      const r = await json(await prep(req({ task, missionKind: mk, projectId: PID })));
      expect(r.body.prep.kind).toBe("action_plan");
    }
  });

  it("says the migration is missing when the table does not exist", async () => {
    db().failTables.add("prepared_work");
    h.model.mockResolvedValue(OUTREACH);
    const r = await json(await prep(req({ task: "Send a personalized WhatsApp message to a founder", missionKind: "outreach", projectId: PID })));
    expect(r.body.reason).toBe("setup");
    expect(r.body.prep.id).toBeNull();
    expect(r.body.prep.prepared.variants).toHaveLength(3);
  });

  it("passes the AI-budget block through", async () => {
    h.gate.mockResolvedValue(new Response(JSON.stringify({ ok: false, error: "limit" }), { status: 429 }));
    const r = await json(await prep(req({ task: "Send a personalized WhatsApp message to a founder", missionKind: "outreach", projectId: PID })));
    expect(r.status).toBe(429);
  });
});

describe("reply, notes, link", () => {
  async function prepared(task = "Send a personalized WhatsApp message to a founder", mk: string | null = "outreach") {
    h.model.mockResolvedValue(OUTREACH);
    const r = await json(await prep(req({ task, missionKind: mk, projectId: PID })));
    return r.body.prep.id as string;
  }

  function markSent(id: string, finalText: string) {
    const row = db().rows("prepared_work").find((r) => r.id === id);
    if (!row) throw new Error("prepared row missing");
    row.status = "sent";
    row.final_text = finalText;
  }

  it("refuses drafting a reply before the draft was marked sent", async () => {
    const id = await prepared();
    const r = await json(await reply(req({ id, mode: "reply", theirReply: "Sounds ok but we already use a spreadsheet for this." })));
    expect(r.status).toBe(409);
  });

  it("drafts a reply, verifies the quote, and records that they replied", async () => {
    const id = await prepared();
    markSent(id, "Hi Sam, what did you do the last time a plan fell apart?");
    h.model.mockResolvedValue({ read: "question", summary: "Asks how it differs from a spreadsheet.", quote: "we already use a spreadsheet", reply: "Fair question. A spreadsheet shows the plan; BuildMind shows what you skipped. Want to see one real example?", nextStep: "Send an example." });
    const r = await json(await reply(req({ id, mode: "reply", theirReply: "Sounds ok but we already use a spreadsheet for this." })));
    expect(r.status).toBe(200);
    expect(r.body.assist.quote).toBe("we already use a spreadsheet");
    expect(db().rows("prepared_work")[0].outcome).toBe("replied");
  });

  it("drafts a follow-up when nobody answered", async () => {
    const id = await prepared();
    markSent(id, "Hi Sam, what did you do the last time a plan fell apart?");
    h.model.mockResolvedValue({ read: "unclear", summary: "", quote: "", reply: "Sam, one more angle: is it the planning or the following through that breaks first for you?", nextStep: "Send it in 3 days." });
    const r = await json(await reply(req({ id, mode: "followup" })));
    expect(r.status).toBe(200);
    expect(r.body.assist.reply).toContain("one more angle");
  });

  it("reads interview notes with verified quotes", async () => {
    const id = await prepared("Talk to 3 founders about how they pick tasks", "interview");
    const text = "Last month I paid for three planners and quit all of them. I would probably use something simpler if it existed. We tried a spreadsheet for two weeks.";
    h.model.mockResolvedValue({ themes: [{ theme: "Abandoned tools", quote: "Last month I paid for three planners and quit all of them." }, { theme: "Fake", quote: "I would pay 500 dollars right now" }], surprise: "", nextQuestion: "What did you switch to?" });
    const r = await json(await notes(req({ id, notes: text })));
    expect(r.status).toBe(200);
    expect(r.body.read.themes).toHaveLength(1);
  });

  it("saves a video link", async () => {
    const id = await prepared("Record a 30 second demo video", null);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ title: "BuildMind demo" }), { status: 200 })));
    const r = await json(await link(req({ id, url: "https://www.loom.com/share/0123456789abcdef0123456789abcdef" })));
    vi.unstubAllGlobals();
    expect(r.status).toBe(200);
    expect(r.body.recorded.title).toBe("BuildMind demo");
    expect((db().rows("prepared_work")[0].payload as { recorded?: unknown }).recorded).toBeTruthy();
  });
});
