// @vitest-environment jsdom
import React from "react";
import { describe, it, expect } from "vitest";
import { createRoot } from "react-dom/client";
import { act } from "react";
import { SourcesNote } from "@/components/discover/LeadsList";
(globalThis as unknown as { React: typeof React }).React = React;
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function html(el: React.ReactElement) {
  const host = document.createElement("div");
  const root = createRoot(host);
  act(() => root.render(el));
  const out = host.textContent ?? "";
  act(() => root.unmount());
  return out;
}

describe("SourcesNote", () => {
  it("counts only opened pages and labels unopened snippets as unverified leads", () => {
    const t = html(<SourcesNote sourcesRead={1} leads={[{ title: "Dry cleaner hours survey", url: "https://beta.example.net/hours", host: "beta.example.net", snippet: "Dry cleaners close early." }]} />);
    expect(t).toMatch(/Pages opened and read: 1/);
    expect(t).toMatch(/Unverified leads/);
    expect(t).toMatch(/Not verified/);
    expect(t).toMatch(/Dry cleaner hours survey/);
  });
  it("shows no leads section when every page opened", () => {
    expect(html(<SourcesNote sourcesRead={2} leads={[]} />)).not.toMatch(/Unverified leads/);
  });
});
