import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { expect, it } from "vitest";
import LandingPageClient from "@/components/landing/LandingPageClient";

(globalThis as unknown as { React: typeof React }).React = React;

it("renders the problem, result, both first-value entries and actual product proof before hydration", () => {
  const html = renderToStaticMarkup(<LandingPageClient />);
  const document = new JSDOM(html).window.document;
  const hero = document.querySelector(".bm-hero-window")!;
  const heading = hero.querySelector("h1");
  const preview = hero.querySelector('a[href="/try"]');
  const signup = hero.querySelector('a[href="/auth/login?tab=signup"]');
  const stressTest = hero.querySelector('a[href="/break"]');
  const proof = hero.querySelector("figure");
  const image = proof?.querySelector("img");
  for (const el of [heading, preview, signup, stressTest, proof, image]) {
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
  expect(proof?.textContent).toContain("Actual app · sample project");
  expect(proof?.textContent).toContain("Captured with synthetic data; cropped to the action area.");
  expect(image?.getAttribute("src")).toBe("/demo/buildmind-today-preview.webp");
  expect(image?.getAttribute("width")).toBe("390");
  expect(image?.getAttribute("height")).toBe("500");
  expect(image?.getAttribute("fetchPriority")?.toLowerCase()).toBe("high");
  expect(image?.getAttribute("alt")).toContain("interview three independent café owners");
  expect(hero.textContent).not.toContain("Founders signed up");
  expect(hero.textContent).not.toContain("Projects created");
  expect(document.querySelector('input[aria-label="Your startup idea"]')?.classList.contains("ph-ignore-input")).toBe(true);
  expect(document.querySelector('input[aria-label="Your startup idea"]')?.closest(".ph-no-capture")).toBeTruthy();
  expect(document.querySelector("#landing-idea")?.classList.contains("ph-ignore-input")).toBe(true);
  expect(document.querySelector("#landing-idea")?.closest(".ph-no-capture")).toBeTruthy();
});

it("ships the bounded local product capture and retains the public canonical without a stats lookup", () => {
  const asset = readFileSync(new URL("../../public/demo/buildmind-today-preview.webp", import.meta.url));
  expect(asset.subarray(0, 4).toString()).toBe("RIFF");
  expect(asset.subarray(8, 12).toString()).toBe("WEBP");
  expect(asset.byteLength).toBeLessThan(120 * 1024);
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
