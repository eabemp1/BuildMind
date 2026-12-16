/** An interviewee attribution comes from the founder's explicit source marks,
 * not from the model. That attribution is not independent verification. */
export type NoteTheme =
  | { source: "interviewee"; theme: string; quote: string; behaviour: boolean }
  | { source: "founder_note"; theme: string; excerpt: string };
export interface NotesRead {
  themes: NoteTheme[]; intervieweeQuoteCount: number; behaviourCount: number; opinionCount: number;
  surprise: string; nextQuestion: string;
}

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N} ]+/gu, " ").replace(/\s+/g, " ").trim();
const BEHAVIOUR = /\b(?:i|we|they|my team)\s+(?:have\s+|had\s+|just\s+|already\s+)?(?:used|tried|paid|bought|spent|built|switched|hired|stopped|quit|cancelled|canceled|tracked|made|did|wrote|asked|lost|missed|signed|started)\b|\blast (?:week|month|year|time|quarter)\b|\b(?:yesterday|this morning|two weeks ago|a month ago)\b|\bi(?:'ve| have) been\b/i;
const HYPOTHETICAL = /\b(?:would|might|could|probably|maybe|if (?:it|you|there)|i guess|sounds (?:good|great|interesting)|love to|nice to have)\b/i;
const INTERVIEWEE = /^(?:interviewee|customer|participant)(?: [a-z0-9]{1,4})?:[ \t]*(\S.*)$/i;
const MIXED_SPEAKERS = /\b(?:founder|interviewer|interviewee|customer|participant)(?: [a-z0-9]{1,4})?\s*:/i;
const EXAMPLE_CONTEXT = /\b(?:rehears(?:al|ed|ing)|role[ -]?play|mock(?:ed)? (?:interview|dialogue|conversation)|hypothetical|fictional|(?:sample|practice) (?:dialogue|interview)|not (?:said|spoken) by (?:a |the )?customer)\b/i;

export const isBehaviour = (quote: string): boolean => BEHAVIOUR.test(quote) && !/^\s*(?:i|we)\s+would\b/i.test(quote);

function noteSources(notes: string) {
  const attributed: string[] = [];
  const uncertain: string[] = [];
  let fenced = false;
  let rehearsalSection = false;
  for (const block of notes.split(/\r?\n[ \t]*\r?\n/)) {
    const lines = block.split(/\r?\n/);
    // A rehearsal/example heading makes any dialogue underneath it uncertain.
    const example = lines.some(line => !INTERVIEWEE.test(line) && EXAMPLE_CONTEXT.test(line));
    for (const line of lines) {
      if (/^\s*(?:```|~~~)/.test(line)) {
        fenced = !fenced;
        continue;
      }
      if (!fenced && (/^#{1,6}\s+/.test(line) || /:\s*$/.test(line))) {
        const title = line.replace(/^#{1,6}\s+/, "").replace(/:\s*$/, "").trim();
        if (EXAMPLE_CONTEXT.test(title)) rehearsalSection = true;
        else if (/^(?:actual|real|recorded) (?:interview|conversation)(?: notes| transcript)?$/i.test(title)) rehearsalSection = false;
      }
      const speech = !example && !fenced && !rehearsalSection ? line.match(INTERVIEWEE)?.[1] : null;
      if (speech && !MIXED_SPEAKERS.test(speech)) attributed.push(speech);
      else if (line.trim()) uncertain.push(line);
    }
  }
  return { attributed, uncertain: uncertain.map(norm) };
}

export function guardNotes(raw: unknown, notes: string): NotesRead {
  const o = (raw ?? {}) as Record<string, unknown>;
  const s = (v: unknown, n: number) => (typeof v === "string" ? v.trim().slice(0, n) : "");
  const { attributed, uncertain } = noteSources(notes);
  const themes: NoteTheme[] = [];
  const seen = new Set<string>();
  for (const t of (Array.isArray(o.themes) ? o.themes : []).slice(0, 6)) {
    const x = (t ?? {}) as Record<string, unknown>;
    const theme = s(x.theme, 140);
    const rawExcerpt = x.excerpt ?? x.quote;
    const excerpt = typeof rawExcerpt === "string" ? rawExcerpt.trim() : "";
    if (!theme || excerpt.length < 12 || excerpt.length > 260 || !notes.includes(excerpt)) continue;
    const key = norm(excerpt);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const isAttributed = attributed.some(line => line.includes(excerpt)) && !uncertain.some(line => line.includes(key));
    if (isAttributed) themes.push({ source: "interviewee", theme, quote: excerpt, behaviour: isBehaviour(excerpt) });
    else themes.push({ source: "founder_note", theme, excerpt });
  }
  const quotes = themes.filter(t => t.source === "interviewee");
  const behaviourCount = quotes.filter(t => t.behaviour).length;
  const opinionCount = quotes.filter(t => !t.behaviour && HYPOTHETICAL.test(t.quote)).length;
  return {
    themes, intervieweeQuoteCount: quotes.length, behaviourCount, opinionCount,
    // Free summaries of mixed notes cannot safely attribute a speaker.
    surprise: quotes.length && !uncertain.length ? s(o.surprise, 240) : "",
    nextQuestion: s(o.nextQuestion, 200),
  };
}
