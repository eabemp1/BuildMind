import { callModelJSON } from "@/lib/ai-providers";
import { fetchReadable } from "@/lib/webResearch";
import { tavilyBasicSearch } from "./tavily";
import type { ResearchDeps, Source } from "./research";

const MAX_SOURCES = 6;
const DEEP_READS = 2;
const keyOf = (u: string) => u.replace(/^https?:\/\/(www\.)?/, "").replace(/[?#].*$/, "").replace(/\/$/, "");

/**
 * One Tavily Basic search (the first query only), then the best hits are opened as pages. A provider failure throws
 * SearchUnavailable; it is never turned into "no results". The caller has already reserved this search's slot.
 */
export const realDeps: ResearchDeps = {
  gather: async (queries) => {
    if (!queries[0]) return [];
    const hits = await tavilyBasicSearch(queries[0]);
    const seen = new Set<string>();
    const sources: Source[] = [];
    for (const h of hits) {
      const k = keyOf(h.url);
      if (seen.has(k) || sources.length >= MAX_SOURCES) continue;
      seen.add(k);
      sources.push({ n: sources.length + 1, title: h.title, url: h.url, text: h.snippet, age: h.age, opened: false });
    }
    // `opened` becomes true only when the page itself was fetched and read; otherwise `text` stays the search snippet.
    const toRead = sources.slice(0, DEEP_READS);
    const pages = await Promise.all(toRead.map((s) => fetchReadable(s.url, { timeoutMs: 4500, maxChars: 3000 })));
    pages.forEach((pg, i) => { if (pg && pg.text.length > toRead[i].text.length) { toRead[i].text = pg.text; toRead[i].opened = true; } });
    return sources;
  },
  extract: (prompt) => callModelJSON([{ role: "user", content: prompt }], { temperature: 0, maxTokens: 1800 } as never),
};
