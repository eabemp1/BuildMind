import { describe, it, expect, vi, beforeEach } from "vitest";
import { FakeDb } from "../helpers/fakeAdmin";

const A = "0b328401-d620-482e-87b6-a2ad032cd683";
const P1 = "3c952be8-0da3-4683-9ece-ce33257225ac";
const P2 = "4d063cf9-1eb4-4794-8fdf-df44368336bd";
const D1 = "5b1f2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const D2 = "6c2a3d4e-5f60-4b7c-9d8e-0f1a2b3c4d5e";
const KIT = "7d3b4e5f-6071-4c8d-8e9f-1a2b3c4d5e6f";
const h = vi.hoisted(() => ({ db: null as unknown, model: vi.fn() }));

vi.mock("@/app/api/ai/_planCheck", () => ({ getRouteUser: async () => ({ ok: true, userId: "0b328401-d620-482e-87b6-a2ad032cd683", plan: "free" }) }));
vi.mock("@/app/api/ai/_usageGate", () => ({ gateAIUsage: async () => null }));
vi.mock("@/app/api/ai/_utils", () => ({ hasAdminEnv: () => true }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.db }));
vi.mock("@/lib/ai-providers", () => ({ callModelJSON: (...a: unknown[]) => h.model(...a) }));
vi.mock("@/lib/search", () => ({ webSearch: async () => ({ results: [], scraped: false, provider: "none" }) }));
vi.mock("@/lib/server/founderSnapshot", () => ({ getFounderSnapshot: async () => ({ streak: 0, activeDaysThisWeek: 0 }) }));

import { POST as record } from "@/app/api/ai/prep/record/route";
import { POST as prep } from "@/app/api/ai/prep/route";
import { POST as rewrite } from "@/app/api/ai/prep/rewrite/route";
import { GET as todayDraft } from "@/app/api/today/draft/route";
import { joinEmail, splitEmail, copyText, CHANNEL_META, isChannel } from "@/lib/prep/channels";
import type { FakeDb as Db } from "../helpers/fakeAdmin";

const post = (fn: (r: Request) => Promise<Response>, body: unknown) => fn(new Request("http://x/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).then(async (r) => ({ status: r.status, body: await r.json() }));
const db = () => h.db as Db;
const row = (id: string) => db().rows("prepared_work").find((r) => r.id === id)!;
const TASK = "Message three founders about how they pick what to drop";
const mk = (id: string, project: string, kind = "outreach", extra: Record<string, unknown> = {}) => ({
  id, user_id: A, project_id: project, day: "2026-01-01", task_hash: `a:${id}|${kind}`, task_text: TASK, kind, platform: "other",
  payload: { title: "Outreach", summary: "s", sections: [], facts: [], needs: [], learned: [], variants: [{ id: "v1", label: "Personal", text: "Hi Sam, how do you pick what to drop?" }] },
  chosen_variant: null, final_text: null, status: "prepared", outcome: null, ...extra,
});

const cacheRow = (project: string, day: string, task: string, instance?: string) => ({ user_id: A, key: "today_action_cache", updated_at: "2026-12-07T08:00:00.000Z", value: { date: day, projectId: project, stage: "Idea", data: { action: task }, ...(instance ? { instance } : {}) } });

beforeEach(() => {
  h.model.mockReset();
  h.db = new FakeDb({
    projects: [{ id: P1, user_id: A, name: "One", description: "d", problem: "p", target_users: "founders", startup_stage: "Growth" }, { id: P2, user_id: A, name: "Two", description: "d", problem: "p", target_users: "founders", startup_stage: "Growth" }],
    prepared_work: [mk(D1, P1), mk(D2, P2), mk(KIT, P1, "validation_kit")],
    user_behavior_state: [],
  });
});

describe("the channel is saved with the draft", () => {
  it("saves a channel, and the same draft reopens with it and with the founder's edits, with no model call", async () => {
    await post(record, { id: D1, event: "edited", variantId: "v1", finalText: "My own words." });
    const r = await post(record, { id: D1, event: "channel", channel: "whatsapp" });
    expect(r.status).toBe(200);
    // The text and status are untouched by a channel change.
    expect(row(D1).final_text).toBe("My own words.");
    expect(row(D1).status).toBe("edited");
    const reopened = await post(prep, { task: TASK, projectId: P1, prepId: D1 });
    expect(reopened.body.prep.prepared.channel).toBe("whatsapp");
    expect(reopened.body.prep.finalText).toBe("My own words.");
    expect(h.model).not.toHaveBeenCalled();
  });

  it("two projects with identical task wording keep separate channels and edits", async () => {
    await post(record, { id: D1, event: "channel", channel: "whatsapp" });
    await post(record, { id: D2, event: "channel", channel: "email" });
    await post(record, { id: D1, event: "edited", variantId: "v1", finalText: "Project one text." });
    await post(record, { id: D2, event: "edited", variantId: "v1", finalText: "Project two text." });
    const one = await post(prep, { task: TASK, projectId: P1, prepId: D1 });
    const two = await post(prep, { task: TASK, projectId: P2, prepId: D2 });
    expect([one.body.prep.prepared.channel, one.body.prep.finalText]).toEqual(["whatsapp", "Project one text."]);
    expect([two.body.prep.prepared.channel, two.body.prep.finalText]).toEqual(["email", "Project two text."]);
  });

  it("an older draft with no stored channel reopens with none and keeps its text", async () => {
    await post(record, { id: D1, event: "edited", variantId: "v1", finalText: "Older edit." });
    const r = await post(prep, { task: TASK, projectId: P1, prepId: D1 });
    expect(r.body.prep.prepared.channel).toBeUndefined();
    expect(r.body.prep.finalText).toBe("Older edit.");
  });

  it("rejects an unknown channel and a draft that is not outreach, and changes nothing", async () => {
    expect((await post(record, { id: D1, event: "channel", channel: "sms" })).status).toBe(400);
    expect((await post(record, { id: D1, event: "channel" })).status).toBe(400);
    expect((await post(record, { id: KIT, event: "channel", channel: "email" })).status).toBe(400);
    expect(row(D1).payload).not.toHaveProperty("channel");
    expect(row(KIT).payload).not.toHaveProperty("channel");
  });

  it("a channel save older than one already stored is refused, so a slow save cannot undo a newer choice", async () => {
    await post(record, { id: D1, event: "channel", channel: "email", seq: 200 });
    const late = await post(record, { id: D1, event: "channel", channel: "whatsapp", seq: 100 });
    expect(late.status).toBe(409);
    expect((row(D1).payload as { channel: string }).channel).toBe("email");
  });
});

describe("opening a draft from a Today link that names the project", () => {
  it("refuses a draft that belongs to another project instead of showing it", async () => {
    const r = await post(prep, { task: TASK, projectId: P2, expectProject: P2, prepId: D1 });
    expect(r.status).toBe(409);
    expect(r.body.reason).toBe("prep_other_project");
    expect(h.model).not.toHaveBeenCalled();
  });
  it("opens the draft when the project matches", async () => {
    const r = await post(prep, { task: TASK, projectId: P1, expectProject: P1, prepId: D1 });
    expect(r.status).toBe(200);
    expect(r.body.prep.id).toBe(D1);
  });
  it("Today's draft lookup returns the exact draft id for this project only", async () => {
    const { actionIdFor } = await import("@/lib/actionId");
    const day = new Date().toISOString().slice(0, 10);
    for (const [id, project] of [[D1, P1], [D2, P2]]) Object.assign(db().rows("prepared_work").find((r) => r.id === id)!, { day, task_hash: `${actionIdFor({ projectId: project, dayKey: day, task: TASK })}~inst-${project}|outreach` });
    const get = (p: string) => todayDraft(new Request(`http://x/api/today/draft?task=${encodeURIComponent(TASK)}&day=${day}&mk=outreach&project=${p}`)).then((r) => r.json());
    // Today holds one action at a time (one cache row per founder): P1's, then P2's.
    const row = cacheRow(P1, day, TASK, `inst-${P1}`); db().rows("user_behavior_state").push(row);
    expect((await get(P1)).draft.id).toBe(D1);
    expect((await get(P2)).draft).toBeNull(); // not Today's action: nothing offered
    row.value = cacheRow(P2, day, TASK, `inst-${P2}`).value;
    expect((await get(P2)).draft.id).toBe(D2);
  });
});

describe("Rewrite for a channel is a separate, explicit, non-destructive action", () => {
  it("returns a proposal and saves nothing", async () => {
    await post(record, { id: D1, event: "edited", variantId: "v1", finalText: "Hi Sam, how do you pick what to drop when a week goes wrong?" });
    const before = JSON.stringify(row(D1));
    h.model.mockResolvedValueOnce({ subject: "", text: "Hi Sam, how do you pick what to drop when a week goes wrong?\n\nWould you tell me about last time?" });
    const r = await post(rewrite, { id: D1, channel: "whatsapp", text: "Hi Sam, how do you pick what to drop when a week goes wrong?" });
    expect(r.status).toBe(200);
    expect(r.body.text).toContain("Hi Sam");
    expect(JSON.stringify(row(D1))).toBe(before);
    expect(h.model).toHaveBeenCalledTimes(1);
  });
  it("an email rewrite carries its own subject; a missing subject is not offered", async () => {
    h.model.mockResolvedValueOnce({ subject: "How you pick what to drop", text: "Hi Sam, how do you pick what to drop when a week goes wrong?" });
    expect((await post(rewrite, { id: D1, channel: "email", text: "Hi Sam, how do you pick what to drop?" })).body.subject).toBe("How you pick what to drop");
    h.model.mockResolvedValueOnce({ subject: "", text: "Hi Sam, how do you pick what to drop when a week goes wrong?" });
    expect((await post(rewrite, { id: D1, channel: "email", text: "Hi Sam, how do you pick what to drop?" })).status).toBe(422);
  });
  it("a model failure leaves the draft unchanged and says so", async () => {
    const before = JSON.stringify(row(D1));
    h.model.mockRejectedValueOnce(new Error("provider down"));
    const r = await post(rewrite, { id: D1, channel: "linkedin_dm", text: "Hi Sam, how do you pick what to drop?" });
    expect(r.status).toBe(502);
    expect(r.body.error).toMatch(/unchanged/i);
    expect(JSON.stringify(row(D1))).toBe(before);
  });
  it("does not offer a rewrite that invents the founder's experience", async () => {
    h.model.mockResolvedValueOnce({ subject: "", text: "I own a repair shop and my customers told me they love it. How do you pick what to drop?" });
    expect((await post(rewrite, { id: D1, channel: "whatsapp", text: "Hi Sam, how do you pick what to drop?" })).status).toBe(422);
  });
  it("is refused for another founder's draft, an unknown channel and a non-outreach draft", async () => {
    (db().rows("prepared_work").find((r) => r.id === D2)!).user_id = "someone-else";
    expect((await post(rewrite, { id: D2, channel: "email", text: "Hi Sam, how do you pick what to drop?" })).status).toBe(404);
    expect((await post(rewrite, { id: D1, channel: "sms", text: "Hi Sam, how do you pick what to drop?" })).status).toBe(400);
    expect((await post(rewrite, { id: KIT, channel: "email", text: "Hi Sam, how do you pick what to drop?" })).status).toBe(400);
    expect(h.model).not.toHaveBeenCalled();
  });
});

describe("channel helpers", () => {
  it("only the three v1 channels are valid, with their copy labels", () => {
    expect(isChannel("whatsapp") && isChannel("linkedin_dm") && isChannel("email")).toBe(true);
    expect(isChannel("sms") || isChannel(null) || isChannel("")).toBe(false);
    expect(CHANNEL_META.whatsapp.copy).toBe("Copy WhatsApp draft");
    expect(CHANNEL_META.linkedin_dm.copy).toBe("Copy LinkedIn DM");
    expect(CHANNEL_META.email.copy).toBe("Copy email draft");
  });
  it("email keeps subject and body separate and round-trips", () => {
    expect(splitEmail("Subject: Hello\n\nBody line.")).toEqual({ subject: "Hello", body: "Body line." });
    expect(splitEmail("Just a body.")).toEqual({ subject: "", body: "Just a body." });
    expect(joinEmail("Hello", "Body line.")).toBe("Subject: Hello\n\nBody line.");
    expect(joinEmail("", "Body line.")).toBe("Body line.");
    expect(copyText("email", "Subject: Hello\n\nBody line.")).toBe("Subject: Hello\n\nBody line.");
    expect(copyText("whatsapp", "Plain text")).toBe("Plain text");
  });
});
