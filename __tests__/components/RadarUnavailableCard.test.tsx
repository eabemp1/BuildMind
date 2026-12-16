// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import RadarItemCard from "@/components/radar/RadarItemCard";
import type { RadarView } from "@/lib/radar/store";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as unknown as { React: typeof React }).React = React;

it.each([
  { scenario: "closed", deadline: "2099-01-01T00:00:00Z", sourceText: "Applications are closed." },
  { scenario: "elapsed (an apparently open application page)", deadline: "2001-01-01T00:00:00Z", sourceText: "Applications are open. Apply now." },
])("renders $scenario discoveries as history without action buttons, retaining the source link", async ({ deadline, sourceText }) => {
  const host = document.createElement("div"), root = createRoot(host);
  const item = {
    id: "closed", type: "program", kind: "grant", kind_confirmed: true, source: "discovered", status: "new",
    title: "Closed seed grant", url: "https://example.com/grant", deadline_at: deadline,
    source_text: sourceText, fit: { band: "skip", score: 0, reasons: [], cautions: [] }, ics: "old",
    prep: { why_it_fits: "", questions: [], intro: "Old ready-to-send draft", ask: "" },
  } as unknown as RadarView;
  try {
    await act(async () => root.render(<RadarItemCard item={item} />));
    expect(host.querySelector('a[href="https://example.com/grant"]')?.textContent).toBe("View source");
    expect(host.textContent).not.toMatch(/Open application|Mark applied|Redo prep|Prepare|Google Calendar|\.ics file|Old ready-to-send draft/);
    expect(host.textContent).toContain("Not for me");
    await act(async () => root.render(<RadarItemCard key="manual" item={{ ...item, source: "manual" }} />));
    expect(host.textContent).toMatch(/Open application/);
    expect(host.textContent).toMatch(/Redo prep/);
  } finally { await act(async () => root.unmount()); }
});
