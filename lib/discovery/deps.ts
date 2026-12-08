import { callModelJSON } from "@/lib/ai-providers";
import { gatherResearch } from "@/lib/webResearch";
import type { ResearchDeps } from "./research";

export const realDeps: ResearchDeps = {
  gather: async (queries) => {
    const r = await gatherResearch({ needsWeb: true, queries, urls: [] }, { maxSources: 6, deepReads: 2 });
    // `read` is true only when the page was fetched; otherwise `text` is just the search snippet.
    return r.sources.map((s) => ({ n: s.n, title: s.title, url: s.url, text: s.text, age: s.age, opened: s.read === true }));
  },
  extract: (prompt) => callModelJSON([{ role: "user", content: prompt }], { temperature: 0, maxTokens: 1800 } as never),
};

