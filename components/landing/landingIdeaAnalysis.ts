/** Display-only interpretation of the existing /api/ai/break-public response.
 * Never promote wording-only output or a failed request to a live analysis.
 * The landing's fixed animation is independent of this result. */
export type LandingIdeaAnalysis = {
  heading: string;
  scopeNote: string;
  action: string;
  why: string;
};

export const LANDING_IDEA_SAMPLE: LandingIdeaAnalysis = {
  heading: "Sample next step — not personalised",
  scopeNote: "The analysis was unavailable. This is an illustrative example, not a result for your idea.",
  action: "Speak with three people who might experience the problem. Ask them about the last time it happened.",
  why: "Their actual actions can help you test whether a problem is worth solving.",
};

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
const text = (value: unknown) => typeof value === "string" ? value.trim() : "";

export function readLandingIdeaAnalysis(value: unknown): LandingIdeaAnalysis | null {
  const result = record(value);
  if (!result || result.success !== true) return null;
  const data = record(result.data);
  if (!data) return null;
  const verdict = text(data.verdict);
  const advice = text(data.brutal_advice);
  if (!advice && !verdict) return null;
  // Preview is a deterministic wording-only result, not a live model or scan.
  if (result.status === "preview" && result.preview === true) {
    return {
      heading: "Wording-only preview — suggested next step",
      scopeNote: "No live assessment or competitor scan ran. Test this suggestion with real people.",
      action: advice || verdict,
      why: verdict || "A wording-only suggestion is a starting point, not evidence.",
    };
  }
  if (result.preview !== false || (result.status !== "complete" && result.status !== "partial")) return null;
  const reason = Array.isArray(data.kill_reasons) ? data.kill_reasons.map(text).find(Boolean) : "";
  return {
    heading: "Idea analysis — suggested next step",
    scopeNote: result.status === "complete" && result.competitors_scraped === true
      ? "The stress-test returned possible competitor links, not verified market evidence."
      : "No usable competitor links were returned. Treat the suggestion as a hypothesis to test.",
    action: advice || verdict,
    why: reason || verdict || "Review this suggestion and test whether it fits your actual customer.",
  };
}
