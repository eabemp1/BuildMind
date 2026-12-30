/**
 * lib/search.ts — BuildMind Web Search Engine
 *
 * A priority waterfall — tries each provider in order, fails fast on
 * quota/auth errors, hands off to the next. Every provider returns the
 * same SearchResult shape so callers never know or care which fired.
 *
 * Priority order (Tavily primary — DDG lite scrape returns unreliable,
 * frequently-broken results and is now a last-resort only):
 *   1. Tavily               — AI-native, 1k free/month, best quality per query
 *   2. Brave Search API     — structured JSON, discussions endpoint, 2k free/month
 *   3. Serper (Google)      — highest quality but trial-limited, kept as backup
 *   4. DDG lite scrape      — no key, free forever, fragile HTML parsing — only
 *                             runs when no other provider key is configured
 *   5. AI synthesis         — always available, marked as inferred not scraped
 *
 * Env vars:
 *   TAVILY_API_KEY          — https://tavily.com (free tier)
 *   BRAVE_SEARCH_API_KEY    — https://api.search.brave.com/app/keys (free tier)
 *   SERPER_API_KEY          — https://serper.dev (free trial 2.5k queries)
 *
 * Usage:
 *   import { webSearch, discussionSearch } from "@/lib/search";
 *   const results = await webSearch("BuildMind competitors startup tools");
 *   const signals = await discussionSearch("solo founder pain points productivity");
 *
 * SERVER-SIDE ONLY.
 */

import { mergeResults, cacheGet, cacheSet } from "@/lib/searchRank";
import { monthlyBudgetCents } from "@/lib/server/openaiBudget";
import { quickBreakSignal, quickBudgetFetch, type QuickBreakScope } from "@/lib/server/breakQuickBudget";

export interface SearchResult {
  title:       string;
  url:         string;
  snippet:     string;
  age?:        string;   // "2 days ago", "Jan 2025" etc. when available
  source_type: "web" | "discussion" | "news";
  /** Found by a model's web search and not read by BuildMind: the page is a lead to open, never a quote or proof. */
  unread?: boolean;
}

export interface SearchResponse {
  results:  SearchResult[];
  provider: "brave" | "tavily" | "ddg" | "serper" | "openai" | "ai_synthesised" | "none";
  scraped:  boolean;        // false when AI-synthesised
  query:    string;
}

const TIMEOUT_MS = 8000; // slightly under Vercel's per-fetch budget

// True when a real search API key exists — used to skip DDG scraping when
// a proper provider is available (DDG has a 9 s timeout, fragile HTML
// parsing, and frequently-broken/low-quality results — it only runs when
// Tavily/Brave/Serper are all unavailable).
// eslint-disable-next-line @typescript-eslint/no-unused-vars
function hasSearchApiKey(): boolean {
  return Boolean(
    process.env.BRAVE_SEARCH_API_KEY ||
    process.env.TAVILY_API_KEY       ||
    process.env.SERPER_API_KEY,
  );
}

function signal() { return AbortSignal.timeout(TIMEOUT_MS); }

// ── 1. Brave Search API ───────────────────────────────────────────────────────

async function searchBrave(
  query: string,
  type: "web" | "discussions" | "news" = "web",
  count = 10,
  scope?: QuickBreakScope,
): Promise<SearchResponse | null> {
  const key = process.env.BRAVE_SEARCH_API_KEY;
  if (!key) return null;

  const endpoint = type === "discussions"
    ? "https://api.search.brave.com/res/v1/web/search"   // use web + filter for discussions
    : type === "news"
      ? "https://api.search.brave.com/res/v1/news/search"
      : "https://api.search.brave.com/res/v1/web/search";

  const params = new URLSearchParams({ q: query, count: String(count) });
  if (type === "discussions") params.set("result_filter", "discussions");

  const res = await quickBudgetFetch(`${endpoint}?${params}`, {
    headers: {
      "Accept":              "application/json",
      "Accept-Encoding":     "gzip",
      "X-Subscription-Token": key,
    },
    signal: signal(),
  }, scope);

  if (res.status === 429 || res.status === 401 || res.status === 403) return null;
  if (!res.ok) return null;

  const data = await res.json() as {
    web?: { results?: Array<{ title: string; url: string; description: string; page_age?: string }> };
    results?: Array<{ title: string; url: string; description: string; age?: string }>;
    discussions?: { results?: Array<{ title: string; url: string; description: string }> };
  };

  const rawResults =
    (type === "discussions" ? data.discussions?.results : null) ??
    data.web?.results ??
    data.results ??
    [];

  const results: SearchResult[] = rawResults
    .filter(r => r.title && r.url)
    .slice(0, count)
    .map(r => ({
      title:       r.title,
      url:         r.url,
      snippet:     r.description ?? "",
      age:         (r as { page_age?: string; age?: string }).page_age ?? (r as { age?: string }).age,
      source_type: type === "discussions" ? "discussion" : type === "news" ? "news" : "web",
    }));

  if (results.length === 0) return null;
  return { results, provider: "brave", scraped: true, query };
}

// ── 2. Tavily ─────────────────────────────────────────────────────────────────

async function searchTavily(
  query: string,
  searchDepth: "basic" | "advanced" = "basic",
  maxResults = 8,
  scope?: QuickBreakScope,
): Promise<SearchResponse | null> {
  const key = process.env.TAVILY_API_KEY;
  if (!key) return null;

  const res = await quickBudgetFetch("https://api.tavily.com/search", {
    method:  "POST",
    headers: { "Content-Type": "application/json", "Authorization": `Bearer ${key}` },
    body: JSON.stringify({
      query,
      search_depth:        searchDepth,
      max_results:         maxResults,
      include_answer:      false,
      include_raw_content: false,
    }),
    signal: signal(),
  }, scope);

  if (res.status === 429 || res.status === 401 || res.status === 403) return null;
  if (!res.ok) return null;

  const data = await res.json() as {
    results?: Array<{ title: string; url: string; content: string; published_date?: string }>;
  };

  const results: SearchResult[] = (data.results ?? [])
    .filter(r => r.title && r.url)
    .slice(0, maxResults)
    .map(r => ({
      title:       r.title,
      url:         r.url,
      snippet:     r.content?.slice(0, 300) ?? "",
      age:         r.published_date,
      source_type: "web",
    }));

  if (results.length === 0) return null;
  return { results, provider: "tavily", scraped: true, query };
}

// ── 3. DDG lite scrape ────────────────────────────────────────────────────────

async function searchDDG(query: string,
  scope?: QuickBreakScope,
): Promise<SearchResponse | null> {
  const encoded = encodeURIComponent(query);
  const res = await quickBudgetFetch(`https://lite.duckduckgo.com/lite/?q=${encoded}`, {
    headers: { "User-Agent": "Mozilla/5.0", "Accept-Language": "en-US,en;q=0.9" },
    signal: signal(),
  }, scope);
  if (!res.ok) return null;

  const html = await res.text();
  if (!html.includes("result-link") && !html.includes("uddg=")) return null;

  const linkMatches   = [...html.matchAll(/class="result-link"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)];
  const snippetMatches = [...html.matchAll(/class="result-snippet"[^>]*>([\s\S]*?)<\/td>/gi)];

  const results: SearchResult[] = [];
  for (let i = 0; i < Math.min(linkMatches.length, 8); i++) {
    const href = linkMatches[i]?.[1] ?? "";
    const rawTitle = (linkMatches[i]?.[2] ?? "").replace(/<[^>]+>/g, "").trim();
    const rawSnippet = (snippetMatches[i]?.[1] ?? "").replace(/<[^>]+>/g, "").trim();
    let url = href;
    if (href.includes("uddg=")) {
      const match = href.match(/uddg=([^&]+)/);
      if (match?.[1]) url = decodeURIComponent(match[1]);
    }
    if (!url.startsWith("http") || !rawTitle) continue;
    results.push({ title: rawTitle, url, snippet: rawSnippet, source_type: "web" });
  }

  if (results.length === 0) return null;
  return { results, provider: "ddg", scraped: true, query };
}

// ── 4. Serper (Google) ────────────────────────────────────────────────────────

async function searchSerper(
  query: string,
  type: "search" | "news" = "search",
  num = 10,
  scope?: QuickBreakScope,
): Promise<SearchResponse | null> {
  const key = process.env.SERPER_API_KEY;
  if (!key) return null;

  const res = await quickBudgetFetch(`https://google.serper.dev/${type}`, {
    method:  "POST",
    headers: { "Content-Type": "application/json", "X-API-KEY": key },
    body:    JSON.stringify({ q: query, num }),
    signal:  signal(),
  }, scope);

  if (res.status === 429 || res.status === 401 || res.status === 403) return null;
  if (!res.ok) return null;

  const data = await res.json() as {
    organic?: Array<{ title: string; link: string; snippet: string; date?: string }>;
    news?:    Array<{ title: string; link: string; snippet: string; date?: string }>;
  };

  const raw = type === "news" ? (data.news ?? []) : (data.organic ?? []);
  const results: SearchResult[] = raw
    .filter(r => r.title && r.link)
    .slice(0, num)
    .map(r => ({
      title:       r.title,
      url:         r.link,
      snippet:     r.snippet ?? "",
      age:         r.date,
      source_type: type === "news" ? "news" : "web",
    }));

  if (results.length === 0) return null;
  return { results, provider: "serper", scraped: true, query };
}

// ── 5. AI synthesis fallback ──────────────────────────────────────────────────

async function synthesiseWithAI(query: string): Promise<SearchResponse> {
  try {
    const { callModelJSON, hasAIProvider } = await import("@/lib/ai-providers");
    if (!hasAIProvider()) return { results: [], provider: "none", scraped: false, query };

    interface AIResult {
      results?: Array<{ title: string; url: string; snippet: string }>;
    }

    const data = await callModelJSON<AIResult>(
      [{
        role: "system",
        content: `You are a market research assistant. Given a search query, list up to 6 real, known companies, products, communities, or resources that are relevant. Include real URLs where you are confident they exist. Return ONLY valid JSON: { "results": [{ "title": string, "url": string, "snippet": string }] }. Never invent URLs — use well-known domains only.`,
      }, {
        role: "user",
        content: `Search query: ${query.slice(0, 400)}`,
      }],
      { maxTokens: 600 },
    );

    const results: SearchResult[] = (data?.results ?? [])
      .filter(r => r.title && r.url)
      .slice(0, 6)
      .map(r => ({ ...r, source_type: "web" as const }));

    return { results, provider: "ai_synthesised", scraped: false, query };
  } catch {
    return { results: [], provider: "none", scraped: false, query };
  }
}

// ── 4. OpenAI web search (paid fallback) ──────────────────────────────────────

let openaiDay = ""; let openaiCalls = 0;
/** Daily cap on paid OpenAI searches (OPENAI_SEARCH_DAILY, default 300; 0 or OPENAI_SEARCH=off disables). Counted per server instance, so it is a guard, not an exact meter. */
export function openaiSearchAllowed(env: Record<string, string | undefined> = process.env, now = new Date()): boolean {
  // Paid search has separate tool-call pricing and must not outspend the text ledger.
  // A configured text budget keeps paid search off; free research providers remain.
  if (monthlyBudgetCents(env) > 0 || !env.OPENAI_SEARCH_API_KEY || env.OPENAI_SEARCH_API_KEY === env.OPENAI_API_KEY || (env.OPENAI_SEARCH ?? "off").toLowerCase() !== "on") return false;
  const cap = Number(env.OPENAI_SEARCH_DAILY ?? 300);
  if (!(cap > 0)) return false;
  const day = now.toISOString().slice(0, 10);
  if (day !== openaiDay) { openaiDay = day; openaiCalls = 0; }
  if (openaiCalls >= cap) return false;
  openaiCalls++;
  return true;
}

/** Only the sources the answer cites count as results, as bare links marked unread. The written answer is never used as evidence or quoted. */
export function parseOpenAISearch(data: unknown, query: string, max: number): SearchResponse | null {
  const out = (data as { output?: Array<{ type?: string; content?: Array<{ text?: string; annotations?: Array<{ type?: string; url?: string; title?: string; start_index?: number; end_index?: number }> }> }> })?.output ?? [];
  const seen = new Set<string>();
  const results: SearchResult[] = [];
  for (const item of out) {
    if (item.type !== "message") continue;
    for (const c of item.content ?? []) {
      for (const a of c.annotations ?? []) {
        if (a.type !== "url_citation" || !a.url || !/^https?:\/\//.test(a.url)) continue;
        let url = a.url;
        try { const u = new URL(url); u.searchParams.delete("utm_source"); url = u.toString(); } catch { continue; }
        if (seen.has(url)) continue;
        seen.add(url);
        // The model's wording about the page is a paraphrase, not the page, so no snippet is kept: downstream code must read the page itself.
        results.push({ title: (a.title || new URL(url).hostname).slice(0, 160), url, snippet: "", source_type: "web", unread: true });
        if (results.length >= max) return { results, provider: "openai", scraped: true, query };
      }
    }
  }
  return results.length ? { results, provider: "openai", scraped: true, query } : null;
}

async function searchOpenAI(query: string, maxResults = 8): Promise<SearchResponse | null> {
  if (!openaiSearchAllowed()) return null;
  const res = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.OPENAI_SEARCH_API_KEY}` },
    body: JSON.stringify({
      model: process.env.OPENAI_SEARCH_MODEL || "gpt-4o-mini",
      tools: [{ type: "web_search" }],
      tool_choice: "required",
      max_output_tokens: 700,
      input: `Search the web for: ${query}\nList up to ${maxResults} different relevant pages, one short factual line each, citing the page for each line. Do not invent pages.`,
    }),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) return null;
  return parseOpenAISearch(await res.json(), query, maxResults);
}

// ── Waterfall orchestrators ───────────────────────────────────────────────────

/**
 * Run EVERY configured provider in parallel and merge (consensus-boosted,
 * deduped, per-domain capped). DDG always runs as a fallback when the keyed
 * providers all came back empty (it used to be skipped whenever any key was
 * set, so a quota-exhausted key meant zero results). One retry on throw.
 */
async function runProviders(
  kind: string, query: string, limit: number,
  attempts: Array<() => Promise<SearchResponse | null>>,
  ddg: () => Promise<SearchResponse | null>,
  paid?: () => Promise<SearchResponse | null>,
  scope?: QuickBreakScope,
): Promise<SearchResponse | null> {
  quickBreakSignal(scope);
  const ck = `${kind}:${query}:${limit}`;
  const hit = cacheGet<SearchResponse>(ck, 10 * 60 * 1000);
  if (hit) return hit;
  const attempt = async (fn: () => Promise<SearchResponse | null>) => {
    quickBreakSignal(scope);
    return fn();
  };
  const safe = (fn: () => Promise<SearchResponse | null>) => attempt(fn).catch(() => attempt(fn).catch(() => null));
  const settled = await Promise.all(attempts.map(safe));
  let ok = settled.filter((r): r is SearchResponse => Boolean(r && r.results.length));
  quickBreakSignal(scope);
  // Paid fallback: only when the keyed providers returned nothing (for example Tavily is out of quota).
  if (!ok.length && paid) { const o = await paid().catch(() => null); if (o?.results.length) ok = [o]; }
  quickBreakSignal(scope);
  if (!ok.length) { const d = await safe(ddg); if (d?.results.length) ok = [d]; }
  quickBreakSignal(scope);
  if (!ok.length) return null;
  const merged: SearchResponse = {
    results: mergeResults(ok.map((r) => r.results), query, limit),
    provider: ok[0].provider, scraped: true, query,
  };
  if (merged.results.length) cacheSet(ck, merged);
  return merged.results.length ? merged : null;
}

/**
 * webSearch — general web search.
 * Priority: Tavily → Brave → Serper → OpenAI web search (paid, capped, only if those return nothing) → DDG → AI synthesis
 */
export async function webSearch(query: string, count = 10, options: { sourcesOnly?: boolean; scope?: QuickBreakScope } = {}): Promise<SearchResponse> {
  const { scope } = options;
  const r = await runProviders(options.sourcesOnly ? "web-sources" : "web", query, count, [
    () => searchTavily(query, "basic", count, scope),
    () => searchBrave(query, "web", count, scope),
    () => searchSerper(query, "search", count, scope),
  ], () => searchDDG(query, scope), options.sourcesOnly ? undefined : () => searchOpenAI(query, count), scope);
  quickBreakSignal(scope);
  if (options.sourcesOnly) return r ?? { results: [], provider: "none", scraped: false, query };
  return r ?? synthesiseWithAI(query);
}

/**
 * discussionSearch — surfaces Reddit/HN/forum posts about a problem.
 * Priority: Tavily → Brave discussions → Serper (reddit:) → DDG (reddit:, last resort) → AI synthesis
 * Critical for Validation Agent — this is where real user pain signals live.
 */
export async function discussionSearch(query: string, count = 10): Promise<SearchResponse> {
  const redditQuery = `${query} site:reddit.com OR site:news.ycombinator.com`;
  const r = await runProviders("disc", query, count, [
    () => searchTavily(`${query} reddit forum community discussion`, "basic", count),
    () => searchBrave(query, "discussions", count),
    () => searchSerper(redditQuery, "search", count),
  ], () => searchDDG(redditQuery), () => searchOpenAI(`${query} discussions on reddit or forums`, count));
  return r ?? synthesiseWithAI(`${query} user pain points community complaints`);
}

/**
 * newsSearch — recent news and competitor launches.
 * Priority: Tavily → Brave news → Serper news → DDG (last resort) → AI synthesis
 */
export async function newsSearch(query: string, count = 8): Promise<SearchResponse> {
  const r = await runProviders("news", query, count, [
    () => searchTavily(`${query} news`, "basic", count),
    () => searchBrave(query, "news", count),
    () => searchSerper(query, "news", count),
  ], () => searchDDG(`${query} news`));
  return r ?? synthesiseWithAI(`${query} recent developments news`);
}

/**
 * competitorSearch — finds competitors, ProductHunt listings, and market alternatives.
 * Runs two parallel queries (direct + broad) and deduplicates.
 */
export async function competitorSearch(
  startupTitle: string,
  problem: string,
): Promise<SearchResponse> {
  const directQuery  = `${startupTitle} ${problem} competitors alternatives site:producthunt.com OR site:crunchbase.com`;
  const broadQuery   = `${problem} startup tool software best alternatives`;

  const [direct, broad] = await Promise.allSettled([
    webSearch(directQuery, 8),
    webSearch(broadQuery, 8),
  ]);

  const directResults  = direct.status  === "fulfilled" ? direct.value.results  : [];
  const broadResults   = broad.status   === "fulfilled" ? broad.value.results   : [];
  const provider       = direct.status  === "fulfilled" ? direct.value.provider : "none";

  // Deduplicate by URL
  const seen = new Set<string>();
  const merged: SearchResult[] = [];
  for (const r of [...directResults, ...broadResults]) {
    const key = r.url.replace(/^https?:\/\/(www\.)?/, "").split("/")[0];
    if (!seen.has(key)) { seen.add(key); merged.push(r); }
  }

  return {
    results:  merged.slice(0, 12),
    provider,
    scraped:  provider !== "ai_synthesised" && provider !== "none",
    query:    directQuery,
  };
}
