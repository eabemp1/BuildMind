/**
 * Canonical communication channels, including action-shaped aliases.
 * "Tweet" is Twitter/X; "X" only means the network in explicit channel context,
 * never an algebraic variable or placeholder. Generic "call" is not a second
 * platform when the actual channel (e.g. Zoom or WhatsApp) is named.
 */
export const ALLOWED_PLATFORMS = ["LinkedIn", "WhatsApp", "email", "Twitter", "phone", "in person", "Slack", "Telegram", "Instagram", "Reddit", "Product Hunt", "Indie Hackers"];
const OTHER_CHANNELS = ["Facebook", "TikTok", "YouTube", "Discord", "GitHub", "Messenger", "SMS", "Zoom", "Google Meet", "video call", "forum", "newsletter", "Quora", "Medium", "Substack", "Google Maps", "Hacker News"];

const esc = (s: string) => s.replace(/[.*+?^\${}()|[\]\\]/g, "\\$&");
const normalized = (s: string) => s.trim().toLowerCase();
const isWord = (text: string, p: string) => new RegExp("(^|[^a-z0-9])" + esc(p) + "($|[^a-z0-9])", "i").test(text);

export function channelLabel(raw: string | undefined): string | null {
  const s = normalized(raw ?? "").replace(/[.]$/, "");
  if (["x", "x.com", "twitter/x", "x/twitter", "twitter (x)", "x (twitter)", "twitter.com", "tweet", "tweets"].includes(s)) return "Twitter";
  if (["email", "e-mail", "emails", "e-mails"].includes(s)) return "email";
  if (["phone", "phone call", "telephone"].includes(s)) return "phone";
  if (["sms", "text message", "text messages"].includes(s)) return "SMS";
  return [...ALLOWED_PLATFORMS, ...OTHER_CHANNELS].find(p => normalized(p) === s) ?? null;
}

/** All distinct destinations mentioned in the sentence, with aliases collapsed. */
export function allNamedPlatforms(text: string, allowed: readonly string[] = ALLOWED_PLATFORMS): string[] {
  const t = text ?? "";
  const found: string[] = [];
  const add = (p: string) => { if (!found.includes(p)) found.push(p); };
  const contextualX = t.match(/(?:^|\b(?:on|via|to|from|open|visit|search|in|using)\s+)[x](?=$|[\s.,;:!?/])/gi) ?? [];
  if (/\b(?:twitter|(?:re)?tweet(?:s|ed|ing)?|x\.com)\b/i.test(t)
      || contextualX.some(m => m.endsWith("X")) || /^X$/i.test(t.trim())) add("Twitter");
  if (/\b(?:on|via|by|through|using)\s+e-?mail\b|\b(?:send|draft|write|compose)\b[^.\n]{0,24}\be-?mails?\b|\be-?mail\s+(?:\d+|one|two|three|four|five|six|ten|the|your|people|founders|customers|users|prospects|contacts|leads)\b/i.test(t)
      || /^e-?mails?$/i.test(t.trim())) add("email");
  if (/\b(?:phone\s+call|on the phone|by phone|via phone|telephone)\b/i.test(t) || /^phone$/i.test(t.trim())) add("phone");
  if (/\b(?:SMS|text messages?)\b/i.test(t)) add("SMS");
  for (const raw of [...allowed, ...ALLOWED_PLATFORMS, ...OTHER_CHANNELS]) {
    const p = channelLabel(raw) ?? raw;
    if (["Twitter", "email", "phone", "SMS", "call"].includes(p)) continue;
    // "video call" is a mode of conversation, not a second channel alongside Zoom/Meet.
    if (p === "video call" && /\b(?:zoom|google meet|whatsapp)\b/i.test(t)) continue;
    if (isWord(t, raw)) add(p);
  }
  return found;
}

/** Kept for consumers that merely need a named channel; composition uses all names. */
export function namedPlatform(text: string, allowed: readonly string[]): string | null {
  return allNamedPlatforms(text, allowed)[0] ?? null;
}
