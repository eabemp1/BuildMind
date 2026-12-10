import { placesIn } from "./markets";
/**
 * lib/discovery/support.ts: does the passage a claim cites say the SAME thing the claim says?
 * A quote can be real and still be about another buyer group, another product, another place or another year. These checks are
 * deliberately plain wording rules (no model call): when they cannot tell, the claim is not counted as evidence.
 */

/** Words that name who a statement is about. Two words in one group mean the same group; different groups do not. */
const GROUPS: Record<string, string[]> = {
  sellers: ["hawker", "vendor", "street trader", "street seller", "trader", "seller", "kiosk"],
  establishments: ["establishment", "business", "firm", "enterprise", "sme", "msme", "company", "retailer", "shop", "store", "outlet"],
  farmers: ["farmer", "grower", "smallholder"],
  households: ["household", "family", "families", "consumer", "customer", "resident"],
  workers: ["worker", "employee", "staff", "commuter"],
  students: ["student", "pupil", "learner"],
  drivers: ["driver", "rider", "motorist"],
};
const stem = (w: string) => w.toLowerCase().replace(/(ies)$/, "y").replace(/s$/, "");
const hasTerm = (t: string, term: string) => new RegExp(`\\b${term.replace(/ /g, "\\s+")}(?:s|es)?\\b`, "i").test(t);
export const groupsIn = (t: string): string[] => Object.entries(GROUPS).filter(([, terms]) => terms.some((x) => hasTerm(t, x))).map(([g]) => g);

/** Words that name a product or tool. A claim about one of these needs the passage to name the same kind of product. */
const PRODUCTS: Record<string, string[]> = {
  app: ["app", "application", "platform", "software", "mobile app", "digital tool"],
  mobile_money: ["mobile money", "momo"],
  digital_finance: ["digital finance", "digital financial", "digital payment", "fintech"],
  card: ["card", "pos", "terminal"],
  qr: ["qr"],
  wallet: ["wallet"],
};
export const productsIn = (t: string): string[] => Object.entries(PRODUCTS).filter(([, terms]) => terms.some((x) => hasTerm(t, x))).map(([p]) => p);

const OBJECT_AFTER = /\b(?:pay(?:ing)? for|buy(?:ing)?|purchas(?:e|ing)|us(?:e|es|ed|ing)|adopt(?:ed|ing)?|subscrib(?:e|es|ed|ing) to|switch(?:ed|ing)? to)\s+((?:[\w-]+\s+){0,3}?[\w-]+)(?=\s+(?:on|in|at|for|to|when|because|by|from|with|and|but|instead|if|than|each|per)\b|[.,;:]|$)/i;
/** The thing a claim says is paid for, bought or used (its last word), or null. */
export function objectOf(t: string): string | null {
  const m = OBJECT_AFTER.exec(t);
  if (!m) return null;
  const w = m[1].trim().split(/\s+/).pop() ?? "";
  return /^(it|them|one|this|that|more|less|a|an|the)$/i.test(w) ? null : stem(w);
}

export type SupportGap = "buyer_group_differs" | "product_or_behavior_differs" | "action_product_not_linked";

const VERB = /\b(?:(?:pay(?:s|ing)?|paid) for|buy(?:s|ing)?|bought|purchas(?:e|es|ed|ing)|us(?:e|es|ed|ing)|adopt(?:s|ed|ing)?|subscrib(?:e|es|ed|ing) to|switch(?:es|ed|ing)? to)\s+((?:[\w-]+\s+){0,3}?[\w-]+)(?=\s+(?:on|in|at|for|to|when|because|by|from|with|instead|if|than|each|per)\b|[.,;:]|\s*$)/gi;
const BUYING = /^(?:pay|paid|buy|bought|purchas)/i;
export interface ActionPair { action: "buy" | "use"; object: string; groups: string[] }
/**
 * Each (action, thing) the statement says, clause by clause: "use a free payment app and would pay for maize sacks" is
 * (use, app) and (buy, sacks). Paying for and buying are one action; using is another. `groups` is who that clause names.
 */
export function actionPairs(t: string): ActionPair[] {
  const out: ActionPair[] = [];
  for (const clause of t.split(/\b(?:and|but|while|whereas)\b|[;,]/i)) {
    for (const m of clause.matchAll(VERB)) {
      const head = m[1].trim().split(/\s+/).pop() ?? "";
      if (!head || /^(it|them|one|this|that|more|less|a|an|the)$/i.test(head)) continue;
      out.push({ action: BUYING.test(m[0]) ? "buy" : "use", object: stem(head), groups: groupsIn(clause) });
    }
  }
  return out;
}

/**
 * Compare the claim's own words with the sentence the quote sits in.
 * - buyer group: the claim names a group (hawkers) and the sentence names a different one (establishments), none in common;
 * - product or behavior: the claim says people pay for / buy / use something (an app) the sentence does not mention
 *   (it says maize sacks, or digital finance in general).
 * A sentence that names no group at all ("they") is not a mismatch: the passage's subject is then read as the quote's own.
 */
export function supportGap(claimText: string, sourceSentence: string): SupportGap | null {
  const cg = groupsIn(claimText), sg = groupsIn(sourceSentence);
  if (cg.length && sg.length && !cg.some((g) => sg.includes(g))) return "buyer_group_differs";
  const cp = productsIn(claimText), sp = productsIn(sourceSentence);
  if (cp.length && !cp.some((p) => sp.includes(p))) return "product_or_behavior_differs";
  // Same statement: when the passage says what people do with specific things, the claim's action and its thing must be one pair
  // in the passage, not an action from one clause and a thing from another.
  const sp2 = actionPairs(sourceSentence), cp2 = actionPairs(claimText);
  if (sp2.length && cp2.length) {
    for (const cpair of cp2) {
      const hit = sp2.find((x) => x.action === cpair.action && (x.object === cpair.object || sameProduct(x.object, cpair.object)));
      if (!hit) return "action_product_not_linked";
      if (cg.length && hit.groups.length && !cg.some((g) => hit.groups.includes(g))) return "buyer_group_differs";
    }
  }
  const obj = objectOf(claimText);
  if (obj && !new RegExp(`\\b${obj}(?:s|es)?\\b`, "i").test(sourceSentence) && !hasProductSynonym(obj, sourceSentence)) return "product_or_behavior_differs";
  return null;
}
function sameProduct(a: string, b: string): boolean {
  return Object.values(PRODUCTS).some((terms) => terms.some((x) => stem(x) === a) && terms.some((x) => stem(x) === b));
}
function hasProductSynonym(obj: string, sentence: string): boolean {
  const fam = Object.values(PRODUCTS).find((terms) => terms.some((x) => stem(x) === obj));
  return Boolean(fam && fam.some((x) => hasTerm(sentence, x)));
}

/** Years written in the text (1990..2100). */
export const yearsIn = (t: string): number[] => [...t.matchAll(/\b(19[9]\d|20\d{2}|2100)\b/g)].map((m) => +m[1]);

/** Figures (percentages and numbers of two digits or more, never years) that a passage states. */
export function figuresOf(t: string): string[] {
  const out = new Set<string>();
  for (const m of t.matchAll(/\b\d+(?:[.,]\d+)?\s?%/g)) out.add(m[0].replace(/\s/g, ""));
  for (const m of t.matchAll(/\b\d{1,3}(?:,\d{3})+\b|\b\d{2,}(?:\.\d+)?\b/g)) { const n = m[0]; if (!/^(19[9]\d|20\d{2}|2100)$/.test(n)) out.add(n); }
  return [...out];
}

const NAME = "[A-Z][\\w&'’.-]*(?:\\s+(?:of\\s+|for\\s+|and\\s+)?[A-Z][\\w&'’.-]*){0,4}";
const ATTRIB = new RegExp(`(?:according to|survey (?:by|from|of)|study (?:by|from)|report (?:by|from)|data from|published by|conducted by|commissioned by|reported by|cited by|source:|findings? (?:by|from))\\s+(?:the\\s+)?(${NAME})`, "g");
const TITLED = new RegExp(`\\b(${NAME})\\s+(?:Survey|Study|Report|Index|Findex|Census|Poll|Barometer)\\b`, "g");
const GENERIC = new Set(["the", "a", "an", "in", "on", "at", "of", "it", "we", "they", "this", "that", "these", "those", "one", "some", "many", "most"]);
const SUBJECT = new RegExp(`\\b(${NAME})\\s+(?:found|said|reported|estimates?|estimated|surveyed|published)\\b`, "g");
const ORG_WORD = /\b(research|institute|service|bureau|survey|group|association|foundation|bank|university|ministry|authority|commission|council|agency|statistics|analytics|consulting|labs?)\b/i;
/** Who stands behind the numbers: the organisation or named survey a passage attributes its findings to. Lowercased, without "the". */
export function originsOf(t: string): string[] {
  const out = new Set<string>();
  const add = (n: string, needsOrgWord = false) => {
    const k = n.replace(/’/g, "'").replace(/'s$/i, "").replace(/[.,;]+$/, "").replace(/^the\s+/i, "").trim().toLowerCase();
    if (k.length <= 2 || GENERIC.has(k) || placesIn(k).length || groupsIn(k).length) return;
    if (needsOrgWord && !ORG_WORD.test(k)) return;
    out.add(k);
  };
  for (const m of t.matchAll(ATTRIB)) add(m[1]);
  for (const m of t.matchAll(TITLED)) add(m[0]);
  for (const m of t.matchAll(SUBJECT)) add(m[1], true);
  return [...out];
}
/** Do two sets of origin names point at the same body? Equal, or one contains the other ("Kofi Research" / "Kofi Research Group"). */
export function sameOrigin(a: string[] | undefined, b: string[] | undefined): boolean {
  return Boolean(a?.some((x) => b?.some((y) => x === y || x.includes(y) || y.includes(x))));
}
