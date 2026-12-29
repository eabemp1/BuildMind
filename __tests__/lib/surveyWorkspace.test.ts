import { describe, expect, it } from "vitest";
import { MAX_SURVEY_ANSWER, surveyGuide, surveySessionReport } from "@/lib/work/surveyWorkspace";

describe("private survey workspace", () => {
  const guide = surveyGuide([
    { heading: "Questions", body: "Ask the questions in order.", bullets: ["When did this happen last?", "What did it cost?"] },
    { heading: "How to run it", bullets: ["Ask 10 founders."] },
    { heading: "What the answers mean", body: "Look for repeated problems." },
  ])!;
  it("exposes only the explicitly drafted prompts, preserving the founder's guide", () => {
    expect(guide.instructions).toBe("Ask the questions in order.");
    expect(guide.prompts).toEqual([{ id: "q1", text: "When did this happen last?" }, { id: "q2", text: "What did it cost?" }]);
    expect(surveyGuide([{ heading: "What the answers mean", body: "Ask someone." }])).toBeNull();
    expect(surveyGuide([{ heading: "Questions", bullets: ["  "] }])).toBeNull();
    expect(surveyGuide([{ heading: "Survey questions", body: "First prompt?\nSecond prompt?" }])?.prompts[0].text).toBe("First prompt?\nSecond prompt?");
  });
  it("does not turn empty prompts or generated content into founder evidence", () => {
    expect(surveySessionReport("Survey", guide, { q1: "   ", unrelated: "Fake" })).toMatchObject({ answered: 0 });
    const result = surveySessionReport("Survey", guide, { q1: "Yesterday.", q3: "Invented" });
    expect(result.answered).toBe(1);
    expect(result.text).toContain("Recorded response: Yesterday.");
    expect(result.text).toContain("No response recorded.");
    expect(result.text).toContain("not independently verified");
    expect(result.text).not.toContain("Invented");
    expect(result.text).not.toContain("Ask 10 founders.");
  });
  it("bounds prompts and responses", () => {
    expect(surveyGuide([{ heading: "Questions", bullets: Array.from({ length: 20 }, (_, i) => `Q${i}`) }])?.prompts).toHaveLength(8);
    const result = surveySessionReport("Survey", guide, { q1: "x".repeat(MAX_SURVEY_ANSWER + 1) });
    expect(result.text).toContain("x".repeat(MAX_SURVEY_ANSWER));
    expect(result.text).not.toContain("x".repeat(MAX_SURVEY_ANSWER + 1));
  });
});
