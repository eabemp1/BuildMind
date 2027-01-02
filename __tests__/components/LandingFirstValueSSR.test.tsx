import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { expect, it } from "vitest";
import LandingPageClient from "@/components/landing/LandingPageClient";

(globalThis as unknown as { React: typeof React }).React = React;

it("renders the problem, result, both first-value entries and readable native product proof before hydration", () => {
  const html = renderToStaticMarkup(<LandingPageClient />);
  const document = new JSDOM(html).window.document;
  const hero = document.querySelector(".bm-hero-window")!;
  const heading = hero.querySelector("h1");
  const preview = hero.querySelector('a[href="/try"]');
  const signup = hero.querySelector('a[href="/auth/login?tab=signup"]');
  const stressTest = document.querySelector('#break form[action="/break"]');
  const proof = hero.querySelector("figure");
  const action = proof?.querySelector("h2");
  for (const el of [heading, preview, signup, stressTest, proof, action]) {
    expect(el).toBeTruthy();
    for (let ancestor: Element | null | undefined = el; ancestor && ancestor !== hero; ancestor = ancestor.parentElement) {
      expect(ancestor.getAttribute("style") ?? "").not.toMatch(/(?:^|;)\s*opacity:\s*0(?:;|$)/);
      expect(ancestor.getAttribute("style") ?? "").not.toMatch(/(?:^|;)\s*(?:visibility:\s*hidden|display:\s*none)(?:;|$)/);
    }
  }
  expect(heading?.textContent).toContain("Less noise.");
  expect(heading?.textContent).toContain("One clear next move.");
  expect(preview?.textContent).toContain("Try interactive demo");
  expect(preview?.querySelector("button")).toBeNull();
  expect(signup?.querySelector("button")).toBeNull();
  expect(proof?.textContent).toContain("Illustrative sample");
  expect(proof?.textContent).toContain("Sample project, not a live workspace.");
  expect(action?.textContent).toContain("Interview three independent café owners.");
  expect(proof?.textContent).toContain("Confirm real behavior, not just interest.");
  expect(proof?.querySelector('[data-native-product="today"]')).toBeTruthy();
  expect(proof?.querySelector('[data-hero-phone] [data-native-product="reflect"]')).toBeTruthy();
  expect(proof?.textContent).toContain("Fictional observation");
  expect(proof?.textContent).toContain("Ask one owner how they handled their last booking.");
  expect(proof?.querySelectorAll("img")).toHaveLength(0);
  expect(proof?.querySelector("[data-native-product] button, [data-native-product] input")).toBeNull();
  expect(proof?.querySelector("[data-story-orbit]")?.closest('[aria-hidden="true"]')).toBeTruthy();
  expect(proof?.querySelector("a, input, [role=button]")).toBeNull();
  expect(proof?.querySelectorAll("button")).toHaveLength(1);
  expect(proof?.querySelector("button")?.getAttribute("aria-label")).toBe("View actual Today screen");
  expect(proof?.querySelector("[data-product-motion]")?.getAttribute("data-motion-active")).toBeNull();
  expect(proof?.querySelector("[data-product-layer]")).toBeTruthy();
  expect(proof?.textContent).not.toContain("Live");
  expect(hero.textContent).not.toContain("Founders signed up");
  expect(hero.textContent).not.toContain("Projects created");
  expect(document.querySelector('input[aria-label="Your startup idea"]')).toBeNull();
  expect(document.querySelector("#landing-idea")?.classList.contains("ph-ignore-input")).toBe(true);
  expect(document.querySelector("#landing-idea")?.closest(".ph-no-capture")).toBeTruthy();
});

it("ships same-origin static product captures and a read-only preview and retains the public canonical without a stats lookup", () => {
  const proof = readFileSync(new URL("../../components/landing/LandingProductProof.tsx", import.meta.url), "utf8");
  expect(proof).not.toMatch(/\bfetch\(|\blocalStorage\b/);
  for (const scene of ["today","today-mobile","work","reflect"]) expect(readFileSync(new URL(`../../public/demo/product/${scene}.png`, import.meta.url)).length).toBeGreaterThan(10000);
  const page = readFileSync(new URL("../../app/page.tsx", import.meta.url), "utf8");
  const client = readFileSync(new URL("../../components/landing/LandingPageClient.tsx", import.meta.url), "utf8");
  expect(page).toContain('canonical: "https://buildmind.live"');
  expect(page).not.toContain("getPublicStats");
  expect(client).not.toContain('fetch("/api/public/stats"');
  expect(client).not.toContain('fetch("/api/ai/break-public"');
  expect(proof).toContain("IntersectionObserver");
  expect(proof).toContain("prefers-reduced-motion: reduce");
  expect(client).toContain("prefers-reduced-motion: no-preference");
  expect(proof).toContain("requestAnimationFrame");
  expect(proof).toContain('window.addEventListener("scroll", queue, { passive: true })');
  expect(client).toContain("bm-journey-swap");
  expect(client).toContain("var(--product-y,0px)");
  expect(client).toContain("rotateX(var(--product-pitch");
  expect(client).toContain("rotate(var(--story-turn");
  expect(client).not.toContain('channel("public-stats-live")');
  expect(client).toContain('track("landing_view")');
  expect(client).toContain('track("landing_cta_click")');
  expect(client).toContain('track("demo_play")');
});
