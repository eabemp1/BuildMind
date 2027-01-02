import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import { expect, it } from "vitest";
import LandingPageClient from "@/components/landing/LandingPageClient";
import { PLAN_LIMITS } from "@/lib/plan";

(globalThis as unknown as { React: typeof React }).React = React;

it("renders all landing sections without hidden entry animations or duplicated live claims", () => {
  const html=renderToStaticMarkup(<LandingPageClient />);
  const doc=new JSDOM(html).window.document;
  const sections=["how","work","features","break","pricing"];
  for(const id of sections){
    expect(doc.querySelectorAll("#"+id)).toHaveLength(1);
    const section=doc.querySelector("#"+id)!;
    expect(section.querySelector("h2")?.textContent?.trim()).toBeTruthy();
    for(const el of [section, ...section.querySelectorAll("h2,h3,form,input,textarea,button")]){
      for(let parent:Element|null=el;parent&&parent!==doc.body;parent=parent.parentElement){
        expect(parent.getAttribute("style")??"").not.toMatch(/(?:^|;)\s*opacity:\s*0(?:;|$)/);
      }
    }
  }
  const timeline=doc.querySelector("#how")!;
  expect([...timeline.querySelectorAll('button[aria-controls="landing-timeline-detail"]')].map(b=>b.getAttribute("aria-pressed"))).toEqual(["true","false","false","false"]);
  expect(timeline.textContent).toContain("Sample scenario only. No live model");
  expect(timeline.textContent).toContain("A booking tool for independent cafés");
  expect(timeline.textContent).toContain("Example startup context");
  expect(timeline.textContent).toContain("Do they actually miss bookings?");
  expect(timeline.querySelector("img")).toBeNull();
  expect([...doc.querySelectorAll("[data-landing-device]")].map(el=>el.getAttribute("data-landing-device"))).toEqual(["today","reflect","work"]);
  expect(doc.querySelector('[data-native-product="today"] h2')?.textContent).toContain("Interview three independent café owners.");
  expect(doc.querySelector('#work [data-native-product="work"]')).toBeTruthy();
  expect(doc.querySelector('#work [data-story-note]')?.textContent).toContain("Ask about the last booking.");
  expect(doc.querySelector('#work [data-native-product] button, #work [data-native-product] input')).toBeNull();
  expect(doc.querySelector('#work img')).toBeNull();
  expect(doc.querySelector("#work")?.textContent).toContain("Sample questions, not a newly generated result.");
  expect(doc.body.textContent).toContain("Feedback from friends and family");
  expect(doc.body.textContent).toContain("not independent traction or verified business results");
  expect(doc.body.textContent).not.toContain("Most popular");
  expect(doc.body.textContent).not.toContain("Three agents run every night");
  expect(doc.body.textContent).not.toContain("Founders signed up");
});

it("keeps pricing source, privacy, two preview entries, and one stress-test input",()=>{
  const html=renderToStaticMarkup(<LandingPageClient />);
  const doc=new JSDOM(html).window.document;
  const pricing=doc.querySelector("#pricing")!;
  expect(pricing.textContent).toContain(`${PLAN_LIMITS.free.actionsPerWeek} actions per week`);
  expect(pricing.textContent).toContain(`${PLAN_LIMITS.builder.aiMessagesPerDay} AI messages per day`);
  expect(pricing.querySelector('a[href="/pricing"]')).toBeTruthy();
  expect(doc.querySelector('footer a[href="/legal/privacy"]')).toBeTruthy();
  expect(doc.querySelector('footer a[href="/legal/terms"]')).toBeTruthy();
  expect(doc.querySelectorAll('a[href="/try"]')).toHaveLength(2);
  expect(doc.querySelectorAll('a[href="/auth/login?tab=signup"]')).toHaveLength(3);
  expect(doc.querySelectorAll('a[href="/pricing"]')).toHaveLength(1);
  expect(doc.querySelector('a[href="#break"]')).toBeTruthy();
  expect(doc.querySelectorAll('a[href="/break"]')).toHaveLength(0);
  expect(doc.querySelector('a[href="/auth/login?tab=signup"]')).toBeTruthy();
  expect(doc.querySelector('input[aria-label="Your startup idea"]')).toBeNull();
  const stress=doc.querySelector('#landing-idea')!;
  expect(stress.classList.contains("ph-ignore-input")).toBe(true);
  expect(stress.closest(".ph-no-capture")).toBeTruthy();
  expect(doc.querySelectorAll("#break input, #break textarea")).toHaveLength(1);
  expect(stress.closest("form")?.getAttribute("action")).toBe("/break");
  expect(stress.closest("form")?.getAttribute("method")).toBe("get");
  expect(stress.getAttribute("name")).toBe("idea");
  expect(doc.querySelector(".bm-landing-skin a button")).toBeNull();
});
