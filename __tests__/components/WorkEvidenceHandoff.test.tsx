import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import EvidenceDraftView from "@/components/work/EvidenceDraftView";

describe("private evidence draft Work view", () => {
  it("shows the saved text with its evidence scope and no generation, sending or outcome control", () => {
    const html = renderToStaticMarkup(createElement(EvidenceDraftView, {
      title: "Test from experiment evidence",
      text: "Action: Ask one shop.\n\nWhat to record: Did they agree?",
      evidence: { status: "founder_report", sourceDate: "2026-12-02" },
      onBack: () => {},
    }));
    expect(html).toContain("Ask one shop.");
    expect(html).toContain("Founder report");
    expect(html).toContain("2026-12-02");
    expect(html).toContain("Nothing was sent");
    expect(html).not.toMatch(/Redo|Mark sent|Mark used|Publish|Refine/);
  });
});
