// @vitest-environment node
import React from "react";
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { writeFileSync, mkdirSync } from "fs";
import { EvidenceCardView } from "@/components/discover/EvidenceCardView";
import { EXAMPLES } from "@/lib/discovery/examples";

const html = (ex: (typeof EXAMPLES)[number]) => renderToStaticMarkup(<EvidenceCardView title={ex.title} label={ex.label} route={ex.route} claims={ex.claims} caveats={ex.caveats} now={new Date("2026-12-04T00:00:00Z")} />);

describe("evidence card view", () => {
  it.each(EXAMPLES.map((e) => [e.id, e] as const))("%s: labelled, sourced, honest about gaps, no score", (_id, ex) => {
    const out = html(ex);
    expect(out).toContain("Not a live finding and not evidence of demand");
    for (const c of ex.claims) expect(out).toContain(`href="${c.sourceUrl.replace(/&/g, "&amp;")}"`);
    expect(out).toContain("What is missing");
    expect(out).toContain("The one unknown that would change the decision");
    expect(out).not.toMatch(/global|worldwide|validation score|market size|\d+% would pay/i);
    expect(out).toMatch(/Publication date unknown|Published \d{4}-\d{2}-\d{2}/);
  });
  it("shows the no-evidence state without inventing anything", () => {
    const ex = EXAMPLES[0];
    const out = renderToStaticMarkup(<EvidenceCardView title="x" route={ex.route} claims={[]} />);
    expect(out).toContain("No source yet");
    expect(out).toContain("Hold for now");
  });
  it("writes a static page for the mobile screenshot", () => {
    const dir = process.env.DISCOVERY_PREVIEW_DIR;
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    const css = ":root{--bm-bg:#0f0f10;--bm-bg2:#17171a;--bm-bg3:#202024;--bm-text:#f3f1ea;--bm-text2:#c9c6bc;--bm-text3:#9a978d;--bm-border:#2e2e33;--bm-accent:#E8C547}body{margin:0;background:var(--bm-bg);font-family:system-ui,sans-serif}";
    writeFileSync(`${dir}/preview.html`, `<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><style>${css}</style><main style="padding:16px;display:grid;gap:16px">${EXAMPLES.map(html).join("")}</main>`);
  });
});
