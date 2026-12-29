export interface RadarDeadlineEvidence {
  date: string;
  precision: "day";
  quote: string;
}

const months = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const monthName = months.map(m => m.length > 3 ? `(?:${m}|${m.slice(0, 3)})` : m).join("|");
const literalDates = new RegExp(
  `\\b(?:(\\d{4})-(\\d{2})-(\\d{2})|(\\d{1,2})(?:st|nd|rd|th)?\\s+(${monthName})\\s+(\\d{4})|(${monthName})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,\\s*|\\s+)(\\d{4}))\\b`,
  "gi",
);
const normalized = (value: string) => value.normalize("NFKC").replace(/\s+/g, " ").trim();

function isoDay(y: string, m: string | number, d: string): string | null {
  const assumed = `${y}-${String(m).padStart(2, "0")}-${d.padStart(2, "0")}`;
  const date = new Date(assumed + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === assumed ? assumed : null;
}
const monthNumber = (txt: string) => months.findIndex(m => m.toLowerCase().startsWith(txt.toLowerCase())) + 1;

const inactive = /\b(?:applications?|submissions?|registration)\s+(?:(?:are|is|has|have)\s+(?:now\s+|already\s+)?closed|closed\s+(?:on|for|since)|(?:will\s+)?not\s+(?:open|be accepted))\b/i;
// Publishers often phrase a closure or change separately from the old deadline.
const inactiveNotice = /\b(?:(?:this\s+)?(?:call(?:\s+for\s+applications)?|intake|application\s+window)|(?:applications?|submissions?|registration)(?:\s+for\s+(?:this|the)\s+(?:program(?:me)?|round|intake|call|cohort))?)\s+(?:(?:are|is|has|have)\s+(?:(?:now|already)\s+)?closed|(?:are|is)\s+no\s+longer\s+(?:being\s+accepted|accepted|open))\b/i;
const notYetOpen = /\b(?:applications?|submissions?|registration|(?:application|intake) window)\s+(?:(?:are|is)\s+not\s+yet\s+open|(?:will\s+)?(?:re)?open(?:s)?\s+soon)\b/i;
const openingLead = /\b(?:applications?|submissions?|registration|(?:application|intake) window)\s+(?:will\s+)?(?:re)?open(?:s|ed)?\s*(?:on\s+)?[:,-]?\s*$/i;
const revisedDeadline = /\b(?:extended|moved|postponed|rescheduled|revised|changed)\s+(?:until|to)\s*:?\s*$/i;
const uncertain = /\b(?:previous|prior round|last year['’]s|past round|archived|historical|extended from|tentative|not final|to be confirmed|subject to change|cancelled|canceled)\b/i;
const lead = /\b(?:deadline(?:\s+(?:is|on|of|at))?|apply\s+by|submit\s+by|(?:applications?|submissions?|registration)\s+clos(?:es?|ing)(?:\s+on)?)\s*[:,-]?\s*$/i;
const asDay = (m: RegExpMatchArray) => m[1] ? isoDay(m[1], m[2], m[3])
  : m[4] ? isoDay(m[6], monthNumber(m[5]), m[4])
  : isoDay(m[9], monthNumber(m[7]), m[8]);

/** Attest a calendar day, not a timezone, cutoff hour, open intake or founder eligibility. */
export function deadlineEvidence(expectedDate: string, quote: string, source: string, now = Date.now()): RadarDeadlineEvidence | null {
  const claim = normalized(quote);
  const sourceText = normalized(source);
  if (!claim || claim.length > 240 || inactive.test(sourceText) || inactiveNotice.test(sourceText) || notYetOpen.test(sourceText)) return null;
  const claimDates = [...claim.matchAll(literalDates)];
  if (claimDates.length !== 1 || !lead.test(claim.slice(0, claimDates[0].index)) || asDay(claimDates[0]) !== expectedDate) return null;
  // Check full source statements, not a model-selected substring that can omit a qualifier.
  const statements = source.split(/\n+|(?<=[.!?])\s+(?=[A-Z])/).map(normalized);
  // A future deadline doesn't make a future intake actionable. Use only
  // literal, complete opening dates, never a supplied timezone or cutoff.
  const openings = new Set(statements.flatMap(statement => [...statement.matchAll(literalDates)]
    .filter(m => openingLead.test(statement.slice(0, m.index)))
    .map(asDay)));
  if (openings.size > 1) return null;
  if (openings.size === 1) {
    const [opening] = openings;
    const today = new Date(now);
    if (!opening || !Number.isFinite(today.getTime()) || opening >= today.toISOString().slice(0, 10) || opening > expectedDate) return null;
  }
  const dated = statements.flatMap(statement => {
    const dates = [...statement.matchAll(literalDates)].filter(m => lead.test(statement.slice(0, m.index)));
    return dates.map(m => ({ statement, date: asDay(m) }));
  });
  // A later notice can invalidate a date without repeating the word "deadline".
  // An unrelated start date is not enough to block, but an ambiguous update is.
  const revisions = statements.flatMap(statement => [...statement.matchAll(literalDates)]
    .filter(m => revisedDeadline.test(statement.slice(0, m.index))));
  if (revisions.some(m => asDay(m) !== expectedDate)) return null;
  const matches = dated.filter(x => x.statement.toLowerCase().includes(claim.toLowerCase()));
  if (!matches.length || matches.some(x => uncertain.test(x.statement))) return null;
  if (dated.some(x => x.date !== expectedDate || uncertain.test(x.statement))) return null;
  return { date: expectedDate, precision: "day", quote: claim };
}
