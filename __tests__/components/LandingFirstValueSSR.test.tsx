import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import { expect, it } from "vitest";
import LandingPageClient from "@/components/landing/LandingPageClient";

(globalThis as unknown as { React: typeof React }).React = React;

it("renders the founder's first-value hero and navigation before JavaScript hydration", () => {
  const html = renderToStaticMarkup(<LandingPageClient initialStats={{ founders: 0, projects: 0, milestones: 0, weekly_tasks: 0 }} />);
  const document = new JSDOM(html).window.document;
  const hero = document.querySelector(".bm-hero-window")!;
  const heading = hero.querySelector("h1");
  const preview = hero.querySelector('a[href="/try"]');
  const signup = hero.querySelector('a[href="/auth/login?tab=signup"]');
  const stressTest = hero.querySelector('a[href="/break"]');
  const example = [...hero.querySelectorAll("div")].find(el => el.textContent === "TODAY'S MOVE · EXAMPLE");
  for (const el of [heading, preview, signup, stressTest, example]) {
    expect(el).toBeTruthy();
    for (let ancestor: Element | null | undefined = el; ancestor && ancestor !== hero; ancestor = ancestor.parentElement) {
      expect(ancestor.getAttribute("style") ?? "").not.toMatch(/(?:^|;)\s*opacity:\s*0(?:;|$)/);
      expect(ancestor.getAttribute("style") ?? "").not.toMatch(/(?:^|;)\s*(?:visibility:\s*hidden|display:\s*none)(?:;|$)/);
    }
  }
});
