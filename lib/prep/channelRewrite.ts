/**
 * lib/prep/channelRewrite.ts: the prompt and the checks for "Rewrite for <channel>".
 * Only runs when the founder asks for it. The rewrite is a proposal; the saved draft is replaced only if the founder uses it.
 */
import { CHANNEL_META, type Channel } from "@/lib/prep/channels";
import { NO_INVENTED_EXPERIENCE, inventedExperience, inventedTerms } from "@/lib/prep/experienceGuard";
import { SENDER_RULE } from "@/lib/prep/senderRule";

const SHAPE: Record<Channel, string> = {
  whatsapp: "Short plain-text paragraphs, no markdown, no bullet lists, no emojis, no subject line. 60 words or fewer.",
  linkedin_dm: "A concise opener, then exactly one clear ask. Under 300 characters is best. No subject line.",
  email: `A subject line of 8 words or fewer and a body of 110 words or fewer. Return the subject in "subject" and the body in "text"; the body has no subject line.`,
};

export function rewritePrompt(channel: Channel, draft: string, founderText: string): string {
  return `Rewrite the founder's outreach draft for ${CHANNEL_META[channel].label}. ${SHAPE[channel]}
Keep the same meaning and the same ask. Use only the facts in the draft and below. Do not add a recipient name, an email address, a relationship or a proof point that is not already there. ${NO_INVENTED_EXPERIENCE} ${SENDER_RULE}
${founderText ? `What the founder has told us: ${founderText.slice(0, 900)}\n` : ""}DRAFT:
${draft.slice(0, 3000)}
Return JSON: {"subject":"","text":""}`;
}

/** The model's reply as safe text, or null when it must not be offered. */
export function checkRewrite(channel: Channel, raw: unknown, original: string, founderText: string): { subject: string; text: string } | null {
  const r = (raw ?? {}) as Record<string, unknown>;
  const text = typeof r.text === "string" ? r.text.replace(/\r/g, "").trim() : "";
  const subject = channel === "email" && typeof r.subject === "string" ? r.subject.replace(/\s+/g, " ").trim().slice(0, 120) : "";
  if (text.length < 10 || text.length > 2000) return null;
  const allowed = `${original} ${founderText}`;
  if (inventedExperience(`${subject} ${text}`, allowed).length || inventedTerms(`${subject} ${text}`, allowed).length) return null;
  if (channel === "email" && !subject) return null;
  return { subject, text };
}
