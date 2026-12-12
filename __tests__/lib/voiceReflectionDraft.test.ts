import { describe, expect, it } from "vitest";
import { applyVoiceDraft, voiceScopeKey } from "@/lib/voiceReflectionDraft";
const scope = { ownerId: "user", projectId: "project", taskId: "task", dayKey: "2026-12-11" };
const voice = { transcript: "I drafted three. I sent none.", action: "Drafted three messages", outcome: "Sent none", takeaway: "Choose one recipient" };
const empty = { whatTried: "", whatHappened: "", whatLearned: "" };
describe("reviewed voice text into existing Reflection fields", () => {
  it("requires an authoritative scope and separates project, task, owner and day", () => {
    const exact = voiceScopeKey(scope);
    for (const [field, value] of Object.entries({ ownerId: "other", projectId: "other", taskId: "other", dayKey: "2026-12-12" })) {
      expect(voiceScopeKey({ ...scope, [field]: value })).not.toBe(exact);
    }
    expect(voiceScopeKey({ ...scope, taskId: "" })).toBeNull();
    expect(voiceScopeKey({ ...scope, dayKey: "" })).toBeNull();
  });
  it("keeps the founder’s typed text and fills only empty fields", () => {
    const original = { ...empty, whatTried: " My terms and exact wording. " };
    expect(applyVoiceDraft(original, voice)).toEqual({
      next: { ...original, whatHappened: "Sent none", whatLearned: "Choose one recipient" },
      added: 2, skipped: [{ field: "whatTried", reason: "typed" }],
    });
  });
  it("does not infer completion or transfer the raw transcript into record fields", () => {
    const { next, added } = applyVoiceDraft(empty, voice);
    expect(added).toBe(3);
    expect(next).toEqual({ whatTried: voice.action, whatHappened: voice.outcome, whatLearned: voice.takeaway });
    expect(next).not.toHaveProperty("outcome");
    expect(next).not.toHaveProperty("transcript");
  });
  it("does not silently truncate potentially meaningful words like negation", () => {
    const { next, skipped } = applyVoiceDraft(empty, { ...voice, outcome: "x".repeat(500) + " not sent" });
    expect(next.whatHappened).toBe("");
    expect(skipped).toEqual([{ field: "whatHappened", reason: "too_long" }]);
  });
  it("re-confirming the same reviewed text has no effect", () => {
    const first = applyVoiceDraft(empty, voice);
    expect(applyVoiceDraft(first.next, voice)).toEqual({ next: first.next, added: 0, skipped: [] });
  });
});
