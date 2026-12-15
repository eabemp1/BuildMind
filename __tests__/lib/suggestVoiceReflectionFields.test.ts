import { describe, expect, it } from "vitest";
import { applyVoiceDraft, suggestVoiceReflectionFields } from "@/lib/voiceReflectionDraft";

const empty = { whatTried: "", whatHappened: "", whatLearned: "" };
const transcript = "I messaged five founders, two replied, and I’m blocked because the demo link keeps failing. I learned that the shorter opener works.";

describe("local voice reflection field suggestions", () => {
  it("separates a conversational recording into four verbatim pieces", () => {
    expect(suggestVoiceReflectionFields(transcript)).toEqual({
      transcript, action: "I messaged five founders", outcome: "two replied",
      takeaway: "I learned that the shorter opener works.", blocker: "I’m blocked because the demo link keeps failing.",
      unassigned: [],
    });
  });
  it("keeps future plans unsorted and retains the user's negated result", () => {
    const raw = "Tomorrow I might message five founders. No one replied yet.";
    expect(suggestVoiceReflectionFields(raw)).toMatchObject({
      transcript: raw, action: "", outcome: "No one replied yet.", takeaway: "", blocker: "",
      unassigned: ["Tomorrow I might message five founders."],
    });
  });
  it("does not mistake a quoted phrase or a pronounless remark for a separate reflection", () => {
    const raw = "I wrote “I learned to ask again. I am blocked.” in the draft. Weird day.";
    expect(suggestVoiceReflectionFields(raw)).toMatchObject({
      transcript: raw, action: "I wrote “I learned to ask again. I am blocked.” in the draft.",
      outcome: "", takeaway: "", blocker: "", unassigned: ["Weird day."],
    });
  });
  it("does not infer separate facts from attributed remarks or hypothetical actions", () => {
    const raw = "I said I learned to ask more. If I sent five, two might reply. A real reply";
    expect(suggestVoiceReflectionFields(raw)).toMatchObject({
      transcript: raw, action: "", outcome: "", takeaway: "", blocker: "",
    });
  });
  it("handles distinct clauses connected by contrast without editing the facts", () => {
    expect(suggestVoiceReflectionFields("I tested 2.5 versions but no one replied yet. The blocker is demo access.")).toMatchObject({
      action: "I tested 2.5 versions", outcome: "no one replied yet.", blocker: "The blocker is demo access.",
    });
  });
  it("preserves a specific access blocker and a negated outcome without making them completed actions", () => {
    expect(suggestVoiceReflectionFields("I sent the draft but they didn’t respond. I can’t access the demo link.")).toMatchObject({
      action: "I sent the draft", outcome: "they didn’t respond.", blocker: "I can’t access the demo link.",
    });
  });
  it("leaves present habits unsorted without dropping a negated past action", () => {
    expect(suggestVoiceReflectionFields("I message founders every day. I did not send the pitch yet.")).toMatchObject({
      action: "I did not send the pitch yet.", unassigned: ["I message founders every day."],
    });
  });
  it("sorts ordinary spoken transitions, without requiring exact cue phrases", () => {
    const raw = "So today I spoke with three founders, but only one got back to me. Turns out the shorter message worked. The demo link kept failing.";
    expect(suggestVoiceReflectionFields(raw)).toMatchObject({
      transcript: raw, action: "So today I spoke with three founders", outcome: "only one got back to me.",
      takeaway: "Turns out the shorter message worked.", blocker: "The demo link kept failing.", unassigned: [],
    });
  });
  it("keeps hedged and future claims unsorted", () => {
    const raw = "So tomorrow I will speak with three founders. Maybe one got back to me. The demo link might fail. So if I sent five, two replied.";
    expect(suggestVoiceReflectionFields(raw)).toMatchObject({ action: "", outcome: "", takeaway: "", blocker: "", unassigned: ["So tomorrow I will speak with three founders.", "Maybe one got back to me.", "The demo link might fail.", "So if I sent five, two replied."] });
  });
  it("retains an existing typed action while filling other empty fields", () => {
    const result = applyVoiceDraft({ ...empty, whatTried: "Typed attempt", blocker: "" }, suggestVoiceReflectionFields(transcript));
    expect(result.next).toEqual({ whatTried: "Typed attempt", whatHappened: "two replied",
      whatLearned: "I learned that the shorter opener works.", blocker: "I’m blocked because the demo link keeps failing." });
    expect(result.skipped).toEqual([{ field: "whatTried", reason: "typed" }]);
    expect(result.added).toBe(3);
  });
  it("keeps a hidden blocker pending without selecting an outcome or changing the typed shape", () => {
    const result = applyVoiceDraft(empty, suggestVoiceReflectionFields(transcript));
    expect(result.next).not.toHaveProperty("blocker");
    expect(result.next).not.toHaveProperty("outcome");
    expect(result.skipped).toEqual([{ field: "blocker", reason: "unavailable" }]);
  });
});
