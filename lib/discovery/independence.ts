/**
 * lib/discovery/independence.ts: how many INDEPENDENT sources stand behind a set of claims?
 * Three URLs are not three sources when they are one publisher, or one passage copied across sites. Claims are grouped by
 * publisher (registrable domain), by near-identical wording, and by underlying survey: two publications that attribute
 * their findings to the same named survey or organisation, or that state the same figures in similar words, are one source.
 * Each group counts once.
 */
import type { Claim } from "./types";
import { sameOrigin } from "./support";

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
