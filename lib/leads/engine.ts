/**
 * lib/leads/engine.ts — Lead Finder. SERVER-SIDE ONLY.
 * plan local queries → search → read the best pages in full → list real places from OpenStreetMap →
 * model extracts leads ONLY from that material → validate (real URL, evidence, not generic) → one retry
 * with narrower queries if the first pass was thin.
 */
import { leadBudget } from "@/lib/leads/budget";
import { callModelJSON } from "@/lib/ai-providers";
import { webSearch, discussionSearch, type SearchResult } from "@/lib/search";
import { readPage, readPageWithLinks, readLinkedContactPage, isAllowedUrl, type PageLink } from "@/lib/leads/pageReader";
import { findPlaces, type OsmPlace } from "@/lib/leads/osm";
import { cleanInput, cleanQueries, cleanOsmTags, fallbackQueries, productLine, targetsFounders, type LeadInput, type OsmTag } from "@/lib/leads/plan";
import { validateLeads, type Lead } from "@/lib/leads/validate";
import { MATERIAL_VERSION } from "@/lib/leads/save";
export { MATERIAL_VERSION };
import { directLeads, leadCounts, refineLeads, usableSnippet, isSocialPage, type Source } from "@/lib/leads/rank";
import { foreignSigns, placeVerdict, servesPlaceFromElsewhere } from "@/lib/leads/place";
import { isGenericLead } from "@/lib/leads/generic";

export interface LeadRun {
  leads: Lead[];
  thin: boolean;
  /** Why it came back thin, in plain words (null when it did not). */
  reason: string | null;
  queries: string[];
  stats: { searches: number; resultsFound: number; pagesRead: number; places: number; rounds: number; proposed: number; dropped: number; modelFailed: number; followed: number; modelError?: string; searchFailed?: number; wrongPlace?: number };
}

const MAX_PAGES = 10;
const MAX_PER_DOMAIN = 2;

function domainOf(u: string): string {
  try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return u; }
}

export function pickPages(results: SearchResult[], max = MAX_PAGES, allowGeneric = false): SearchResult[] {
  const perDomain = new Map<string, number>();
  const seen = new Set<string>();
  const out: SearchResult[] = [];
  for (const r of results) {
    if (!r.url || seen.has(r.url) || !isAllowedUrl(r.url) || isGenericLead(r.title, r.url, allowGeneric)) continue;
    const d = domainOf(r.url);
    if ((perDomain.get(d) ?? 0) >= MAX_PER_DOMAIN) continue;
    perDomain.set(d, (perDomain.get(d) ?? 0) + 1);
    seen.add(r.url);
    out.push(r);
    if (out.length >= max) break;
  }
  return out;
}

async function planSearch(i: LeadInput, avoid: string[], found: string[] = []): Promise<{ queries: string[]; osm: OsmTag[] }> {
  try {
    const p = await callModelJSON<{ queries?: unknown; osm?: unknown }>([
      { role: "system", content: `You plan web searches to find real potential customers for a founder in one place. Return JSON: {"queries": [6 short search queries], "osm": [up to 4 {"key","value"} OpenStreetMap tags for the kinds of places customers work at]}.
Rules: every query must name the city or country. Aim at the customers themselves and where they gather in public: local business pages, associations, directories, public Facebook pages, Telegram channels, marketplaces, local forums, events, complaints about the problem. Never aim at startup or founder communities. Mix wording local people really use. osm keys allowed: amenity, shop, craft, office, healthcare, tourism, leisure; values like restaurant, pharmacy, tailor, clinic, school.${avoid.length ? `\nThese queries were already tried, use clearly different angles (other kinds of places, other wording, nearby areas, other languages people there use): ${avoid.join(" | ")}` : ""}${found.length ? `\nAlready found, so look for DIFFERENT kinds of places than these: ${found.slice(0, 12).join(" | ")}` : ""}` },
      { role: "user", content: `${productLine(i.product) ? `${productLine(i.product)}\n` : ""}Country: ${i.country}\nCity or area: ${i.city || "not given"}\nCustomers: ${i.customer}\nProblem: ${i.problem}` },
    ], { role: "fast", temperature: 0.3, maxTokens: 500 });
    return { queries: cleanQueries(p?.queries, i), osm: cleanOsmTags(p?.osm) };
  } catch {
    return { queries: fallbackQueries(i), osm: [] };
  }
}

export type Page = SearchResult & { text: string; links: PageLink[]; contactFor?: string };

/** Give a request only the time the run has left; a late answer counts as a failure instead of holding the run. */
export function within<T, F>(p: Promise<T>, ms: number, fallback: F): Promise<T | F> {
  let t: ReturnType<typeof setTimeout>;
  const timeout = new Promise<F>((res) => { t = setTimeout(() => res(fallback), Math.max(0, ms)); });
  return Promise.race([p, timeout]).finally(() => clearTimeout(t));
}

const timedOut = <T,>(v: T | null): T => { if (v === null) throw new Error("out of time"); return v; };

async function pass(i: LeadInput, queries: string[], osmTags: OsmTag[], seen: Set<string>, maxPages: number, discussion = 2, stopAt = Number.POSITIVE_INFINITY, withPlaces = true) {
  const left = () => stopAt - Date.now();
  const webCount = discussion > 0 ? 5 : queries.length;
  const searches = await Promise.allSettled([
    ...queries.slice(0, webCount).map((q) => within(webSearch(q, 6), left(), null).then(timedOut)),
    ...(discussion > 0 ? queries.slice(5, 5 + discussion).map((q) => within(discussionSearch(q, 6), left(), null).then(timedOut)) : []),
  ]);
  const results: SearchResult[] = [];
  let failed = 0;
  for (const s of searches) {
    // AI-made "results" are guesses, not evidence: never use them to find people.
    if (s.status === "fulfilled" && s.value.provider !== "ai_synthesised" && s.value.provider !== "none") results.push(...s.value.results);
    else failed++;
  }
  const chosen = pickPages(results.filter((r) => !seen.has(r.url)), maxPages, targetsFounders(i.customer));
  const [read, places] = await Promise.all([
    Promise.all(chosen.map((r) => within(readPageWithLinks(r.url), left(), { text: "", links: [] as PageLink[] }))),
    // One map lookup per run: later rounds would only repeat it.
    withPlaces ? within(findPlaces(i.city, i.country, osmTags), left(), [] as OsmPlace[]) : Promise.resolve([] as OsmPlace[]),
  ]);
  // A page is only a page if it was really opened. A failed read leaves the result as a snippet; its snippet is never passed off as page text.
  const pages: Page[] = chosen.map((r, n) => ({ ...r, text: read[n].text, links: read[n].links })).filter((p) => p.text.length > 40);
  return { pages, attempted: chosen.length, places, searches: searches.length, searchFailed: failed, snippets: results.filter((r) => !r.unread), resultsFound: results.length };
}

/** From the model's picks, keep only links that were really on the pages, unseen, safe and spread over domains. Pure. */
export function pickFollowLinks(raw: unknown, candidates: PageLink[], seen: Set<string>, allowGeneric: boolean, max = 6): string[] {
  const byUrl = new Map(candidates.map((c) => [c.url, c]));
  const list = Array.isArray(raw) ? raw : [];
  const perDomain = new Map<string, number>();
  const out: string[] = [];
  for (const u of list) {
    if (typeof u !== "string") continue;
    const c = byUrl.get(u);
    if (!c || seen.has(u) || out.includes(u)) continue;
    if (isGenericLead(c.text, u, allowGeneric)) continue;
    const d = domainOf(u);
    if ((perDomain.get(d) ?? 0) >= 2) continue;
    perDomain.set(d, (perDomain.get(d) ?? 0) + 1);
    out.push(u);
    if (out.length >= max) break;
  }
  return out;
}

/** One verified link from a first-party page, not a guessed /contact URL or a social platform. */
export function firstPartyContactLink(pages: Page[], seen: Set<string>): { link: PageLink; parent: string } | undefined {
  for (const p of pages) {
    if (isSocialPage(p.url) || !isAllowedUrl(p.url)) continue;
    const from = new URL(p.url);
    for (const link of p.links) {
      if (!isAllowedUrl(link.url)) continue;
      const u = new URL(link.url);
      if (u.origin !== from.origin || u.pathname === from.pathname || u.search || u.hash || seen.has(link.url)) continue;
      if (!/(?:^|\/)(?:contact(?:-us)?|get-in-touch|contacto)(?:\/)?$/i.test(u.pathname)) continue;
      return { link, parent: p.url };
    }
  }
}

/** Collect links from the pages we read; ask the model which are worth opening (directories, members, groups, contact, events). */
async function followLinks(i: LeadInput, pages: Page[], seen: Set<string>, max: number, stopAt: number): Promise<{ pages: Page[]; attempted: number }> {
  const cands: PageLink[] = [];
  const have = new Set<string>();
  for (const p of pages) for (const l of p.links) {
    if (seen.has(l.url) || have.has(l.url)) continue;
    if (domainOf(l.url) === domainOf(p.url) && !l.text) continue;
    have.add(l.url); cands.push(l);
  }
  const shortlist = cands.slice(0, 60);
  if (shortlist.length < 3) return { pages: [], attempted: 0 };
  let picks: string[] = [];
  try {
    const out = await callModelJSON<{ open?: unknown }>([
      { role: "system", content: `You decide which links to open next to find real customers for a founder. Return JSON: {"open": [up to 6 URLs copied exactly from the list]}.
Prefer links that likely lead to: a member or business directory, a list of group admins or shops, an event page, a page of a specific business or community, or contact details. Skip navigation, social-share, shops that only sell the founder's competitors, news homepages and anything unrelated. If nothing looks useful, return {"open": []}.` },
      { role: "user", content: `Customers: ${i.customer}
Place: ${[i.city, i.country].filter(Boolean).join(", ")}

LINKS
${shortlist.map((l) => `- ${l.text || "(no text)"} | ${l.url}`).join("\n")}` },
    ], { role: "fast", temperature: 0.1, maxTokens: 400 });
    picks = pickFollowLinks(out?.open, shortlist, seen, targetsFounders(i.customer), max);
  } catch { return { pages: [], attempted: 0 }; }
  const left = Math.min(6000, stopAt - Date.now());
  if (left < 100) return { pages: [], attempted: 0 };
  const read = await Promise.all(picks.map((u) => within(readPage(u, 3500, left), left, "")));
  return { attempted: picks.length, pages: picks.map((u, n) => ({ title: shortlist.find((l) => l.url === u)?.text || domainOf(u), url: u, snippet: "", source_type: "web" as const, text: read[n], links: [] as PageLink[] }))
    .filter((p) => p.text.length > 40) };
}

export async function extractLeads(i: LeadInput, pages: Page[], places: OsmPlace[], snippets: SearchResult[]): Promise<{ leads: Lead[]; proposed: number; failed: boolean; error?: string; dropped?: number; wrongPlace?: number }> {
  const allowed = [...pages.filter((p) => !p.contactFor).map((p) => p.url), ...snippets.map((s) => s.url), ...places.map((p) => p.url)];
  if (!pages.length && !places.length && !snippets.some(usableSnippet)) return { leads: [], proposed: 0, failed: false };
  const system = `You find real places a founder can reach their first customers. Use ONLY the material given. Return JSON: {"leads": [up to 12 of {"name","kind","where","url","why_fit","evidence","role","how_to_reach","contact","fit_proof","already_has","distinct_reason","hook","first_message"}]}.
Rules:
- kind is one of: business, public_community, page, association, event, listing.
- url MUST be copied exactly from a URL in the material. Never invent one.
- evidence: a short quote or fact taken from the material that shows why this is a real fit (at least one full sentence).
- why_fit: one plain sentence tied to the customers, the problem and the product below.
- name: copied exactly as written on the page that holds the url. Never rename, translate or "correct" it. If two pages disagree, use the spelling on the page you cite.
- role: "direct" for a group, business or organiser the founder can write to and that serves the customers described. "referral" for a directory, list, listing page, article, forum or general discussion group: useful for introductions, not a lead.
- fit_proof: one sentence copied from that page showing it serves THESE customers (for example that it coaches beginners or runs a beginner event). If the page does not show this, leave it empty and make the role "referral".
- contact: {"kind": "email"|"phone"|"form"|"none", "value": "..."} copied exactly from the material. Only an email, phone number or contact-page link that is printed in the material. If there is none, {"kind":"none","value":""}. Never guess or build an address.
- how_to_reach: one short line. It is replaced by the checked contact, so do not suggest searching elsewhere.
- already_has: what this lead already offers that overlaps the product below, if the page says so, else "".
- distinct_reason: one small, lead-specific way to test what the product offers. Do not claim the lead lacks a tool or capability just because the cited source does not mention it. If it clearly already offers the same thing, leave this empty.
- hook: the lead's own named program, event or offer, as written on the page (for example a beginner 5K), else "".
- Businesses, public pages, associations, events and public communities only. No private individuals. No startup or founder communities, no big global subreddits.
- first_message: 2 to 4 short plain sentences the founder can send. Say who they are, the specific thing they want to learn or offer about THE PRODUCT BELOW, and ask one easy question. Name the lead's own hook or the lead itself, then make one small concrete ask that matches the product and the founder's problem (for example, would they try one free session with a few first-timers). If already_has covers what the product does, do not pitch that feature. Mention only what the product description says it does. If a product is given, never write about any other product. No hype, no invented facts or numbers. Write it in the language the founder wrote their customers and problem in.
- List every real fit you can support with evidence, up to 12. Weak leads are still dropped, but do not stop at two or three when the material holds more. If the material holds nothing real, return {"leads": []}.`;
  const allowFounders = targetsFounders(i.customer);
  // Too much text in one request is the usual reason a model call is refused (token limits). Try a moderate amount,
  // then once more with far less on the fast model, before reporting failure.
  const attempts: Array<{ pages: number; chars: number; snippets: number; role: "reasoning" | "fast" }> = [
    { pages: 12, chars: 2000, snippets: 25, role: "reasoning" },
    { pages: 6, chars: 1100, snippets: 10, role: "fast" },
  ];
  let lastError = "";
  for (const [n, att] of attempts.entries()) {
    try {
      const material = buildLeadMaterial(pages.filter((p) => !p.contactFor), snippets, places, att, (x) => isAllowedUrl(x.url) && !isGenericLead(x.title, x.url, allowFounders));
      const out = await callModelJSON<{ leads?: unknown }>([
        { role: "system", content: system },
        { role: "user", content: `${productLine(i.product) ? `${productLine(i.product)}\n` : ""}Customers: ${i.customer}\nProblem: ${i.problem}\nPlace: ${[i.city, i.country].filter(Boolean).join(", ")}\n\nMATERIAL\n${material}` },
      ], { role: att.role, temperature: 0.2, maxTokens: 3000 });
      const proposed = Array.isArray(out?.leads) ? out.leads.length : 0;
      const sources: Source[] = [
        ...pages.map((p) => ({ url: p.url, title: p.title, text: p.text, kind: "page" as const, contactFor: p.contactFor })),
        ...snippets.map((x) => ({ url: x.url, title: x.title, text: x.snippet ?? "", kind: "snippet" as const })),
        ...places.map((x) => ({ url: x.url, title: x.name, kind: "map" as const, text: `${x.name} ${x.type} ${x.phone ?? ""} ${x.website ?? ""}` })),
      ];
      const placed = checkPlaces(validateLeads(out?.leads, allowed, 12, allowFounders), i, pages, snippets, places);
      const checked = refineLeads(placed.leads, sources);
      return { leads: checked.leads, proposed, failed: false, dropped: checked.stats.droppedName + checked.stats.droppedEvidence, wrongPlace: placed.rejected };
    } catch (e) {
      lastError = String((e as Error)?.message ?? e).replace(/\s+/g, " ").slice(0, 200);
      console.error(`[leads] extract attempt=${n + 1} failed:`, lastError);
    }
  }
  return { leads: [], proposed: 0, failed: true, error: lastError };
}

/**
 * Drop leads whose own source clearly belongs to another country; mark the ones the source does not tie to the requested place.
 * Only the lead's SOURCE (its page, snippet or map listing) can confirm the place. What the model wrote about it (where, evidence,
 * name) can contradict it but never confirm it, so a model that writes "Ghana" next to a California address confirms nothing.
 */
export function checkPlaces(leads: Lead[], i: { country: string; city?: string }, pages: Array<{ url: string; title?: string; text: string }>, snippets: SearchResult[], places: OsmPlace[]): { leads: Lead[]; rejected: number } {
  const key = (u: string) => { try { const x = new URL(u); return `${x.hostname.replace(/^www\./, "")}${x.pathname.replace(/\/$/, "")}`.toLowerCase(); } catch { return u.toLowerCase(); } };
  const out: Lead[] = [];
  let rejected = 0;
  for (const l of leads) {
    const k = key(l.url);
    const source = [...pages.filter((p) => key(p.url) === k).map((p) => `${p.title ?? ""} ${p.text.slice(0, 4000)}`), ...snippets.filter((s) => key(s.url) === k).map((s) => `${s.title} ${s.snippet}`), ...places.filter((p) => key(p.url) === k).map((p) => JSON.stringify(p))].join(" \n ");
    const claim = [l.where, l.evidence, l.name].join(" \n ");
    const fromSource = placeVerdict(source, i);
    const contradicted = fromSource === "wrong" || (fromSource !== "confirmed" && foreignSigns(claim, i.country) !== null);
    if (contradicted) { console.warn(`[leads] dropped, wrong place: ${l.name}`); rejected++; continue; }
    const from: NonNullable<Lead["source"]> = pages.some((p) => key(p.url) === k) ? "page" : places.some((p) => key(p.url) === k) ? "map" : "snippet";
    out.push({ ...l, source: from, location: fromSource === "confirmed" ? "confirmed" : "unconfirmed", ...(servesPlaceFromElsewhere(source, i) ? { hq_elsewhere: true } : {}) });
  }
  return { leads: out, rejected };
}

export const keepRightPlace = (leads: Lead[], i: { country: string; city?: string }, pages: Array<{ url: string; title?: string; text: string }>, snippets: SearchResult[], places: OsmPlace[]): Lead[] => checkPlaces(leads, i, pages, snippets, places).leads;

/** The text sent to the model: capped pages, each cut short, a few snippets, and the map listings. Pure. */
export function buildLeadMaterial(
  pages: Array<{ title: string; url: string; text: string }>,
  snippets: SearchResult[],
  places: OsmPlace[],
  lim: { pages: number; chars: number; snippets: number },
  keepSnippet: (s: SearchResult) => boolean = () => true,
): string {
  const readUrls = new Set(pages.map((p) => p.url));
  const other = snippets.filter((x) => !readUrls.has(x.url) && keepSnippet(x)).slice(0, lim.snippets);
  return [
    ...pages.slice(0, lim.pages).map((p, n) => `[PAGE ${n + 1}] ${p.title}\nURL: ${p.url}\n${p.text.slice(0, lim.chars)}`),
    other.length ? `[OTHER SEARCH RESULTS, snippets only]\n${other.map((x) => `- ${x.title} URL: ${x.url} ${x.snippet}`.slice(0, 300)).join("\n")}` : "",
    places.length ? `[OPENSTREETMAP PLACES]\n${places.slice(0, 25).map((p) => `- ${p.name} (${p.type}) URL: ${p.url}${p.phone ? ` phone: ${p.phone}` : ""}${p.website ? ` site: ${p.website}` : ""}`).join("\n")}` : "",
  ].filter(Boolean).join("\n\n");
}

type ThinStats = { resultsFound: number; pagesRead: number; places: number; proposed?: number; dropped?: number; modelFailed?: number; modelError?: string; searches?: number; searchFailed?: number;
  /** Leads that survived, by kind (see leadCounts), and how many were rejected because their own page showed another country. */
  unverified?: number; referral?: number; wrongPlace?: number; place?: string; customer?: string };

export function thinReason(found: number, st: ThinStats): string {
  const base = thinReasonBase(found, st);
  const f = st.searchFailed ?? 0;
  // Some searches failed or ran out of time: say the check is incomplete, so a thin result is not read as "no customers".
  return f > 0 && f < (st.searches ?? 0) ? `${base} ${f} of ${st.searches} searches did not answer in time, so this check is incomplete.` : base;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function thinReasonBase(found: number, st: ThinStats): string {
  const unverified = st.unverified ?? 0, referral = st.referral ?? 0, wrong = st.wrongPlace ?? 0;
  // A search service that failed is not the same as customers that do not exist.
  if ((st.searchFailed ?? 0) > 0 && (st.searchFailed ?? 0) >= (st.searches ?? 0) && st.resultsFound === 0 && st.places === 0) return "The search services did not answer (every search failed), so this says nothing about whether customers exist. Nothing was found because nothing could be searched. Try again in a few minutes.";
  if ((st.modelFailed ?? 0) > 0 && found === 0 && unverified + referral === 0) return `I found pages to read, but the AI step failed twice, so nothing could be turned into leads.${st.modelError ? ` Reason: ${st.modelError}` : ""} This is usually a model quota or outage. Try again in a few minutes.`;
  if (st.resultsFound === 0 && st.places === 0) return "The search services returned nothing, so there was nothing to read. This usually means a search key is missing or out of quota, or the place name was not recognised.";
  if (st.pagesRead === 0 && st.places === 0) return "Searches found pages, but none of them could be opened and read.";
  // Something survived, but nothing is a local prospect to verify in this place: say what, and why, instead of "no valid quote".
  if (found === 0 && unverified + referral > 0) {
    const where = st.place ? ` in ${st.place}` : "";
    const kept = [referral ? `${plural(referral, "referral source", "referral sources")} (directories, associations or lists to ask for introductions)` : "", unverified ? `${plural(unverified, "possible buyer", "possible buyers")} whose own page does not name the country, so they are not counted` : ""].filter(Boolean).join(" and ");
    const rejected = wrong ? ` ${plural(wrong, "suggestion was", "suggestions were")} rejected because their page shows another country.` : "";
    const query = st.customer && st.place ? ` Try searching for "${st.customer.slice(0, 60)}" with a local town or the country name, so pages say where they work.` : "";
    return `No local prospect to verify${where} yet. I read ${st.pagesRead} pages and kept ${kept}.${rejected}${query}`;
  }
  if ((st.proposed ?? 0) > 0 && found === 0 && wrong > 0 && wrong >= (st.proposed ?? 0) - (st.dropped ?? 0)) return `I read ${st.pagesRead} pages and the AI suggested ${st.proposed} leads, but their own pages show another country${st.place ? ` than ${st.place}` : ""}, so none were kept. Try naming the country and a local town.`;
  if ((st.proposed ?? 0) > 0 && found === 0) return `I read ${st.pagesRead} pages and the AI suggested ${st.proposed} leads, but none had a link and a quoted fact I could check, so I dropped them rather than show you guesses. Try describing your customers differently.`;
  if ((st.dropped ?? 0) > 0) return `I read ${st.pagesRead} pages. ${st.dropped} suggested leads were dropped because their name or quote was not on the page they cited, and only ${found} could be checked and reached directly. Referral sources, if any, are listed separately.`;
  return `I read ${st.pagesRead} pages${st.places ? ` and ${st.places} map listings` : ""}, but only ${found} held a real customer I could check. Try a bigger city, or describe your customers by what they sell or where they work.`;
}

/** Filled in after every round, so a caller that has to stop the search early still has what was found so far. */
export interface LeadSink {
  leads: Lead[]; stats: LeadRun["stats"] | null; queries: string[];
  /** What was read, kept so a failed writing step can be retried without searching again. */
  material?: SavedMaterial;
}

/** The searched material a retry needs. Kept small: page text is cut to what the model reads anyway. */
/** Version 2: `pages` holds only pages that were really opened; a failed read stays in `snippets`. Older saves are unversioned and ambiguous. */
export interface SavedMaterial {
  v?: number;
  pages: Array<{ title: string; url: string; text: string; contactFor?: string }>;
  snippets: Array<{ title: string; url: string; snippet: string }>;
  places: OsmPlace[];
}

export function toSaved(pages: Page[], snippets: SearchResult[], places: OsmPlace[]): SavedMaterial {
  return {
    v: MATERIAL_VERSION,
    pages: pages.slice(0, 12).map((p) => ({ title: p.title, url: p.url, text: p.text.slice(0, 2000), ...(p.contactFor ? { contactFor: p.contactFor } : {}) })),
    snippets: snippets.slice(0, 25).map((x) => ({ title: x.title, url: x.url, snippet: x.snippet.slice(0, 200) })),
    places: places.slice(0, 25),
  };
}

export function fromSaved(m: SavedMaterial): { pages: Page[]; snippets: SearchResult[]; places: OsmPlace[] } {
  return {
    pages: (m.pages ?? []).map((p) => ({ title: p.title, url: p.url, snippet: "", source_type: "web" as const, text: p.text, links: [], ...(p.contactFor ? { contactFor: p.contactFor } : {}) })) as Page[],
    snippets: (m.snippets ?? []).map((x) => ({ title: x.title, url: x.url, snippet: x.snippet, source_type: "web" as const })) as SearchResult[],
    places: m.places ?? [],
  };
}

export async function findLeads(input: Partial<LeadInput>, deadline = Date.now() + 240_000, light = false, sink?: LeadSink, known: string[] = [], tried: string[] = []): Promise<LeadRun> {
  const i = cleanInput(input);
  const b = leadBudget(light);
  // The run's own work budget can only shorten the caller's deadline, never extend it.
  const stopAt = Math.min(deadline, Date.now() + b.workMs);
  const stats = { searches: 0, resultsFound: 0, pagesRead: 0, places: 0, rounds: 0, proposed: 0, dropped: 0, modelFailed: 0, followed: 0, searchFailed: 0, wrongPlace: 0, modelError: undefined as string | undefined };
  const maxRounds = light ? 1 : 3;
  const allQueries: string[] = [];
  // Pages the founder already has from earlier searches: skipped, so "find more" finds new ones.
  const seen = new Set<string>(known);
  let leads: Lead[] = [];
  let pageAttempts = 0;
  let contactAttempted = false;
  for (let round = 1; round <= maxRounds; round++) {
    if (round > 1 && Date.now() > stopAt - b.roundReserveMs) break; // not enough time left for a whole round
    const queriesLeft = b.queries + b.discussion - allQueries.length;
    const pagesLeft = b.pages - pageAttempts;
    if (queriesLeft <= 0 || pagesLeft <= 0) break;
    // Queries the founder already tried are passed on so new ones are different; only as many as the budget allows are run.
    const plan = await planSearch(i, [...tried, ...allQueries], leads.map((l) => l.name));
    const queries = plan.queries.filter((q) => !tried.includes(q) && !allQueries.includes(q)).slice(0, queriesLeft);
    if (!queries.length) break;
    allQueries.push(...queries);
    // Use one existing page slot for a likely official contact page; light mode is unchanged.
    const reserveContact = b.follow && !light && !contactAttempted && pagesLeft >= 3;
    const got = await pass(i, queries, plan.osm, seen, pagesLeft - Number(reserveContact), b.discussion, stopAt, round === 1);
    got.pages.forEach((p) => seen.add(p.url));
    pageAttempts += got.attempted;
    const followedLeft = pagesLeft - got.attempted;
    const contactPick = reserveContact ? firstPartyContactLink(got.pages, seen) : undefined;
    const contactMs = Math.min(3000, stopAt - Date.now());
    let followed: Page[] = [];
    let reservedRead = 0;
    if (contactPick && contactMs >= 100) {
      const { link, parent } = contactPick;
      seen.add(link.url);
      reservedRead = 1;
      contactAttempted = true;
      pageAttempts += 1;
      const contactText = await within(readLinkedContactPage(link.url, contactMs), contactMs, "");
      if (contactText.trim()) followed.push({ title: link.text || "Contact", url: link.url, text: contactText, contactFor: parent, source_type: "web", snippet: "", links: [] });
    }
    const leftForLinks = followedLeft - reservedRead;
    if (b.follow && leftForLinks > 0 && stopAt - Date.now() >= 100) {
      const further = await followLinks(i, got.pages, seen, leftForLinks, stopAt);
      pageAttempts += further.attempted;
      followed = [...followed, ...further.pages];
    }
    followed.forEach((p) => seen.add(p.url));
    const pages = [...got.pages, ...followed];
    stats.searches += got.searches; stats.searchFailed += got.searchFailed; stats.resultsFound += got.resultsFound; stats.pagesRead += pages.length; stats.places += got.places.length; stats.followed += followed.length; stats.rounds = round;
    // Keep what was read before the model is asked to write, so a refusal or a timeout does not throw the search away.
    if (sink) sink.material = toSaved([...(sink.material ? fromSaved(sink.material).pages : []), ...pages].filter((p, n, all) => all.findIndex((q) => q.url === p.url) === n), [...got.snippets], got.places);
    const { leads: found, proposed, failed, error, dropped, wrongPlace } = await extractLeads(i, pages, got.places, got.snippets);
    stats.proposed += proposed; stats.dropped += dropped ?? 0; stats.wrongPlace += wrongPlace ?? 0; stats.modelFailed += failed ? 1 : 0; if (error) stats.modelError = error;
    console.log(`[leads] round=${round} light=${light} results=${got.resultsFound} searchFailed=${got.searchFailed} pages=${got.pages.length} followed=${followed.length} places=${got.places.length} proposed=${proposed} kept=${found.length} modelFailed=${failed} budget=${b.queries}q/${b.pages}p/${Number.isFinite(b.workMs) ? b.workMs : "inf"}ms`);
    const have = new Set(leads.map((l) => l.url));
    const haveName = new Set(leads.map((l) => l.name.toLowerCase()));
    leads = [...leads, ...found.filter((l) => !have.has(l.url) && !haveName.has(l.name.toLowerCase()))].sort((a, b2) => (b2.score ?? 0) - (a.score ?? 0)).slice(0, 12);
    if (sink) { sink.leads = leads; sink.stats = { ...stats } as LeadRun["stats"]; sink.queries = [...allQueries]; }
    if (directLeads(leads).length >= b.stopAtDirect) break;
  }
  const direct = directLeads(leads).length;
  const thin = direct < 3;
  return { leads, thin, reason: thin ? thinReason(direct, { ...stats, ...leadCounts(leads), place: [i.city, i.country].filter(Boolean).join(", "), customer: i.customer }) : null, queries: allQueries, stats };
}
