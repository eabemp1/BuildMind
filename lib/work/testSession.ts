/** Session-only notes on an existing reviewed Work test. No outcome or task receipt. */
export type TestSession = {
  attempts: string;
  outcomes: string;
  observation: string;
};

export const EMPTY_TEST_SESSION: TestSession = { attempts: "", outcomes: "", observation: "" };
export const MAX_TEST_OBSERVATION = 1500;

function count(raw: string): number | null | undefined {
  if (!raw.trim()) return null;
  if (!/^\d{1,7}$/.test(raw.trim())) return undefined;
  return Number(raw.trim());
}

export function summarizeTestSession(session: TestSession) {
  const attempts = count(session.attempts);
  const outcomes = count(session.outcomes);
  const observation = session.observation.trim().slice(0, MAX_TEST_OBSERVATION);
  let error = "";
  if (attempts === undefined || outcomes === undefined) error = "Enter whole counts from 0 to 9,999,999, or leave them blank.";
  else if (outcomes !== null && attempts === null) error = "Enter the total attempts before the number with the desired result.";
  else if (attempts !== null && outcomes !== null && outcomes > attempts) error = "Desired results cannot exceed the total attempts.";
  const rate = !error && attempts != null && attempts > 0 && outcomes != null
    ? (outcomes / attempts * 100).toFixed(1)
    : null;
  return {
    attempts, outcomes, observation, error, rate,
    hasNotes: Boolean(session.attempts.trim() || session.outcomes.trim() || observation),
    canExport: !error && Boolean(attempts != null || observation),
  };
}

export function testSessionReport(title: string, draft: string, project: string | null | undefined, session: TestSession): string | null {
  const result = summarizeTestSession(session);
  if (!result.canExport) return null;
  return [
    title,
    "Founder-recorded test notes — not independently verified",
    project ? `Project: ${project}` : "Project name unavailable",
    "",
    "Original private test draft:",
    draft,
    "",
    "Actual reported results:",
    `Attempts: ${result.attempts ?? "Not recorded"}`,
    `Attempts with the desired result: ${result.outcomes ?? "Not recorded"}`,
    `Observed proportion: ${result.rate === null ? "Not calculated" : result.rate + "%"}`,
    `Observation: ${result.observation || "Not recorded"}`,
    "",
    "Review against the original measurement. These notes do not establish demand, revenue or task completion.",
  ].join("\n");
}
