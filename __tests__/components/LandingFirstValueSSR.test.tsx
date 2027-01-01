import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { expect, it } from "vitest";
import LandingPageClient from "@/components/landing/LandingPageClient";

(globalThis as unknown as { React: typeof React }).React = React;

it("renders the problem, result, both first-value entries and native illustrative product proof before hydration", () => {
  const html = renderToStaticMarkup(<LandingPageClient />);
  const document = new JSDOM(html).window.document;
  const hero = document.querySelector(".bm-hero-window")!;
  const heading = hero.querySelector("h1");
  const preview = hero.querySelector('a[href="/try"]');
  const signup = hero.querySelector('a[href="/auth/login?tab=signup"]');
  const stressTest = hero.querySelector('a[href="/break"]');
  const proof = hero.querySelector("figure");
  const action = proof?.querySelector("h2");
  for (const el of [heading, preview, signup, stressTest, proof, action]) {
    expect(el).toBeTruthy();
    for (let ancestor: Element | null | undefined = el; ancestor && ancestor !== hero; ancestor = ancestor.parentElement) {
      expect(ancestor.getAttribute("style") ?? "").not.toMatch(/(?:^|;)\s*opacity:\s*0(?:;|$)/);
      expect(ancestor.getAttribute("style") ?? "").not.toMatch(/(?:^|;)\s*(?:visibility:\s*hidden|display:\s*none)(?:;|$)/);
    }
  }
  expect(heading?.textContent).toContain("Stuck on your startup?");
  expect(heading?.textContent).toContain("Get one clear task.");
  expect(preview?.textContent).toContain("Try interactive demo");
  expect(preview?.querySelector("button")).toBeNull();
  expect(signup?.querySelector("button")).toBeNull();
  expect(proof?.textContent).toContain("Illustrative sample");
  expect(proof?.textContent).toContain("Sample project, not a live workspace.");
  expect(action?.textContent).toContain("Interview three independent café owners.");
  expect(proof?.textContent).toContain("Confirm real behavior, not just interest.");
  expect(proof?.textContent).toContain("Evidence to record");
  expect(proof?.querySelector("img, button, a, input, [role=button]")).toBeNull();
  expect(proof?.textContent).not.toContain("Live");
  expect(hero.textContent).not.toContain("Founders signed up");
  expect(hero.textContent).not.toContain("Projects created");
  expect(document.querySelector('input[aria-label="Your startup idea"]')?.classList.contains("ph-ignore-input")).toBe(true);
  expect(document.querySelector('input[aria-label="Your startup idea"]')?.closest(".ph-no-capture")).toBeTruthy();
  expect(document.querySelector("#landing-idea")?.classList.contains("ph-ignore-input")).toBe(true);
  expect(document.querySelector("#landing-idea")?.closest(".ph-no-capture")).toBeTruthy();
});

it("ships the native, read-only preview without an image asset and retains the public canonical without a stats lookup", () => {
  const proof = readFileSync(new URL("../../components/landing/LandingProductProof.tsx", import.meta.url), "utf8");
  expect(proof).not.toMatch(/\bfetch\(|\buseEffect\(|\blocalStorage\b|<img\b/);
  const page = readFileSync(new URL("../../app/page.tsx", import.meta.url), "utf8");
  const client = readFileSync(new URL("../../components/landing/LandingPageClient.tsx", import.meta.url), "utf8");
  expect(page).toContain('canonical: "https://buildmind.live"');
  expect(page).not.toContain("getPublicStats");
  expect(client).not.toContain('fetch("/api/public/stats"');
  expect(client).not.toContain('channel("public-stats-live")');
  expect(client).toContain('track("landing_view")');
  expect(client).toContain('track("landing_cta_click")');
  expect(client).toContain('track("demo_play")');
});
