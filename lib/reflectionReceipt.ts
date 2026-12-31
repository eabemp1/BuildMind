/** A receipt acknowledges a persisted founder report, not external verification. */
export const REFLECTION_RECEIPT_COLUMNS = "id, outcome, today_action, what_tried, what_happened, what_learned, blocker, created_at";

export type ReceiptOutcome = "completed" | "partial" | "blocked" | "learned" | "abandoned";
export type ReflectionReceipt = {
  id: string;
  outcome: ReceiptOutcome | null;
  today_action: string;
  what_tried: string;
  what_happened: string;
  what_learned: string;
  blocker: string;
  created_at: string;
};

function asText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function reflectionReceipt(value: unknown): ReflectionReceipt | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== "string" || !row.id.trim()) return null;
  const outcome = typeof row.outcome === "string" && ["completed", "partial", "blocked", "learned", "abandoned"].includes(row.outcome)
    ? row.outcome as ReceiptOutcome : null;
  return {
    id: row.id,
    outcome,
    today_action: asText(row.today_action),
    what_tried: asText(row.what_tried),
    what_happened: asText(row.what_happened),
    what_learned: asText(row.what_learned),
    blocker: asText(row.blocker),
    created_at: asText(row.created_at),
  };
}

export function receiptProgress(receipt: ReflectionReceipt | null) {
  if (!receipt) return null;
  const answers = [
    { label: "What you tried", text: receipt.what_tried },
    { label: "What happened", text: receipt.what_happened },
    { label: "What you learned", text: receipt.what_learned },
    { label: "What blocked you", text: receipt.blocker },
  ].filter(answer => answer.text);
  const byLabel = (label: string) => answers.find(answer => answer.label === label);
  const primary = (
    receipt.outcome === "blocked" ? byLabel("What blocked you") :
    receipt.outcome === "learned" ? byLabel("What you learned") :
    receipt.outcome === "abandoned" ? byLabel("What blocked you") :
    byLabel("What happened")
  ) ?? answers[0] ?? null;
  switch (receipt.outcome) {
    case "completed": return { label: "Reported complete", description: "You have a record of the action and its result. Keep what worked; test what is still uncertain.", primary, answers, suggestedStep: "Review the result before choosing what to repeat or change." };
    case "partial": return { label: "Reported partial progress", description: "The work you did is recorded without marking the unfinished part complete.", primary, answers, suggestedStep: "Choose one unfinished part you can tackle next." };
    case "blocked": return { label: "Blocker recorded", description: "You have named what stopped you. That is useful information, even without a completed task.", primary, answers, suggestedStep: "Choose one small action that could reduce the blocker." };
    case "learned": return { label: "Learning recorded", description: "Your observation is saved so you can revisit it and test what it means.", primary, answers, suggestedStep: "Turn what you learned into a small test." };
    case "abandoned": return { label: "Reported not completed", description: "Your report is saved without counting this as completed work.", primary, answers, suggestedStep: "Choose a smaller version of the task, or a more relevant one." };
    default: return { label: "Reflection recorded", description: "Your note is saved. No external outcome has been verified by this receipt.", primary, answers, suggestedStep: null };
  }
}
