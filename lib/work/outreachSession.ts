/** Founder-reported, session-only aggregate counts. Not a delivery or conversion receipt. */
export type OutreachSession = {
  contacted: string;
  replied: string;
  agreed: string;
  observation: string;
};
export const EMPTY_OUTREACH_SESSION: OutreachSession = { contacted: "", replied: "", agreed: "", observation: "" };
export const MAX_OUTREACH_OBSERVATION = 1200;

function count(value: string): number | null | undefined {
  const raw = value.trim();
  if (!raw) return null;
  return /^\d{1,7}$/.test(raw) ? Number(raw) : undefined;
}

export function summarizeOutreachSession(session: OutreachSession) {
  const contacted = count(session.contacted);
  const replied = count(session.replied);
  const agreed = count(session.agreed);
  const observation = session.observation.trim().slice(0, MAX_OUTREACH_OBSERVATION);
  let error = "";
  if ([contacted, replied, agreed].includes(undefined)) error = "Use whole numbers from 0 to 9,999,999, or leave unknown counts blank.";
  else if (contacted != null && replied != null && replied > contacted) error = "People replying cannot exceed people contacted.";
  else if (replied != null && agreed != null && agreed > replied) error = "Agreed next steps cannot exceed people replying.";
  else if (contacted != null && agreed != null && agreed > contacted) error = "Agreed next steps cannot exceed people contacted.";
  const replyRate = !error && contacted != null && contacted > 0 && replied != null ? (100 * replied / contacted).toFixed(1) : null;
  const nextStep = error ? null
    : contacted === 0 ? "Choose one relevant, permitted contact route. Prepare a small test before contacting anyone."
    : agreed != null && agreed > 0 ? "Prepare the next step for people who actually agreed to it. Respect opt-outs."
    : replied != null && replied > 0 && agreed === 0 ? "Review what people said and test one change to the audience, ask or offer."
    : replied != null && replied > 0 ? "Review replies and record whether anyone explicitly agreed to a next step."
    : contacted != null && contacted > 0 && replied === 0 ? "If the response window has passed, review relevance and the ask before any new test. Do not repeat unwanted outreach."
    : "Record what really happened and wait for the response window before evaluating the batch.";
  const hasNotes = Boolean(session.contacted.trim() || session.replied.trim() || session.agreed.trim() || observation);
  return { contacted, replied, agreed, observation, error, replyRate, nextStep, hasNotes, canExport: hasNotes && !error };
}

export function outreachSessionReport(title: string, session: OutreachSession): string | null {
  const result = summarizeOutreachSession(session);
  if (!result.canExport) return null;
  return [
    title,
    "Founder-reported outreach batch — not independently verified",
    "",
    "Unique people in the same batch:",
    `Contacted: ${result.contacted ?? "Not recorded"}`,
    `Replied (including negative replies): ${result.replied ?? "Not recorded"}`,
    `Explicitly agreed to a next step: ${result.agreed ?? "Not recorded"}`,
    `Reported reply rate: ${result.replyRate === null ? "Not calculated" : result.replyRate + "%"}`,
    `Observation: ${result.observation || "Not recorded"}`,
    "",
    "Suggested next step: " + result.nextStep,
    "",
    "Review and paste only relevant observations into Reflect for this draft's project. This is not a delivery receipt, signup, payment or task completion.",
  ].join("\n");
}
