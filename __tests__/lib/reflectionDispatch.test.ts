import { expect, it } from "vitest";
import { checkOutcome } from "@/lib/today/outcomeCheck";
const sample = {outcome:"completed" as const,what_tried:"I drafted two messages.",what_happened:"I sent none."};
it("does not count preparing a draft as sending",()=>expect(checkOutcome({...sample,taskText:"Send 2 outreach messages."}).outcome).toBe("partial"));
it("still completes a drafting-only task",()=>expect(checkOutcome({...sample,taskText:"Draft 2 outreach messages."}).outcome).toBe("completed"));
it("no replies does not mean nothing was sent",()=>expect(checkOutcome({outcome:"completed",what_happened:"I sent two messages and nobody replied.",taskText:"Send 2 outreach messages."}).outcome).toBe("completed"));

it("does not adjust a channel-neutral send task with conflicting delivery evidence", () => {
  expect(checkOutcome({
    ...sample,
    taskText: "Send two invitations",
    what_happened: "I did not send a DM, but I emailed both founders.",
  }).outcome).toBe("completed");
});

it("does not count another channel as proof of an explicitly named channel", () => {
  expect(checkOutcome({
    ...sample,
    taskText: "Send two WhatsApp invitations",
    what_happened: "I did not send them on WhatsApp, but I emailed both founders.",
  }).outcome).toBe("partial");
});

it("does not mistake zero sends for affirmative delivery", () => {
  expect(checkOutcome({
    ...sample,
    taskText: "Send two invitations",
    what_happened: "I sent no invitations, never emailed either founder, and sent zero DMs.",
  }).outcome).toBe("partial");
});
