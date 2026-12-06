// @vitest-environment jsdom
/**
 * Proves the browser test's synthetic evidence works with the real Discover screen and the real route inference: the same buyer and place the
 * browser test types lead to "Prepare this check" and the project picker. No provider, no staging.
 */
import React from "react";
import { describe, it, expect, vi } from "vitest";
import { createRoot } from "react-dom/client";
import { act } from "react";
import { inferMarkets } from "@/lib/discovery/markets";
import { fakeResearchResult, FIXTURE_BUYER, FIXTURE_PLACE } from "../../e2e/fixtures/discoveryEvidence";

vi.mock("@/lib/queries", () => ({ useProjectsQuery: () => ({ data: [{ id: "p1", title: "Project One" }] }) }));
vi.mock("next/link", () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));
import DiscoverApp from "@/components/discover/DiscoverApp";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as unknown as { React: typeof React }).React = React;

describe("browser-test fixture", () => {
  it("buyer + place give a researchable route, and the fake evidence offers a check to prepare", async () => {
    const routes = inferMarkets({ buyer: FIXTURE_BUYER, geography: FIXTURE_PLACE });
    expect(routes.length).toBeGreaterThan(0);
    expect(routes.every((r) => r.question === null)).toBe(true); // no open question that would block research
    const reqs: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      reqs.push(url);
      if (url === "/api/discovery/explore") return new Response(JSON.stringify({ ok: true, id: "e1", routes }));
      if (url === "/api/discovery/research") return new Response(JSON.stringify({ ok: true, result: fakeResearchResult() }));
      return new Response(JSON.stringify({ ok: true }));
    }));
    const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host);
    const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
    const set = (el: HTMLInputElement, v: string) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, v); el.dispatchEvent(new Event("input", { bubbles: true })); };
    const btn = (re: RegExp) => Array.from(host.querySelectorAll("button")).find((b) => re.test(b.textContent ?? ""))!;
    await act(async () => { root.render(<DiscoverApp />); });
    await act(async () => { btn(/Help me find a problem/).click(); });
    const inputs = host.querySelectorAll("input");
    await act(async () => { set(inputs[0], FIXTURE_BUYER); set(inputs[1], FIXTURE_PLACE); });
    await act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await flush();
    await act(async () => { btn(/Search for evidence/).click(); }); await flush();
    expect(btn(/Prepare this check/)).toBeTruthy();
    expect(reqs.filter((u) => u.includes("/research"))).toHaveLength(1);
    await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals();
  });
});
