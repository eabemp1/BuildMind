/**
 * lib/discovery/tavily.ts: the one live search Discovery makes, on Tavily Basic only.
 * No retry and no other provider: if Tavily fails, the search failed (SearchUnavailable). A successful search with no results
 * returns [] and is a different thing: only that case may say "No readable sources found".
 * The caller must hold a reserved slot (searchCap.ts) before calling this.
 */
export class SearchUnavailable extends Error {
  constructor(public reason: "no_key" | "timeout" | "provider") { super(`search unavailable: ${reason}`); }
}
export interface TavilyHit { title: string; url: string; snippet: string; age?: string }
export const TAVILY_TIMEOUT_MS = 8000;
/** Checked before anything is spent: with no key there is no search, so no slot and no allowance are used. */
export const tavilyConfigured = () => Boolean(process.env.TAVILY_API_KEY);

export async function tavilyBasicSearch(query: string, fetchImpl: typeof fetch = fetch): Promise<TavilyHit[]> {
  const key = process.env.TAVILY_API_KEY;
  if (!key) throw new SearchUnavailable("no_key");
  let res: Response;
  try {
    res = await fetchImpl("https://api.tavily.com/search", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({ query, search_depth: "basic", max_results: 6, include_answer: false, include_raw_content: false }),
      signal: AbortSignal.timeout(TAVILY_TIMEOUT_MS),
    });
  } catch (e) {
    throw new SearchUnavailable((e as Error)?.name === "TimeoutError" || (e as Error)?.name === "AbortError" ? "timeout" : "provider");
  }
  if (!res.ok) throw new SearchUnavailable("provider");
  let data: { results?: Array<{ title?: string; url?: string; content?: string; published_date?: string }> };
  try { data = await res.json(); } catch { throw new SearchUnavailable("provider"); }
  if (!data || !Array.isArray(data.results)) throw new SearchUnavailable("provider");
  return data.results.filter((r) => r.title && r.url).slice(0, 6).map((r) => ({ title: String(r.title), url: String(r.url), snippet: (r.content ?? "").slice(0, 300), age: r.published_date }));
}
