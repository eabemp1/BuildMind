/**
 * lib/break/claimLinks.ts — the links a claim row can show. Pure.
 * A claim labelled "Evidence" used to name a search tool or a product with nothing to open. Now the row shows
 * a URL written in its source text, or the page of a competitor it names; if there is none it says so.
 */
export interface LinkSource { name: string; url?: string | null }
export interface ClaimLink { url: string; label: string }

const URL_RE = /https?:\/\/[^\s)\]>"']+/gi;
const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return u; } };

export function claimLinks(claim: string, source: string, competitors: LinkSource[] = []): ClaimLink[] {
  const out: ClaimLink[] = [];
  const add = (url: string, label?: string) => {
    const clean = url.replace(/[.,;:]+$/, "");
    if (!/^https?:\/\//i.test(clean) || out.some((x) => x.url === clean)) return;
    out.push({ url: clean, label: label ?? host(clean) });
  };
  for (const m of `${source} ${claim}`.matchAll(URL_RE)) add(m[0]);
  const text = `${claim} ${source}`.toLowerCase();
  for (const c of competitors) {
    if (c.url && c.name.trim().length >= 3 && text.includes(c.name.trim().toLowerCase())) add(c.url, `${c.name} (${host(c.url)})`);
  }
  return out.slice(0, 4);
}
