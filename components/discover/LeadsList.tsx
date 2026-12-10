import type { Hypothesis, Lead } from "@/lib/discovery/research";

const WHY: Record<Hypothesis["reason"], string> = {
  wider_population: "The page says less",
  number_not_in_source: "The page gives no such number",
  conclusion_not_in_source: "The page does not reach that conclusion",
  contradicts_source: "The page says the opposite",
  buyer_group_differs: "The page is about a different group of people",
  product_or_behavior_differs: "The page is about a different product or behavior",
  place_not_supported: "The page is about a different place",
  date_not_supported: "The page gives a different date",
  action_product_not_linked: "The page does not link that action to that product in one statement",
};
/** What was actually read, and the search results whose pages were not opened. Those are leads to check yourself, not evidence. */
export function SourcesNote({ sourcesRead, leads, hypotheses = [] }: { sourcesRead: number; leads: Lead[]; hypotheses?: Hypothesis[] }) {
  return (
    <section style={{ marginTop: 18 }} aria-label="Sources">
      <p style={{ margin: 0, fontSize: 13, color: "var(--bm-text2)" }}>
        <strong>Pages opened and read: {sourcesRead}.</strong>{" "}
        {sourcesRead === 1 ? "Findings above rest on that page only." : "Findings above rest on these pages only."}
      </p>
      {hypotheses.length > 0 && (
        <>
          <h3 style={{ margin: "12px 0 0", fontSize: 14, fontWeight: 600, color: "var(--bm-text)" }}>Hypotheses to test: not evidence</h3>
          <p style={{ margin: "4px 0 0", fontSize: 12, color: "var(--bm-text3)" }}>The page does not say this: it said something narrower, or the opposite. These are interpretations, not evidence, and do not count toward the recommendation.</p>
          <ul style={{ margin: "6px 0 0", paddingLeft: 18, fontSize: 13, lineHeight: 1.5, color: "var(--bm-text2)" }}>
            {hypotheses.map((h, i) => (
              <li key={`${h.sourceUrl}-${i}`}>{h.text}<span style={{ display: "block", color: "var(--bm-text3)" }}>{`${WHY[h.reason]}: \u201C${h.quote}\u201D`}</span></li>
            ))}
          </ul>
        </>
      )}
      {leads.length > 0 && (
        <>
          <h3 style={{ margin: "12px 0 0", fontSize: 14, fontWeight: 600, color: "var(--bm-text)" }}>Unverified leads: pages we could not open</h3>
          <p style={{ margin: "4px 0 0", fontSize: 12, color: "var(--bm-text3)" }}>Only the search result text was seen. These do not count as sources, support no finding above and did not change the recommendation.</p>
          <ul style={{ margin: "6px 0 0", paddingLeft: 18, fontSize: 13, lineHeight: 1.5, color: "var(--bm-text2)" }}>
            {leads.map((l) => (
              <li key={l.url}>
                <a href={l.url} target="_blank" rel="noopener noreferrer" style={{ color: "inherit" }}>{l.title || l.host}</a> ({l.host}). Not verified.
                {l.snippet && <span style={{ display: "block", color: "var(--bm-text3)" }}>{`\u201C${l.snippet}\u201D`}</span>}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
