/** Zero-model, trusted interview template. Only the founder's reviewed brief is
 * persisted; the actual conversation responses never enter this contract. */
import { z } from "zod";
import type { WorkResult } from "@/lib/work/shape";
export const INTERVIEW_STARTER_VERSION = "interview-starter-v1";
const briefField = z.string().max(200).transform(v => v.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim()).pipe(z.string().min(1).max(200));
export const InterviewBrief = z.object({ audience: briefField, learn: briefField }).strict();
export type InterviewBrief = z.infer<typeof InterviewBrief>;
export const InterviewSave = InterviewBrief.extend({ projectId: z.string().uuid() }).strict();
export const INTERVIEW_QUESTIONS = [
  "Tell me about the last time this came up. What happened?",
  "What did you try first, and why?",
  "How did you handle it in the end?",
  "What was hardest about the way you handled it?",
  "What time, money, or effort did that actually cost you, if any?",
  "What have you already tried to improve it? What happened?",
] as const;
export function interviewStarterPayload(brief: InterviewBrief): WorkResult {
  return {
    title: "Customer interview guide",
    summary: "Audience: "+brief.audience+". Learn about: "+brief.learn+".",
    variants: [], needs: [],
    sections: [
      { heading: "Questions", body: "Check that the person is in your intended audience and has experienced the situation. Ask if they are comfortable answering. Listen; do not pitch or suggest an answer.", bullets: [...INTERVIEW_QUESTIONS] },
      { heading: "How to run it", bullets: ["Ask about one real recent experience. Give the person time to think.", "If they do not have an example, note that honestly and stop rather than leading them."] },
      { heading: "What the answers mean", bullets: ["A specific recent experience or existing workaround is an observation, not proof of demand.", "A vague opinion, missing example or polite interest is inconclusive."] },
    ],
  };
}
export function interviewStarterIdentity(ownerId: string, projectId: string, brief: InterviewBrief): string {
  return JSON.stringify([INTERVIEW_STARTER_VERSION,ownerId,projectId,brief.audience,brief.learn]);
}
export function interviewStarterHref(projectId: string): string {
  return "/work?"+new URLSearchParams({start:"interview",project:projectId}).toString();
}
