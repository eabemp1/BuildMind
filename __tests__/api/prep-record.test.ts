import { describe, it, expect, vi, beforeEach } from "vitest";
import { FakeDb } from "../helpers/fakeAdmin";

const A = "0b328401-d620-482e-87b6-a2ad032cd683";
const B = "22222222-2222-4222-8222-222222222222";
const PID = "3c952be8-0da3-4683-9ece-ce33257225ac";
const PREP = "5b1f2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const h = vi.hoisted(() => ({ db: null as unknown, uid: "0b328401-d620-482e-87b6-a2ad032cd683", model: vi.fn() }));

vi.mock("@/app/api/ai/_planCheck", () => ({ getRouteUser: async () => ({ ok: true, userId: h.uid, plan: "free" }) }));
vi.mock("@/app/api/ai/_usageGate", () => ({ gateAIUsage: async () => null }));
vi.mock("@/app/api/ai/_utils", () => ({ hasAdminEnv: () => true }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.db }));
vi.mock("@/lib/ai-providers", () => ({ callModelJSON: (...a: unknown[]) => h.model(...a) }));
vi.mock("@/lib/search", () => ({ webSearch: async () => ({ results: [], scraped: false, provider: "none" }) }));
vi.mock("@/lib/server/founderSnapshot", () => ({ getFounderSnapshot: async () => ({ streak: 0, activeDaysThisWeek: 0 }) }));

import { POST as record } from "@/app/api/ai/prep/record/route";
import { POST as prep } from "@/app/api/ai/prep/route";
import type { FakeDb as Db } from "../helpers/fakeAdmin";

const call = (fn: (r: Request) => Promise<Response>, body: unknown) => fn(new Request("http://x/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).then(async (r) => ({ status: r.status, body: await r.json() }));
const db = () => h.db as Db;
const row = () => db().rows("prepared_work")[0];
const ORIGINAL = "Hi Sam, how do you pick what to drop when a week goes wrong?";

beforeEach(() => {
  h.uid = A; h.model.mockReset();
  h.db = new FakeDb({
    prepared_work: [{ id: PREP, user_id: A, project_id: PID, day: "2026-01-01", task_hash: "x", task_text: "Message three founders", kind: "outreach", platform: "whatsapp", payload: { title: "Outreach", summary: "s", sections: [], variants: [{ id: "v1", label: "Personal", text: ORIGINAL }] }, chosen_variant: null, final_text: null, status: "prepared", outcome: null }],
  });
});

describe("saving an edited draft", () => {
  it("an edit is stored and the same draft reopens with it, without regenerating", async () => {
    const edited = "Hi Sam, what did you drop last time a week went wrong, and why?";
    const r = await call(record, { id: PREP, event: "edited", variantId: "v1", originalText: ORIGINAL, finalText: edited });
    expect(r.status).toBe(200);
    expect(row().final_text).toBe(edited);
    expect(row().chosen_variant).toBe("v1");
    expect(row().status).toBe("edited");
    expect(row().edit_ratio as number).toBeGreaterThan(0);
    const reopened = await call(prep, { task: "Message three founders", projectId: PID, prepId: PREP });
    expect(reopened.body.prep.finalText).toBe(edited);
    expect(reopened.body.prep.id).toBe(PREP);
    expect(reopened.body.prep.day).toBe("2026-01-01");
    expect(h.model).not.toHaveBeenCalled();
  });

  it("saving the same edit twice changes nothing more", async () => {
    const body = { id: PREP, event: "edited", variantId: "v1", originalText: ORIGINAL, finalText: "Hi Sam, a sharper question?" };
    await call(record, body); const once = { ...row() };
    await call(record, body);
    expect({ ...row(), updated_at: once.updated_at }).toEqual(once);
    expect(db().rows("prepared_work")).toHaveLength(1);
  });

  it("a late 'edited' cannot undo 'sent'", async () => {
    await call(record, { id: PREP, event: "sent", variantId: "v1", finalText: "Final words." });
    await call(record, { id: PREP, event: "edited", variantId: "v1", finalText: "Final words, tweaked." });
    expect(row().status).toBe("sent");
    expect(row().final_text).toBe("Final words, tweaked.");
  });

  it("an outcome is a separate field: choosing it does not touch the text or the status", async () => {
    await call(record, { id: PREP, event: "sent", variantId: "v1", finalText: "Sent text." });
    await call(record, { id: PREP, event: "outcome", outcome: "interest" });
    expect(row().outcome).toBe("interest");
    expect(row().final_text).toBe("Sent text.");
    expect(row().status).toBe("sent");
  });

  it("a failed save returns an error instead of pretending", async () => {
    const real = db().from.bind(db());
    (db() as unknown as { from: (t: string) => unknown }).from = (t: string) => {
      const q = real(t) as { update: (p: unknown) => unknown };
      return new Proxy(q, { get: (o, k) => (k === "update" ? () => ({ eq: () => ({ eq: async () => ({ error: { message: "down" } }) }) }) : (o as never)[k]) });
    };
    const r = await call(record, { id: PREP, event: "edited", variantId: "v1", finalText: "x edit" });
    expect(r.status).toBe(500);
    expect(r.body.ok).toBe(false);
    expect(row().final_text).toBeNull();
  });

  it("another account cannot save into this draft", async () => {
    h.uid = B;
    const r = await call(record, { id: PREP, event: "edited", variantId: "v1", finalText: "Not yours" });
    expect(r.status).toBe(404);
    expect(row().final_text).toBeNull();
  });

  it("ignores a variant id that is not in the draft", async () => {
    await call(record, { id: PREP, event: "edited", variantId: "v9", finalText: "Some words here" });
    expect(row().chosen_variant).toBeNull();
  });
});
