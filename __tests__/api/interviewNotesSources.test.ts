import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  getUser: vi.fn(), table: vi.fn(), select: vi.fn(), eq: vi.fn(), single: vi.fn(), gate: vi.fn(), model: vi.fn(),
}));
vi.mock("@/app/api/ai/_planCheck", () => ({ getRouteUser: mocks.getUser }));
vi.mock("@/app/api/ai/_usageGate", () => ({ gateAIUsage: mocks.gate }));
vi.mock("@/app/api/ai/_utils", () => ({ hasAdminEnv: () => true }));
vi.mock("@/lib/ai-providers", () => ({ callModelJSON: mocks.model }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: mocks.table }) }));
import { POST } from "@/app/api/ai/prep/notes/route";

const organizer = "33333333-4444-4444-8444-444444444444";
const kit = "22222222-4444-4444-8444-444444444444";
const send = (notes: string) => POST(new Request("http://localhost/api/ai/prep/notes", {
  method: "POST", body: JSON.stringify({ id: kit, notes }), headers: { "content-type": "application/json" },
}));
const rehearsal = "I switched tools last week because setup was too slow.";
const customer = "We tried a spreadsheet for two weeks.";

beforeEach(() => {
  vi.resetAllMocks();
  const readOnly = { select: mocks.select, eq: mocks.eq, maybeSingle: mocks.single };
  mocks.getUser.mockResolvedValue({ ok: true, userId: organizer });
  mocks.table.mockReturnValue(readOnly);
  mocks.select.mockReturnValue(readOnly);
  mocks.eq.mockReturnValue(readOnly);
  mocks.single.mockResolvedValue({ data: { kind: "validation_kit" } });
  mocks.gate.mockResolvedValue(null);
});

describe("Interview Kit notes provenance", () => {
  it("returns a private read-only preview and ignores the model's invented speaker attribution", async () => {
    mocks.model.mockResolvedValue({ themes: [
      { theme: "Rehearsal", excerpt: rehearsal, source: "interviewee", behaviour: true },
      { theme: "Spreadsheet", excerpt: customer, source: "founder", behaviour: false },
    ], surprise: "The customer moved to a different tool." });
    const response = await send([
      "A line I rehearsed as the founder, not said by a customer: " + rehearsal,
      "",
      "Interviewee: “" + customer + "”",
    ].join("\n"));
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await response.json()).toMatchObject({ ok: true, read: {
      themes: [
        { theme: "Rehearsal", source: "founder_note", excerpt: rehearsal },
        { theme: "Spreadsheet", source: "interviewee", quote: customer, behaviour: true },
      ], intervieweeQuoteCount: 1, behaviourCount: 1, opinionCount: 0, surprise: "",
    } });
    // Only the owned Kit lookup is performed. The client stub provides no write operation.
    expect(mocks.table.mock.calls).toEqual([["prepared_work"]]);
    expect(mocks.eq.mock.calls).toEqual([["id", kit], ["user_id", organizer]]);
    expect(mocks.gate.mock.calls).toEqual([[organizer, "general"]]);
    expect(mocks.model).toHaveBeenCalledTimes(1);
  });

  it("refuses another user's kit or a saved draft with the wrong kind before analysis", async () => {
    mocks.single.mockResolvedValueOnce({ data: null }).mockResolvedValueOnce({ data: { kind: "outreach" } });
    expect((await send(rehearsal)).status).toBe(404);
    expect((await send(rehearsal)).status).toBe(404);
    expect(mocks.gate).not.toHaveBeenCalled();
    expect(mocks.model).not.toHaveBeenCalled();
  });
});
