import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import { expect, it } from "vitest";
import LandingPageClient from "@/components/landing/LandingPageClient";
import { PLAN_LIMITS } from "@/lib/plan";
(globalThis as unknown as { React: typeof React }).React = React;
it("renders the full narrative and all real landing sections with the physical opening and closing device motif",()=>{
 const doc=new JSDOM(renderToStaticMarkup(<LandingPageClient/>)).window.document;
 for(const id of ["how","work","features","break","pricing"]){expect(doc.querySelectorAll("#"+id)).toHaveLength(1);expect(doc.querySelector("#"+id+" h2")?.textContent?.trim()).toBeTruthy();}
 expect(doc.querySelector(".narrative-reflect h2")?.textContent).toContain("changes the plan.");
 expect(doc.querySelectorAll(".studio-story img[src]")).toHaveLength(2);
 expect(doc.querySelectorAll(".studio-story video[src]")).toHaveLength(0);
 expect(doc.querySelector(".compare-section")?.textContent).toContain("BuildMind’s connected path");
 expect(doc.querySelector(".closure-stage")?.textContent).toContain("One honest step.");
 expect(doc.querySelector(".narrative-decision img,.narrative-work img,.narrative-reflect img")).toBeNull();
 expect([...doc.querySelectorAll('#work button[aria-controls="question-content"]')].map(b=>b.getAttribute("aria-pressed"))).toEqual(["true","false","false"]);
 expect(doc.querySelector("#question-content")?.getAttribute("aria-live")).toBe("polite");
 expect(doc.querySelector("#question-title")?.textContent).toBe("How did you handle your last reservation?");
 expect(doc.querySelector("#work")?.textContent).toContain("Illustrative guide · no live model");
 expect(doc.querySelector(".narrative-reflect")?.textContent).toContain("This is not market proof or a recorded customer result.");
 expect(doc.querySelector(".narrative-reflect")?.textContent).toContain("Observe how the booking log is used.");
 expect(doc.body.textContent).toContain("Feedback from friends and family");
 expect(doc.body.textContent).toContain("not independent traction or verified business results");
 expect(doc.body.textContent).not.toContain("Founders signed up");expect(doc.body.textContent).not.toContain("Most popular");
 for(const el of doc.querySelectorAll(".studio-story h1,.studio-story h2,.studio-story h3,.studio-story button"))for(let p:Element|null=el;p&&p!==doc.body;p=p.parentElement)expect(p.getAttribute("style")??"").not.toMatch(/(?:^|;)\s*opacity:\s*0(?:;|$)/);
});
it("keeps real pricing, public resources, two preview entries, three signup links and one private-until-submit stress form",()=>{
 const doc=new JSDOM(renderToStaticMarkup(<LandingPageClient/>)).window.document;
 const pricing=doc.querySelector("#pricing")!;
 expect(pricing.textContent).toContain(`${PLAN_LIMITS.free.actionsPerWeek} actions per week`);
 expect(pricing.textContent).toContain(`${PLAN_LIMITS.builder.aiMessagesPerDay} AI messages per day`);
 expect(pricing.querySelector('a[href="/pricing"]')).toBeTruthy();
 for(const path of ["/legal/privacy","/legal/terms","/founder-execution-intelligence","/founder-drift","/execution-memory","/startup-cognitive-load"])expect(doc.querySelector(`footer a[href="${path}"]`)).toBeTruthy();
 expect(doc.querySelectorAll('a[href="/try"]')).toHaveLength(2);
 expect(doc.querySelectorAll('a[href="/auth/login?tab=signup"]')).toHaveLength(3);
 expect(doc.querySelectorAll('a[href="/pricing"]')).toHaveLength(1);
 expect(doc.querySelector('a[href="#break"]')).toBeTruthy();
 expect(doc.querySelector('a[href="/auth/login"]')).toBeTruthy();
 const stress=doc.querySelector('#landing-idea')!;
 expect(stress.classList.contains("ph-ignore-input")).toBe(true);expect(stress.closest(".ph-no-capture")).toBeTruthy();
 expect(doc.querySelectorAll("#break input,#break textarea")).toHaveLength(1);
 expect(stress.closest("form")?.getAttribute("action")).toBe("/break");
 expect(stress.closest("form")?.getAttribute("method")).toBe("get");expect(stress.getAttribute("name")).toBe("idea");
 expect(doc.querySelector(".bm-landing-skin a button")).toBeNull();
});

it("renders an accessible icon-only theme toggle with a hydration-safe pair of decorative icons",()=>{
 const doc=new JSDOM(renderToStaticMarkup(<LandingPageClient/>)).window.document;
 const toggle=doc.querySelector<HTMLButtonElement>('.nav-tail button.switch')!;
 expect(toggle.getAttribute("aria-label")).toBe("Dark theme");
 expect(toggle.getAttribute("aria-pressed")).toBe("false");
 expect(toggle.getAttribute("title")).toBe("Switch to dark theme");
 expect(toggle.textContent?.trim()).toBe("");
 expect(toggle.querySelectorAll('svg[aria-hidden="true"][focusable="false"]')).toHaveLength(2);
 expect(toggle.querySelector(".theme-sun")).toBeTruthy();
 expect(toggle.querySelector(".theme-moon")).toBeTruthy();
});
