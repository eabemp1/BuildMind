import { describe, it, expect } from "vitest";
import { experimentBlock, nextMove, parseEvent, parseNewExperiment, receipts, tally, type ExperimentEvent, type Experiment } from "@/lib/experiments";

const ev = (who: string, kind: ExperimentEvent["kind"], at: string, detail = ""): ExperimentEvent => ({ who, kind, detail, created_at: at });

describe("parsing", () => {
  it("needs a real goal", () => { expect(parseNewExperiment({ goal: "hi" }).ok).toBe(false); expect(parseNewExperiment({ goal: "Do shops care about missed bookings?" }).ok).toBe(true); });
  it("an event needs a kind, and a person unless it is a note", () => {
    expect(parseEvent({ kind: "sent" }).ok).toBe(false);
    expect(parseEvent({ kind: "nope", who: "A" }).ok).toBe(false);
    expect(parseEvent({ kind: "note", detail: "x" }).ok).toBe(true);
    expect(parseEvent({ kind: "sent", who: " Ama " })).toEqual({ ok: true, value: { who: "Ama", kind: "sent", detail: "" } });
  });
});
describe("receipts", () => {
  it("keeps the latest confirmed state per person, case-insensitive", () => {
    const r = receipts([ev("Ama", "prepared", "2026-11-01"), ev("ama", "sent", "2026-11-02"), ev("Kofi", "blocked", "2026-11-03", "no number")]);
    expect(r.find((x) => x.who.toLowerCase() === "ama")?.state).toBe("sent");
    expect(r).toHaveLength(2);
  });
  it("notes are not people", () => expect(receipts([ev("", "note", "2026-11-01", "thinking")])).toEqual([]));
});
describe("nextMove", () => {
  const t = (events: ExperimentEvent[]) => nextMove(tally(events));
  it("starts with five people", () => expect(t([]).headline).toMatch(/five people/));
  it("prepared is not sent", () => expect(t([ev("A", "prepared", "1")]).why).toMatch(/Nothing has reached anyone/));
  const five = (kind: ExperimentEvent["kind"]) => ["A", "B", "C", "D", "E"].map((w, i) => ev(w, kind, `${i}`));
  it("does not treat five newly sent messages as a failed test", () => {
    const m = t(five("sent"));
    expect(m.headline).toMatch(/Wait for replies/);
    expect(m.why).toMatch(/still awaiting an outcome/);
  });
  it("changes one thing only when five contacts were recorded as silent", () => {
    const m = t(five("no_reply"));
    expect(m.headline).toMatch(/Change one thing/);
    expect(m.why).toMatch(/does not mean no interest/);
  });
  it("records explicit declines separately from unanswered messages", () => {
    const m = t(five("declined"));
    expect(m.headline).toMatch(/Review why people declined/);
    expect(m.why).toMatch(/5 people said no/);
    expect(m.why).not.toMatch(/no replies/i);
  });
  it("does not promote four silent contacts and one pending contact into five silent outcomes", () => {
    const m = t([...five("no_reply").slice(0, 4), ev("E", "sent", "4")]);
    expect(m.headline).toMatch(/Wait for replies/);
    expect(m.why).toMatch(/1 still awaiting an outcome/);
  });
  it("does not let a synthetic or withdrawn decline trigger a pivot", () => {
    const declined = { ...ev("E", "declined", "5"), id: "real-decline" };
    const removed = { ...ev("E", "retracted", "6"), corrects_id: "real-decline" };
    const synthetic = { ...ev("D", "declined", "7"), synthetic: true };
    const m = t([...five("sent"), declined, removed, synthetic]);
    expect(m.headline).toMatch(/Wait for replies/);
    expect(m.why).not.toMatch(/said no/);
  });
  it("a reply beats everything", () => expect(t([ev("A", "sent", "1"), ev("A", "replied", "2")]).headline).toMatch(/replied/));
});
describe("experimentBlock", () => {
  const e: Experiment = { id: "1", goal: "Do shops care?", hypothesis: "", audience: "Kumasi shops", plan: "", status: "running", decision: null, decision_note: "", created_at: "", updated_at: "", events: [ev("A", "prepared", "1")] };
  it("states counts and forbids claiming contact that was not confirmed", () => {
    const b = experimentBlock(e);
    expect(b).toContain("Prepared: 1");
    expect(b).toContain("Sent: 0");
    expect(b).toMatch(/unless it says Sent/);
  });
  it("is empty without an experiment", () => expect(experimentBlock(null)).toBe(""));
});
