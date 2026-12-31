// @vitest-environment jsdom
import React, { act } from "react";
import { renderToString } from "react-dom/server";
import { RisksGapsCard } from "@/app/today/components/RisksGapsCard";
import { WhatChangedCard } from "@/app/today/components/WhatChangedCard";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { FounderBrief, summarizeFounderBrief } from "@/app/today/components/FounderBrief";
import type { Signal, TodayIntelligenceSummary } from "@/app/today/components/IntelligencePanel";

const risk = (severity: Signal["severity"], title: string): Signal => ({
  type: "fixture", severity, title, confidence: 0.8, summary: title, recommended_response: "Test the hypothesis",
});
const intelligence = (changes: string[], signals: Signal[] = []): TodayIntelligenceSummary => ({
  generated_at: "2026-12-31", current_goal: null, top_signals: signals, what_changed: changes,
  founder_model: { strengths: [], avoidance_patterns: [], operating_windows: [], confidence: 0 },
  strategy: { stated_priorities: [], observed_priorities: [], contradictions: [] },
  decision: { top_candidate: null },
});

describe("Founder Brief uses real current signals", () => {
  it("does not invent progress or a positive signal when no intelligence has loaded", () => {
    expect(summarizeFounderBrief({})).toBeNull();
    expect(summarizeFounderBrief({ project: "Shop", stage: "Validation" })).toEqual({
      project: "Shop", stage: "Validation", headline: null, secondary: null,
    });
    expect(summarizeFounderBrief({ intelligence: intelligence([]) })).toBeNull();
  });
  it("names critical risks first, with the existing reported change count and no low-severity noise", () => {
    const summary = summarizeFounderBrief({
      project: "Shop", stage: "Validation", intelligence: intelligence(["Interview recorded"], [
        risk("low", "Small note"), risk("high", "High concern"), risk("critical", "Customer commitment failed"),
      ]),
    });
    expect(summary?.headline).toEqual({ label: "Critical risk", text: "Customer commitment failed", urgent: true });
    expect(summary?.secondary).toBe("1 reported change · 2 risk signals");
  });
  it("retains honest context labels for a separately surfaced critical risk and an unspecified change window", () => {
    expect(renderToString(<RisksGapsCard signals={[]} criticalShown />)).toContain("Review the critical risk above");
    expect(renderToString(<RisksGapsCard signals={[]} />)).toContain("reported in this brief");
    expect(renderToString(<RisksGapsCard signals={[risk("critical","Second critical risk")]} criticalShown />)).toContain("Second critical risk");
    const html = renderToString(<WhatChangedCard items={["Interview note"]} />);
    expect(html).toContain("What changed recently");
    expect(html).not.toContain("since yesterday");
  });
  it("surfaces a real change without implying a paying customer or task completion", () => {
    const summary = summarizeFounderBrief({ intelligence: intelligence(["   Reply received ", " ", "Quoted price"]) });
    expect(summary?.headline).toEqual({ label: "What changed", text: "Reply received", urgent: false });
    expect(summary?.secondary).toBe("2 reported changes");
  });
});

describe("Founder Brief disclosure", () => {
  let mount: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    mount = document.createElement("div");
    document.body.append(mount);
    root = createRoot(mount);
    Element.prototype.scrollIntoView = vi.fn();
  });
  afterEach(() => {
    act(() => root.unmount());
    mount.remove();
  });
  it("has one copy of existing detail controls, opens after check-in, restores mobile focus, preserves state", () => {
    const summary = summarizeFounderBrief({ project:"Shop", stage:"Validation", intelligence: intelligence(["Reply received"]) })!;
    function Details() {
      const [count,setCount] = React.useState(0);
      return <button onClick={() => setCount(v => v + 1)}>Swap demo: {count}</button>;
    }
    act(() => root.render(<FounderBrief summary={summary} task={<><h1>Exact task</h1><button id="checkin">Check in</button></>} details={<Details/>} />));
    const mobile = mount.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
    expect(mobile.textContent).toContain("Reply received");
    const id = mobile.getAttribute("aria-controls")!;
    const region = document.getElementById(id)!;
    expect(region.hidden).toBe(true);
    expect(mount.querySelector("#checkin")!.compareDocumentPosition(region) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(mount.querySelectorAll(`[id="${id}"]`)).toHaveLength(1);
    act(() => mobile.click());
    expect(region.hidden).toBe(false);
    expect(mobile.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement?.textContent).toBe("Founder brief details");
    const detail = Array.from(region.querySelectorAll("button")).find(b => b.textContent?.startsWith("Swap demo"))!;
    act(() => detail.click());
    const close = Array.from(region.querySelectorAll("button")).find(b => b.textContent?.includes("Close"))!;
    act(() => close.click());
    expect(region.hidden).toBe(true);
    expect(document.activeElement).toBe(mobile);
    act(() => mobile.click());
    expect(detail.textContent).toBe("Swap demo: 1");
  });

  it("does not remount the task or discard input when optional context arrives", () => {
    function Task() {
      const [count, setCount] = React.useState(0);
      return <button id="task" onClick={() => setCount(v => v + 1)}>Focus: {count}</button>;
    }
    act(() => root.render(<FounderBrief summary={null} task={<Task />} details={<p>Existing context</p>} />));
    const task = mount.querySelector<HTMLButtonElement>("#task")!;
    act(() => task.click());
    act(() => root.render(<FounderBrief summary={summarizeFounderBrief({ project:"Shop" })} task={<Task />} details={<p>Existing context</p>} />));
    expect(mount.querySelector("#task")).toBe(task);
    expect(task.textContent).toBe("Focus: 1");
  });

  it("keeps the task and context accessible without a summary", () => {
    act(() => root.render(<FounderBrief summary={null} task={<h1>Exact task</h1>} details={<p>Existing context</p>} />));
    expect(mount.querySelector("h1")?.textContent).toBe("Exact task");
    expect(mount.textContent).toContain("Existing context");
    expect(mount.querySelector("button")).toBeNull();
  });
});

describe("Today integration and responsive intent", () => {
  const page = readFileSync("app/today/page.tsx", "utf8");
  const css = readFileSync("app/today/components/FounderBrief.module.css", "utf8");
  it("preserves the real task/check-in and original context functions after the main task", () => {
    const checkin = page.indexOf('id="checkin"');
    for (const card of ["<RiskInterrupt", "<ContextAlignmentCard", "<GhostGoalBanner", "<ReckoningPill", "<WhatChangedCard", "<IntelligencePanel", "<RisksGapsCard"]) {
      expect(page.indexOf(card)).toBeGreaterThan(checkin);
      expect(page.split(card)).toHaveLength(2);
    }
    expect(page).toContain('onSwap={swapStatus === "pending" ? undefined : handleSwapAlternative}');
    expect(page).toContain("signal !== criticalSignal");
    expect(page).toContain("criticalShown={Boolean(criticalSignal)}");
    expect(page).toContain("stageNudge");
    expect(page).toContain("transitionEligible");
    expect(page.indexOf('aria-label="Daily context"')).toBeGreaterThan(checkin);
  });
  it("sets a bounded two-line strip and side-by-side layout only at a wide content width", () => {
    expect(css).toContain('grid-template-areas: "strip" "task" "brief"');
    expect(css).toContain('grid-template-areas: "task brief"');
    expect(css).toContain("@container (min-width: 950px)");
    expect(css).toContain("minmax(0, 1fr)");
    expect(css).toContain("white-space: nowrap");
    expect(css).toContain("text-overflow: ellipsis");
  });
});
