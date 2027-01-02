import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync, readdirSync } from "node:fs";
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
  expect(proof?.querySelector("picture source")?.getAttribute("srcset")).toBe("/demo/product/overview/phone/frame-29.webp");
  expect(proof?.querySelector("img")?.getAttribute("src")).toBe("/demo/product/overview/desk/hinge-23.webp");
  expect(proof?.querySelector("img")?.getAttribute("alt")).toContain("Today recommends interviewing independent café owners");
  expect(proof?.querySelector('button[aria-label="View actual Today screen"]')).toBeTruthy();
  expect(proof?.querySelectorAll(".hero-device button,.hero-device input,.hero-device a")).toHaveLength(0);
  expect(proof?.querySelectorAll("video[src]")).toHaveLength(0);
  expect(proof?.querySelector('canvas[data-device-frame="opening"]')?.hasAttribute("hidden")).toBe(true);
  expect(proof?.querySelector("img")?.hasAttribute("data-frame-painted")).toBe(false);
  expect(proof?.querySelectorAll('video[muted][playsinline][preload="none"]')).toHaveLength(2);
  expect(proof?.querySelector("[data-overview-controls]")?.hasAttribute("hidden")).toBe(true);
  expect(proof?.querySelector("details")?.textContent).toContain("No real recipient or submission.");
  expect(document.querySelector(".compare-section")?.textContent).toContain("not a claim about every LLM");
  expect(document.querySelector(".narrative-closure h2")?.textContent).toContain("Go live your life.");
  expect(document.querySelector(".closure-device picture source")?.getAttribute("srcset")).toBe("/demo/product/overview/laptop/frame-00.webp");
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
  const dir=new URL("../../public/demo/product/overview/",import.meta.url);
  const sum=(folder:string,n:number)=>{const files=readdirSync(new URL(folder+"/",dir));expect(files).toHaveLength(n);return files.reduce((bytes,name)=>{const f=readFileSync(new URL(folder+"/"+name,dir));expect(f.subarray(0,4).toString()).toBe("RIFF");expect(f.length).toBeLessThan(100000);return bytes+f.length;},0);};
  const desk=sum("desk",24),phone=sum("phone",30),laptop=sum("laptop",22);
  const clips=["desktop-screen","companion-screen","mobile-screen"].map(name=>readFileSync(new URL(name+".mp4",dir)).length);
  expect(desk+clips[0]+clips[1]).toBeLessThan(1300000);
  expect(phone+laptop+clips[2]).toBeLessThan(1100000);
  const device=readFileSync(new URL("../../components/landing/LandingDeviceOverview.tsx",import.meta.url),"utf8");expect(device).not.toMatch(/\bfetch\(|\blocalStorage\b|https?:\/\//);
  expect(device).toContain("saveData");expect(device).toContain("img.decode()");expect(device).toContain('globalCompositeOperation="copy"');expect(device).toContain("requestVideoFrameCallback");expect(device).not.toMatch(/\.srcset\s*=/);expect(device).toContain("visibilitychange");expect(device).toContain("prefers-reduced-motion: reduce");
  expect(readFileSync(new URL("../../app/page.tsx",import.meta.url),"utf8")).toContain('canonical: "https://buildmind.live"');
  expect(story).not.toMatch(/\bfetch\(|\blocalStorage\b|https?:\/\//);
  expect(proof).not.toMatch(/\bfetch\(|\blocalStorage\b/);
  expect(client).not.toContain('fetch("/api/public/stats"');expect(client).not.toContain('fetch("/api/ai/break-public"');
  expect(story).toContain("prefers-reduced-motion: reduce");expect(story).toContain("requestAnimationFrame");expect(story).toContain('window.addEventListener("scroll",queue,{passive:true})');
  expect(css).toContain("prefers-reduced-motion:reduce");expect(css).toContain(".screen-plane");expect(css).toContain("bmAmbientPhoneHover");expect(device).toContain("ambientRunning");expect(css).toContain("--draw");expect(css).not.toContain("paper-ledger"); // owner explicitly rejected the later over-animated revision
  expect(client).toContain('track("landing_view")');expect(client).toContain('track("landing_cta_click")');expect(client).toContain('track("demo_play")');
});
