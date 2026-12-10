/**
 * lib/discovery/independence.ts: how many INDEPENDENT sources stand behind a set of claims?
 * Three URLs are not three sources when they are one publisher, or one passage copied across sites. Claims are grouped by
 * publisher (registrable domain), by near-identical wording, and by underlying survey: two publications that attribute
 * their findings to the same named survey or organisation, or that state the same figures in similar words, are one source.
 * Each group counts once.
 */
import type { Claim } from "./types";
import { groupsIn, sameOrigin } from "./support";
import { placesIn } from "./markets";

const SECOND_LEVEL = new Set(["co", "com", "org", "gov", "ac", "net", "edu"]);

/** The publisher behind a URL: its registrable domain, without www/m/amp prefixes. Unparseable URLs are their own publisher. */
export function publisherKey(url: string): string {
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/^(www|m|amp)\./, "");
    const parts = host.split(".");
    if (parts.length <= 2) return host;
    const tld = parts[parts.length - 1];
    return tld.length === 2 && SECOND_LEVEL.has(parts[parts.length - 2]) ? parts.slice(-3).join(".") : parts.slice(-2).join(".");
  } catch { return url; }
}

const words = (t: string) => new Set(t.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length > 3));
const jaccard = (a: Set<string>, b: Set<string>) => {
  if (!a.size || !b.size) return 0;
  let n = 0;
  for (const w of a) if (b.has(w)) n++;
  return n / (a.size + b.size - n);
};

/** Number of independent groups among the claims (same publisher or ~same wording = one). */
export function independentSources(claims: Claim[]): number {
  const parent = claims.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const pubs = claims.map((c) => publisherKey(c.sourceUrl));
  const ws = claims.map((c) => words(c.quote ?? c.text));
  for (let i = 0; i < claims.length; i++) for (let j = i + 1; j < claims.length; j++) {
    const sharedFigure = claims[i].figures?.some((f) => claims[j].figures?.includes(f)) ?? false;
    if (pubs[i] === pubs[j] || jaccard(ws[i], ws[j]) >= 0.8 || sameOrigin(claims[i].origin, claims[j].origin) || (sharedFigure && jaccard(ws[i], ws[j]) >= 0.3)) parent[find(i)] = find(j);
  }
  return new Set(claims.map((_, i) => find(i))).size;
}

/** Subjects people need something for. Two claims on one topic are the same finding even when worded differently.
 *  A topic must name the need itself: a bare "app", "transfer" or "time" is a medium or a word, not a need, so it never links two claims. */
const TOPICS: Record<string, RegExp> = {
  // Mobile money is a medium, not a need: accepting a payment, checking that one really arrived and cashing a wallet out are three different workflows.
  accept_payments: /\b(?:(?:accept|take|receive|collect)\w* (?:\w+ ){0,3}(?:payments?|mobile money|momo)|pay(?:ing|s)? (?:by|with|via) (?:phone|mobile|qr|card|momo)|paid by phone|digital payments?|qr|pos|(?:payment|pay) apps?|apps? (?:to|for) (?:accept|take|receive|collect|pay)\w*|card payments?)\b/i,
  verify_payments: /\b(?:(?:verif\w*|confirm\w*|check\w*)\b[^.,;]{0,40}\b(?:payments?|receipts?|alerts?|sms|transactions?)|(?:fake|forged|false) (?:alerts?|sms|messages?|receipts?)|receipts?)\b/i,
  cash_out: /\b(?:cash(?:ing|es)?[- ]?out|withdraw\w*|float|agents?|top[- ]?ups?)\b/i,
  cash_change: /\b(?:change|coins?|small notes)\b/i,
  rent_costs: /\b(rent|levy|levies|toll|taxes|tax|fees?|prices?|costs?)\b/i,
  stock: /\b(stock|inventory|supply|supplier|restock\w*)\b/i,
  time: /\b(hours?|queues?|waiting|delays?)\b/i,
  laundry: /\b(laundry|clothes|dry clean\w*|washing)\b/i,
};
const FILLER = new Set(["mobile", "money", "momo", "payment", "wallet", "phone", "balance", "found", "survey", "said", "says", "reported", "week", "each", "their", "there", "about", "that", "this", "with", "from", "have", "were", "when", "than", "into", "often", "also", "most", "some", "what", "they", "them", "customers", "customer", "last", "after", "before", "interview", "interviews", "held", "report", "reports", "study"]);
const topicsOf = (c: Claim) => Object.entries(TOPICS).filter(([, re]) => re.test(`${c.text} ${c.quote ?? ""}`)).map(([k]) => k);
const contentWords = (c: Claim) => {
  const skip = new Set([...placesIn(`${c.text} ${c.quote ?? ""}`).flatMap((p) => p.toLowerCase().split(" "))]);
  return new Set([...words(`${c.text} ${c.quote ?? ""}`)].map((w) => w.replace(/(ies)$/, "y").replace(/s$/, "")).filter((w) => !FILLER.has(w) && !skip.has(w) && groupsIn(w).length === 0 && w.length > 3));
};
/** Do two claims support the same finding? Same topic, or at least two meaningful words in common. */
export function sameFinding(a: Claim, b: Claim): boolean {
  const ta = topicsOf(a), tb = topicsOf(b);
  if (ta.some((t) => tb.includes(t))) return true;
  const wa = contentWords(a), wb = contentWords(b);
  let n = 0; for (const w of wa) if (wb.has(w)) n++;
  return n >= 2;
}

/**
 * The largest number of independent sources behind ONE finding. Two independent sources about unrelated needs are two leads,
 * not two sources for the same thing: findings are the groups of claims that support each other, and each group is counted alone.
 */
export function independentSupport(claims: Claim[]): number {
  const parent = claims.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < claims.length; i++) for (let j = i + 1; j < claims.length; j++) if (sameFinding(claims[i], claims[j])) parent[find(i)] = find(j);
  const groups = new Map<number, Claim[]>();
  claims.forEach((c, i) => { const r = find(i); groups.set(r, [...(groups.get(r) ?? []), c]); });
  return Math.max(0, ...[...groups.values()].map((g) => independentSources(g)));
}

/**
 * Is there CURRENT evidence of what people do about THIS need today? A workaround counts only when it is observed (not inferred),
 * recent, and supports the same finding as a current-demand claim. An old workaround, or one for a different need, tells us nothing about now.
 */
export function hasCurrentWorkaround(workarounds: Array<Claim & { freshness: { verdict: string } }>, demand: Claim[]): boolean {
  return workarounds.some((w) => w.kind !== "inference" && w.freshness.verdict === "current" && demand.some((d) => d !== w && sameFinding(w, d)));
}
