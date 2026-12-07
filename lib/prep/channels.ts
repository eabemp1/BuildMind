/**
 * lib/prep/channels.ts: where the founder is preparing to share an outreach draft.
 * BuildMind prepares the message; the founder decides when and where to send it. Nothing here sends anything.
 * Pure and client-safe.
 */
export const CHANNELS = ["whatsapp", "linkedin_dm", "email"] as const;
export type Channel = (typeof CHANNELS)[number];

export const CHANNEL_META: Record<Channel, { label: string; copy: string; hint: string }> = {
  whatsapp: { label: "WhatsApp", copy: "Copy WhatsApp draft", hint: "Short plain-text paragraphs." },
  linkedin_dm: { label: "LinkedIn DM", copy: "Copy LinkedIn DM", hint: "A concise opener and one clear ask." },
  email: { label: "Email", copy: "Copy email draft", hint: "A subject line and a body, kept separate." },
};

export const isChannel = (v: unknown): v is Channel => typeof v === "string" && (CHANNELS as readonly string[]).includes(v);

/** Only an outreach draft has a channel. Interview kits, internal notes and the rest do not. */
export const hasChannel = (kind: string | null | undefined) => kind === "outreach";

const SUBJECT = /^\s*subject:[ \t]*(.*)\r?\n?/i;

/** An email draft is stored as one text: "Subject: ...", a blank line, then the body. */
export function splitEmail(text: string): { subject: string; body: string } {
  const m = SUBJECT.exec(text);
  if (!m) return { subject: "", body: text };
  return { subject: m[1].trim(), body: text.slice(m[0].length).replace(/^\s*\n/, "") };
}

export function joinEmail(subject: string, body: string): string {
  const s = subject.replace(/\s*\n\s*/g, " ").trim();
  return s ? `Subject: ${s}\n\n${body}` : body;
}

/** What goes on the clipboard: the text as the founder sees it. For email, subject then body; the text is never reshaped. */
export const copyText = (channel: Channel | null, text: string) => (channel === "email" ? joinEmail(...(Object.values(splitEmail(text)) as [string, string])) : text);
