import type { Lead } from "@/lib/discovery/research";

/** What was actually read, and the search results whose pages were not opened. Those are leads to check yourself, not evidence. */
export function SourcesNote({ sourcesRead, leads }: { sourcesRead: number; leads: Lead[] }) {
  return (
    <section style={{ marginTop: 18 }} aria-label="Sources">
      <p style={{ margin: 0, fontSize: 13, color: "var(--bm-text2)" }}>
        <strong>Pages opened and read: {sourcesRead}.</strong>{" "}
        {sourcesRead === 1 ? "Findings above rest on that page only." : "Findings above rest on these pages only."}
      </p>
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
