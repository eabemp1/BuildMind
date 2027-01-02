import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { expect, it } from "vitest";
import LandingPageClient from "@/components/landing/LandingPageClient";
(globalThis as unknown as { React: typeof React }).React = React;

it("renders the approved hero, real device proof and focused native founder story before hydration",()=>{
  const html=renderToStaticMarkup(<LandingPageClient/>),document=new JSDOM(html).window.document;
  const hero=document.querySelector(".bm-hero-window")!,heading=hero.querySelector("h1"),preview=hero.querySelector('a[href="/try"]'),signup=hero.querySelector('a[href="/auth/login?tab=signup"]'),proof=hero.querySelector("figure");
  for(const el of [heading,preview,signup,proof,document.querySelector('#break form[action="/break"]')]) {
    expect(el).toBeTruthy();
    for(let ancestor:Element|null|undefined=el;ancestor&&ancestor!==hero;ancestor=ancestor.parentElement)expect(ancestor.getAttribute("style")??"").not.toMatch(/(?:^|;)\s*(?:opacity:\s*0|visibility:\s*hidden|display:\s*none)(?:;|$)/);
  }
  expect(heading?.textContent).toContain("Stop guessing.");
  expect(heading?.textContent).toContain("Find your next move.");
  expect(preview?.textContent).toContain("Try interactive demo");
  expect(preview?.querySelector("button")).toBeNull();expect(signup?.querySelector("button")).toBeNull();
  expect(proof?.getAttribute("data-rendered-product")).toBe("actual-captures");
  expect(proof?.textContent).toContain("Actual product captures · fictional café project");
  expect(proof?.querySelector("picture source")?.getAttribute("srcset")).toBe("/demo/product/studio-phone.webp");
  expect(proof?.querySelector("img")?.getAttribute("src")).toBe("/demo/product/studio-hero.webp");
  expect(proof?.querySelector("img")?.getAttribute("alt")).toContain("Today recommends interviewing independent café owners");
  expect(proof?.querySelector('button[aria-label="View actual Today screen"]')).toBeTruthy();
  expect(proof?.querySelectorAll(".hero-device button,.hero-device input,.hero-device a")).toHaveLength(0);
  const decision=document.querySelector("#how");
  expect(decision?.textContent).toContain("Interview three independent café owners about how they handle bookings.");
  expect(decision?.textContent).toContain("Ask one owner how they handled their last booking.");
  expect(decision?.textContent).toContain("Illustrative recommendation for a fictional café project.");
  expect(decision?.querySelector("svg")?.closest('[aria-hidden="true"]')).toBeTruthy();
  expect(document.querySelector(".studio-story")?.getAttribute("data-motion-active")).toBeNull();
  expect(document.querySelector('input[aria-label="Your startup idea"]')).toBeNull();
  expect(document.querySelector("#landing-idea")?.classList.contains("ph-ignore-input")).toBe(true);
  expect(document.querySelector("#landing-idea")?.closest(".ph-no-capture")).toBeTruthy();
});

it("uses same-origin optimized device art and original on-demand captures without a model/stats call",()=>{
  const client=readFileSync(new URL("../../components/landing/LandingPageClient.tsx",import.meta.url),"utf8");
  const story=readFileSync(new URL("../../components/landing/LandingStudioStory.tsx",import.meta.url),"utf8");
  const css=readFileSync(new URL("../../components/landing/landing-studio.css",import.meta.url),"utf8");
  const proof=readFileSync(new URL("../../components/landing/LandingProductProof.tsx",import.meta.url),"utf8");
  for(const scene of ["today","today-mobile","work","reflect"])expect(readFileSync(new URL(`../../public/demo/product/${scene}.png`,import.meta.url)).length).toBeGreaterThan(10000);
  for(const asset of ["studio-hero","studio-phone"]){const f=readFileSync(new URL(`../../public/demo/product/${asset}.webp`,import.meta.url));expect(f.subarray(0,4).toString()).toBe("RIFF");expect(f.length).toBeLessThan(100000);}
  expect(readFileSync(new URL("../../app/page.tsx",import.meta.url),"utf8")).toContain('canonical: "https://buildmind.live"');
  expect(story).not.toMatch(/\bfetch\(|\blocalStorage\b|https?:\/\//);
  expect(proof).not.toMatch(/\bfetch\(|\blocalStorage\b/);
  expect(client).not.toContain('fetch("/api/public/stats"');expect(client).not.toContain('fetch("/api/ai/break-public"');
  expect(story).toContain("prefers-reduced-motion: reduce");expect(story).toContain("requestAnimationFrame");expect(story).toContain('window.addEventListener("scroll",queue,{passive:true})');
  expect(css).toContain("prefers-reduced-motion:reduce");expect(css).toContain("--hry");expect(css).toContain("--draw");expect(css).not.toContain("paper-ledger"); // owner explicitly rejected the later over-animated revision
  expect(client).toContain('track("landing_view")');expect(client).toContain('track("landing_cta_click")');expect(client).toContain('track("demo_play")');
});
