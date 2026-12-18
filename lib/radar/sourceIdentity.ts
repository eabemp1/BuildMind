/** Catalog identity, not a request URL or proof of eligibility. */
const TRACKER = /^(?:utm_[a-z0-9_]+|fbclid|gclid|msclkid)$/i;

function webUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    return /^(?:https?):$/.test(url.protocol) && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

export function canonicalRadarLink(value: string): string | null {
  const url = webUrl(value);
  if (!url) return null;
  // Keep application selectors and edition IDs; normalize only documented tracking keys.
  for (const key of new Set(url.searchParams.keys())) if (TRACKER.test(key)) url.searchParams.delete(key);
  url.searchParams.sort();
  if (!/^#(?:\/|!)/.test(url.hash)) url.hash = "";
  return url.toString();
}

export interface RadarSourceRule {
  readonly publisher: string;
  readonly host: string;
  readonly path: RegExp;
  readonly category: string;
}
const ORGANIZER_PAGES: readonly RadarSourceRule[] = [
  { publisher: "MIT Solve", host: "solve.mit.edu", path: /^\/challenges\/[^/]+\/?$/, category: "challenge" },
  { publisher: "AWS", host: "aws.amazon.com", path: /^\/startups\/credits\/?$/, category: "cloud_credits" },
  { publisher: "MEST", host: "meltwater.org", path: /^\/mest-ai-startup-program\/?$/, category: "incubator" },
  { publisher: "Y Combinator", host: "www.ycombinator.com", path: /^\/cofounder-matching\/?$/, category: "cofounder" },
  { publisher: "Product Hunt", host: "help.producthunt.com", path: /^\/en\/articles\/479557-how-to-post-a-product\/?$/, category: "launch" },
  { publisher: "European Innovation Council", host: "eic.ec.europa.eu", path: /^\/eic-funding-opportunities\/eic-accelerator_en\/?$/, category: "funding" },
];

/** Input must be the final response URL, not the URL before redirects. Publisher only. */
export function trustedRadarSource(finalUrl: string): RadarSourceRule | null {
  const url = webUrl(finalUrl);
  if (!url || url.protocol !== "https:" || url.port) return null;
  return ORGANIZER_PAGES.find(rule => url.hostname === rule.host && rule.path.test(url.pathname)) ?? null;
}

export interface OpportunityIdentity {
  url: string;
  title: string;
  organizer: string | null;
  /** A source-confirmed cohort identifier or date, not the year we discovered it. */
  edition: string | null;
}

const norm = (s: string | null) => (s ?? "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export function isSameOpportunityEdition(a: OpportunityIdentity, b: OpportunityIdentity): boolean {
  const edition = norm(a.edition);
  if (!edition || edition !== norm(b.edition)) return false;
  const aUrl = canonicalRadarLink(a.url), bUrl = canonicalRadarLink(b.url);
  if (aUrl && aUrl === bUrl) return true;
  const title = norm(a.title), organizer = norm(a.organizer);
  return !!title && title === norm(b.title) && !!organizer && organizer === norm(b.organizer);
}

/** A lost URL edition selector is not evidence that two listings are interchangeable. */
function pathEditionSelectors(path: string): Set<string> {
  const tokens = path.toLowerCase()
    .replace(/%([0-9a-f]{2})/g, (encoded, hex: string) => {
      const char = String.fromCharCode(Number.parseInt(hex, 16));
      return /^[a-z0-9_-]$/i.test(char) ? char.toLowerCase() : encoded;
    })
    .split(/[/_.-]+/);
  const selectors = new Set<string>();
  for (const [i, token] of tokens.entries()) {
    if (/^(?:19|20)\d{2}$/.test(token)) selectors.add("year:" + token);
    const inline = /^(edition|round|cohort|cycle|batch|season)(\d+[a-z]?)$/.exec(token);
    if (inline) selectors.add(inline[1] + ":" + inline[2]);
    else if (/^(edition|round|cohort|cycle|batch|season)$/.test(token) && /^\d+[a-z]?$/.test(tokens[i + 1] ?? "")) {
      selectors.add(token + ":" + tokens[i + 1]);
    }
  }
  return selectors;
}

/** Only trust an observed HTTP destination, while retaining edition selectors from the input. */
export function discoveryRadarLink(original: string, finalUrl?: string): string | null {
  const input = canonicalRadarLink(original);
  if (!input || !finalUrl) return input;
  const candidate = canonicalRadarLink(finalUrl);
  if (!candidate) return input;
  const from = new URL(input), to = new URL(candidate);
  if (from.protocol === "https:" && to.protocol !== "https:") return input;
  // Some listings link to specific cycles via URL state. An intermediary that
  // drops that state doesn't establish that the cycles are interchangeable.
  if ((from.search && from.search !== to.search) || (from.hash && from.hash !== to.hash)) return input;
  const finalSelectors = pathEditionSelectors(to.pathname);
  if ([...pathEditionSelectors(from.pathname)].some(selector => !finalSelectors.has(selector))) return input;
  return candidate;
}
