"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

type Scene = "today" | "work" | "reflect";
const DESCRIPTIONS: Record<Scene, string> = {
  today: "BuildMind Today screen with a sample café owner's interview recommendation, first move and focus controls.",
  work: "BuildMind Work screen preparing a customer interview for a fictional café booking project.",
  reflect: "BuildMind Reflect screen asking what happened, with outcome choices and an evidence field.",
};

// Scroll-linked device motion. Keep the measuring wrapper stationary, move only
// the photograph layer, and leave the original capture visible with no JS,
// before hydration, and whenever reduced motion is selected.
function ScreenMotion({ children, className = "" }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const layer = el.querySelector<HTMLElement>("[data-product-layer]");
    if (!layer) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    let listening = false;
    let observer: IntersectionObserver | null = null;
    const paint = () => {
      frame = 0;
      if (reduced.matches) return;
      const rect = el.getBoundingClientRect();
      const vh = window.innerHeight;
      const distance = Math.max(-1, Math.min(1, (rect.top + rect.height / 2 - vh / 2) / Math.max(1, (vh + rect.height) / 2)));
      const mobile = window.innerWidth < 640;
      const scene = layer.querySelector("[data-landing-device]")?.getAttribute("data-landing-device");
      const hero = scene === "today";
      const direction = scene === "work" ? 1 : -1;
      const entering = distance >= 0;
      // A deliberate, wide reading zone around the centre: the actual
      // screenshot faces the reader, fully opaque and full-size, there.
      // Outside that zone, reveal from almost edge-on and from an opposite
      // corner for each scene. Exit is less dramatic than the arrival.
      const normalized = Math.max(0, Math.min(1, (Math.abs(distance) - .10) / .65));
      const amount = normalized * normalized * (3 - 2 * normalized);
      const sign = entering ? 1 : -1;
      const vertical = hero ? (mobile ? 42 : 54) : entering ? (mobile ? 150 : 190) : (mobile ? 87 : 112);
      const sideways = hero ? (mobile ? 18 : 44) : entering ? (mobile ? 108 : 205) : (mobile ? 36 : 76);
      const yaw = hero ? (mobile ? 20 : 29) : entering ? (mobile ? 71 : 77) : (mobile ? 28 : 39);
      const roll = hero ? 3 : entering ? (mobile ? 8 : 11) : 4;
      const fade = hero ? .23 : entering ? .61 : .28;
      const scaleDrop = hero ? .08 : entering ? .35 : .14;
      layer.style.setProperty("--product-y", `${(amount * sign * vertical).toFixed(2)}px`);
      layer.style.setProperty("--product-x", `${(amount * sign * direction * sideways).toFixed(2)}px`);
      layer.style.setProperty("--product-depth", `${(amount * sign * direction * yaw).toFixed(2)}deg`);
      layer.style.setProperty("--product-tilt", `${(amount * sign * direction * roll).toFixed(2)}deg`);
      layer.style.setProperty("--product-opacity", (1 - amount * fade).toFixed(3));
      layer.style.setProperty("--product-scale", (1 - amount * scaleDrop).toFixed(3));
      el.dataset.motionActive = "true";
    };
    const queue = () => { if (!frame) frame = window.requestAnimationFrame(paint); };
    const stopListening = () => {
      if (listening) {
        window.removeEventListener("scroll", queue);
        window.removeEventListener("resize", queue);
        listening = false;
      }
      if (frame) window.cancelAnimationFrame(frame);
      frame = 0;
    };
    const startListening = () => {
      if (listening || reduced.matches) return;
      listening = true;
      window.addEventListener("scroll", queue, { passive: true });
      window.addEventListener("resize", queue, { passive: true });
      queue();
    };
    const reset = () => {
      observer?.disconnect();
      observer = null;
      stopListening();
      delete el.dataset.motionActive;
      for (const key of ["--product-y", "--product-x", "--product-depth", "--product-tilt", "--product-opacity", "--product-scale"]) layer.style.removeProperty(key);
      if (reduced.matches) return;
      if (typeof IntersectionObserver === "undefined") { startListening(); return; }
      observer = new IntersectionObserver(entries => {
        if (entries.some(entry => entry.isIntersecting)) startListening();
        else stopListening();
      }, { rootMargin: "160px 0px", threshold: 0 });
      observer.observe(el);
    };
    reset();
    reduced.addEventListener("change", reset);
    return () => {
      reduced.removeEventListener("change", reset);
      observer?.disconnect();
      stopListening();
    };
  }, []);
  return <div ref={ref} data-product-motion="" className={className}><div data-product-layer="">{children}</div></div>;
}

/** An optional, read-only native image viewer: no fake workspace controls. */
export function ScreenPreviewButton({ scene }: { scene: Scene }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [actual, setActual] = useState(false);
  useEffect(() => {
    if (!open) return;
    const el = dialog.current;
    if (!el) return;
    el.showModal();
    close.current?.focus();
    return () => {
      if (el.open) el.close();
      trigger.current?.focus();
    };
  }, [open]);
  return <>
    <button ref={trigger} type="button" onClick={() => { setActual(false); setOpen(true); }}
      className="mx-auto flex min-h-11 items-center justify-center gap-2 rounded-md px-3 text-sm font-semibold text-[var(--bm-accent-text)] underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
      aria-label={`Enlarge ${scene[0].toUpperCase() + scene.slice(1)} product screen`}>
      Enlarge screen <span aria-hidden="true">↗</span>
    </button>
    {open && <dialog ref={dialog} aria-label={`Actual ${scene} product screen`} onCancel={e => { e.preventDefault(); setOpen(false); }}
      className="m-auto max-h-[91vh] w-[calc(100%_-_24px)] max-w-[min(1000px,95vw)] overflow-auto rounded-2xl bg-[var(--bm-bg2)] p-4 text-[var(--bm-text)] backdrop:bg-black/75 sm:p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="m-0 text-sm font-semibold">Actual product screen · fictional project</p>
        <div className="flex items-center gap-3">
          <button type="button" aria-pressed={actual} onClick={() => setActual(v => !v)} className="min-h-11 rounded-md px-3 text-sm font-semibold text-[var(--bm-accent-text)] focus-visible:outline focus-visible:outline-2">{actual ? "Fit screen" : "Actual size"}</button>
          <button ref={close} type="button" onClick={() => setOpen(false)} className="min-h-11 rounded-md px-3 text-sm font-semibold focus-visible:outline focus-visible:outline-2">Close</button>
        </div>
      </div>
      <p className="mb-3 text-sm text-[var(--bm-text2)]">{DESCRIPTIONS[scene]} This is a screenshot, not an active workspace.</p>
      <div tabIndex={0} role="region" aria-label="Product screenshot; scroll to inspect when enlarged" className="max-h-[70vh] overflow-auto rounded-lg focus-visible:outline focus-visible:outline-2">
        <picture>
          {scene === "today" && <source media="(max-width:639px)" srcSet="/demo/product/today-mobile.png" />}
          {/* eslint-disable-next-line @next/next/no-img-element -- local, unmodified capture, full-size on demand */}
          <img src={`/demo/product/${scene}.png`} alt={DESCRIPTIONS[scene]} className={`mx-auto block h-auto ${actual ? "w-auto max-w-none" : "max-w-full"}`} />
        </picture>
      </div>
    </dialog>}
  </>;
}

/**
 * Product photography: complete, unmodified viewport captures from an isolated
 * compiled BuildMind instance with synthetic data. The frames are decorative;
 * actual-size read-only inspection is optional; surrounding text is real HTML.
 */
export function ProductScreen({ scene, className = "", eager = false }: { scene: "work" | "reflect"; className?: string; eager?: boolean }) {
  const phone = scene === "reflect";
  const alt = DESCRIPTIONS[scene];
  return (
    <ScreenMotion className={`relative mx-auto min-w-0 ${phone ? "max-w-[365px] px-2 py-3 sm:max-w-[320px] sm:py-4" : "w-full px-2 py-2 sm:px-7 sm:py-5"} ${className}`}>
      <div data-landing-device={scene} className={`relative origin-center ${phone ? "[transform:perspective(1000px)_rotateY(-2deg)_rotateZ(-1deg)] sm:[transform:perspective(1000px)_rotateY(-6deg)_rotateX(2deg)_rotateZ(-4deg)]" : "[transform:perspective(1000px)_rotateY(2deg)_rotateZ(1deg)] sm:[transform:perspective(1200px)_rotateY(11deg)_rotateX(3deg)_rotateZ(4deg)]"}`}>
      <div className={`relative overflow-hidden bg-[#14171c] shadow-[0_24px_54px_-22px_rgba(0,0,0,.5)] ${phone ? "rounded-[24px] p-[7px]" : "rounded-[12px] p-[5px] sm:rounded-[17px] sm:p-[8px]"}`}>
        <div aria-hidden="true" className="absolute left-1/2 top-[2px] z-10 h-[3px] w-[3px] -translate-x-1/2 rounded-full bg-[#545a64]" />
        {/* eslint-disable-next-line @next/next/no-img-element -- fixed, same-origin, unmodified screenshot; no optimizer/server work. */}
        <div className={phone ? "" : "bm-work-shot rounded-[6px] sm:rounded-[9px]"} data-product-detail={phone ? undefined : "work"}>
          <img src={`/demo/product/${scene}.png`} alt={alt} width={phone ? 390 : 1440} height={phone ? 844 : 900} loading={eager ? "eager" : "lazy"} decoding={eager ? "sync" : "async"} className={`block h-auto w-full ${phone ? "rounded-[17px]" : ""}`} />
        </div>
      </div>
      {!phone && <div aria-hidden="true" className="relative mx-auto hidden h-[6px] w-[106%] sm:block -translate-x-[2.8%] rounded-b-[50%] rounded-t-sm bg-gradient-to-b from-[#878d95] via-[#565b64] to-[#252a30] shadow-sm sm:h-[9px]"><div className="absolute left-1/2 top-0 h-[2px] w-1/6 -translate-x-1/2 rounded-b bg-[#252a30]" /></div>}
      </div>
    </ScreenMotion>
  );
}

function TodayDevice() {
  return (
    <ScreenMotion className="relative order-2 mx-auto w-full min-w-0 max-w-[390px] px-2 py-2 sm:order-none sm:max-w-none sm:px-6 sm:py-4">
      <div data-landing-device="today" className="relative origin-center [transform:perspective(900px)_rotateY(-2deg)_rotateZ(-1deg)] sm:[transform:perspective(1200px)_rotateY(-11deg)_rotateX(3deg)_rotateZ(-4deg)]">
      <div className="relative overflow-hidden rounded-[24px] bg-[#14171c] p-[7px] shadow-[0_24px_54px_-22px_rgba(0,0,0,.5)] sm:rounded-[17px] sm:p-[8px]">
        <div aria-hidden="true" className="absolute left-1/2 top-[2px] z-10 h-[3px] w-[3px] -translate-x-1/2 rounded-full bg-[#545a64]" />
        <picture>
          <source media="(max-width:639px)" srcSet="/demo/product/today-mobile.png" width={390} height={844} />
          {/* eslint-disable-next-line @next/next/no-img-element -- art-directed local capture, no optimizer/server work. */}
          <img src="/demo/product/today.png" alt="BuildMind Today screen with a sample café owner's interview recommendation, first move and focus controls." width={1440} height={900} loading="eager" decoding="async" className="block h-auto w-full rounded-[17px] sm:rounded-[9px]" />
        </picture>
      </div>
      <div aria-hidden="true" className="relative mx-auto hidden h-[9px] w-[106%] -translate-x-[2.8%] rounded-b-[50%] rounded-t-sm bg-gradient-to-b from-[#878d95] via-[#565b64] to-[#252a30] shadow-sm sm:block"><div className="absolute left-1/2 top-0 h-[2px] w-1/6 -translate-x-1/2 rounded-b bg-[#252a30]" /></div>
      </div>
    </ScreenMotion>
  );
}

export default function LandingProductProof() {
  return (
    <figure aria-labelledby="landing-proof-title" className="m-0 min-w-0 rounded-[24px] bg-[var(--bm-bg2)] px-3 pb-3 pt-3 sm:rounded-[32px] sm:px-7 sm:pb-5 sm:pt-7" style={{
      background: "color-mix(in srgb, var(--bm-bg2) 88%, var(--bm-bg3))",
      boxShadow: "inset 0 1px 0 color-mix(in srgb, var(--bm-text) 7%, transparent)",
    }}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-1 px-1 sm:mb-4">
        <p className="m-0 flex items-center gap-2 text-xs font-semibold text-[var(--bm-text)]"><span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[var(--bm-accent)]" /> TODAY</p>
        <span className="text-[10px] font-medium uppercase tracking-wide text-[var(--bm-text2)]">Illustrative sample</span>
      </div>
      <div className="grid min-w-0 items-center gap-3 sm:block">
      <TodayDevice />
      <div className="order-1 px-1 sm:mt-5">
        <h2 id="landing-proof-title" className="m-0 text-lg font-semibold leading-tight tracking-tight text-[var(--bm-text)] sm:text-[20px]">Interview three independent café owners.</h2>
        <p className="m-0 mt-1 text-sm leading-relaxed text-[var(--bm-text)]">Confirm real behavior, not just interest.</p>
      </div>
      </div>
      <figcaption className="mt-3 px-1 text-sm leading-relaxed text-[var(--bm-text2)]">Sample project, not a live workspace. Actual product screen with fictional data.</figcaption>
      <ScreenPreviewButton scene="today" />
    </figure>
  );
}
