/** Turn an existing structured Work survey into a private, manual interview session.
 * Unlike the generation pipeline, these helpers never infer or submit evidence.
 */
import type { PrepSection } from "@/lib/prep/kinds";

export interface SurveyPrompt { id: string; text: string }
export interface SurveyGuide { instructions: string; prompts: SurveyPrompt[] }
export const MAX_SURVEY_ANSWER = 1500;

export function surveyGuide(sections: PrepSection[]): SurveyGuide | null {
  // Only the explicitly generated question section can become a response field.
  // Do not treat "How to run it" or "What the answers mean" as questions.
  const questions = sections.find((section) => /^(?:survey\s+)?questions\s*:?$/i.test(section.heading.trim()));
  if (!questions) return null;
  const bullets = (questions.bullets ?? []).map((bullet) => bullet.trim()).filter(Boolean);
  const body = questions.body?.trim() ?? "";
  // Some existing drafts put all their prompts in the body rather than bullets.
  // Preserve that text as one complete prompt instead of guessing its boundaries.
  const prompts = (bullets.length ? bullets : body ? [body] : []).slice(0, 8).map((text, index) => ({ id: `q${index + 1}`, text }));
  return prompts.length ? { instructions: bullets.length ? body : "", prompts } : null;
}

export function surveySessionReport(title: string, guide: SurveyGuide, answers: Record<string, string>): { answered: number; text: string } {
  const responses = guide.prompts.map(({ id, text }) => ({ question: text, answer: (answers[id] ?? "").trim().slice(0, MAX_SURVEY_ANSWER) }));
  const answered = responses.filter(({ answer }) => Boolean(answer)).length;
  return {
    answered,
    text: [
      title,
      "Founder-recorded survey notes (not independently verified)",
      `Answered prompts: ${answered} of ${responses.length}. Blank prompts were not answered.`,
      ...responses.flatMap(({ question, answer }, index) => [
        "",
        `Prompt ${index + 1}: ${question}`,
        answer ? `Recorded response: ${answer}` : "No response recorded.",
      ]),
    ].join("\n"),
  };
}
