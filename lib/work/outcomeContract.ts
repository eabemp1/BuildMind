import { z } from "zod";

export const WORK_OUTCOMES = [
  "replied", "no_reply", "conversation", "declined", "pilot_agreed", "would_pay", "paid", "delivered",
] as const;
export type WorkOutcome = typeof WORK_OUTCOMES[number];
export const OUTCOME_LABEL: Record<WorkOutcome, string> = {
  replied: "They replied",
  no_reply: "No reply yet",
  conversation: "We had a conversation",
  declined: "They declined",
  pilot_agreed: "They agreed to an unpaid pilot",
  would_pay: "They said they would pay",
  paid: "They paid",
  delivered: "The pilot was delivered",
};

const uuid = z.string().uuid();
const kind = z.enum(WORK_OUTCOMES);
export const OutcomeScope = z.object({ projectId: uuid, workId: uuid, operationId: uuid.optional() }).strict();
const body = z.object({
  projectId: uuid, workId: uuid, operationId: uuid, kind: z.enum([...WORK_OUTCOMES, "retracted"]),
  subject: z.string().trim().max(80).refine(s => !/[\x00-\x1F\x7F-\x9F]/.test(s)),
  confirmed: z.literal(true),
  correctsId: uuid.nullish(),
}).strict();
export const WorkOutcomeRequest = body.refine(v =>
  v.kind === "retracted" ? v.subject === "" && Boolean(v.correctsId) : v.subject.length > 0,
);
export type WorkOutcomeRequest = z.infer<typeof WorkOutcomeRequest>;
export const WorkOutcomeReceipt = z.object({
  operationState: z.enum(["none", "missing", "active", "superseded", "withdrawn"]),
  hasHistory: z.boolean(),
  current: z.object({ id: uuid, kind }).nullable(),
});
export type WorkOutcomeReceipt = z.infer<typeof WorkOutcomeReceipt>;
const SimpleDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const PromptRows = z.array(z.object({ kind, day: SimpleDay })).max(3);

/** Translate types to fixed text. Subject labels, source text and notes never enter this block. */
export function workOutcomePrompt(rows: unknown): string {
  const parsed = PromptRows.safeParse(rows);
  if (!parsed.success || !parsed.data.length) return "";
  return [
    "RECENT FOUNDER-REPORTED RESULTS FROM TESTS THEY CONFIRMED RUNNING IN THIS PROJECT:",
    ...parsed.data.map(r => "- " + r.day + ": " + OUTCOME_LABEL[r.kind]),
    "Use these only when relevant to the next step. Silence is not rejection, intent to pay is not payment, and agreeing to a pilot is not revenue. These are not independently verified.",
    ...(parsed.data[0]?.kind === "pilot_agreed"
      ? ["If this latest unpaid pilot agreement is relevant and there is no already-chosen task, make the next action to confirm the start date and one measurable success criterion with the prospective participant. Do not substitute brainstorming or prioritizing ideas. Do not imply the pilot started, generated insights, or was paid."]
      : []),
  ].join("\n");
}
