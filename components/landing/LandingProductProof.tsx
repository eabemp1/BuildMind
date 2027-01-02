"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

type Scene = "today" | "work" | "reflect";
const DESCRIPTIONS: Record<Scene, string> = {
  today: "BuildMind Today screen with a sample café owner's interview recommendation, first move and focus controls.",
  work: "BuildMind Work screen preparing a customer interview for a fictional café booking project.",
  reflect: "BuildMind Reflect screen asking what happened, with outcome choices and an evidence field.",
};

// A visual story, not a second app: the screen is drawn in native HTML so it
// remains crisp, theme-aware and readable. Only the decoration and scene
// layers move; the surrounding page and real controls remain stationary.
function ScreenMotion({ scene, children, note, companion, className = "" }: { scene: Scene; children: ReactNode; note?: ReactNode; companion?: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const layer = el.querySelector<HTMLElement>("[data-product-layer]");
    const signal = el.querySelector<HTMLElement>("[data-story-orbit]");
    const evidence = el.querySelector<HTMLElement>("[data-story-note]");
    const phone = el.querySelector<HTMLElement>("[data-hero-phone]");
    if (!layer) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    let listening = false;
    let observer: IntersectionObserver | null = null;
    const put = (target: HTMLElement | null, key: string, value: number, unit = "") => target?.style.setProperty(key, `${value.toFixed(3)}${unit}`);
    const paint = () => {
      frame = 0;
      if (reduced.matches) return;
      const rect = (scene === "today" ? layer.parentElement ?? el : el).getBoundingClientRect(), vh = window.innerHeight;
      const distance = Math.max(-1, Math.min(1, (rect.top + rect.height / 2 - vh / 2) / Math.max(1, (vh + rect.height) / 2)));
      const mobile = window.innerWidth < 640;
      const entering = distance >= 0, sign = entering ? 1 : -1;
      const normalized = Math.max(0, Math.min(1, (Math.abs(distance) - .12) / .63));
      const amount = normalized * normalized * (3 - 2 * normalized);
      // Today: float with a decision orbit; Work: rise out of a plane;
      // Reflect: turn in from the left, followed by the evidence receipt.
      // A generous central reading zone leaves every primary detail still.
      const values = scene === "today"
        ? {x: mobile ? -14 : -32, y: mobile ? 76 : 86, pitch: 18, yaw: -12, roll: -4, fade: .20, scale: .10}
        : scene === "work"
          ? {x: mobile ? 14 : 28, y: entering ? (mobile ? 140 : 180) : 80, pitch: entering ? 59 : 27, yaw: 7, roll: 2, fade: entering ? .48 : .18, scale: entering ? .30 : .10}
          : {x: entering ? (mobile ? -93 : -173) : -35, y: entering ? 102 : 70, pitch: 4, yaw: entering ? -66 : -29, roll: -5, fade: entering ? .50 : .22, scale: entering ? .28 : .12};
      put(layer, "--product-x", amount * sign * values.x, "px");
      put(layer, "--product-y", amount * sign * values.y, "px");
      put(layer, "--product-pitch", amount * sign * values.pitch, "deg");
      put(layer, "--product-depth", amount * sign * values.yaw, "deg");
      put(layer, "--product-tilt", amount * sign * values.roll, "deg");
      put(layer, "--product-opacity", 1 - amount * values.fade);
      put(layer, "--product-scale", 1 - amount * values.scale);
      // Only the tiny decorative decision signal makes a full turn.
      put(signal, "--story-turn", Math.max(0, Math.min(1, window.scrollY / (mobile ? 360 : 420))) * 360, "deg");
      put(signal, "--story-orbit-shift", distance * (mobile ? 14 : 38), "px");
      // The two physical hero devices move apart in depth as the reader scrolls.
      // Keep the phone within its reserved scene space and never cover the task.
      const drift = Math.max(0, Math.min(1, window.scrollY / (mobile ? 500 : 550)));
      if (scene === "today") {
        put(layer, "--product-y", -drift * (mobile ? 62 : 94), "px");
        put(layer, "--product-pitch", drift * -5, "deg");
        put(layer, "--product-depth", drift * 4, "deg");
        put(layer, "--product-opacity", 1 - drift * .08);
        put(layer, "--product-scale", 1 - drift * .035);
      }
      put(phone, "--hero-phone-y", drift * (mobile ? 20 : 36), "px");
      put(phone, "--hero-phone-turn", drift * -5, "deg");
      put(evidence, "--note-x", amount * sign * (mobile ? 7 : scene === "reflect" ? 31 : 24), "px");
      put(evidence, "--note-y", amount * sign * (mobile ? 17 : scene === "reflect" ? 36 : 48), "px");
      put(evidence, "--note-opacity", 1 - amount * .25);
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
      for (const key of ["--product-y","--product-x","--product-pitch","--product-depth","--product-tilt","--product-opacity","--product-scale"]) layer.style.removeProperty(key);
      for (const key of ["--story-turn","--story-orbit-shift"]) signal?.style.removeProperty(key);
      for (const key of ["--note-x","--note-y","--note-opacity"]) evidence?.style.removeProperty(key);
      for (const key of ["--hero-phone-y","--hero-phone-turn"]) phone?.style.removeProperty(key);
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
  }, [scene]);
  return (
    <div ref={ref} data-product-motion="" data-story-kind={scene} className={`bm-story-scene ${className}`}>
      <div className="bm-story-viewport">
      <div className="bm-story-aura" aria-hidden="true" />
      {scene === "today" ? (
        <div className="bm-decision-orbit" aria-hidden="true">
          <div className="bm-orbit-ring" />
          <div data-story-orbit="" className="bm-orbit-signal">
            <svg viewBox="0 0 42 42" fill="none" aria-hidden="true">
              <circle cx="21" cy="21" r="16" stroke="currentColor" strokeWidth="1.2" strokeDasharray="3 4" opacity=".6" />
              <path d="M21 8l3.6 8.4 9.2 1.2-7 6.1 2.1 9-7.9-4.7-7.9 4.7 2.1-9-7-6.1 9.2-1.2L21 8z" fill="currentColor" fillOpacity=".2" stroke="currentColor" strokeWidth="1.3" />
              <circle cx="21" cy="21" r="4" fill="currentColor"/>
            </svg>
          </div>
        </div>
      ) : <div className="bm-story-trail" aria-hidden="true"><span/><span/><span/></div>}
      <div data-product-layer="">{children}</div>
      </div>
      {companion && <div data-hero-phone="" className="bm-hero-phone">{companion}</div>}
      {note && <div data-story-note="" className="bm-story-note">{note}</div>}
    </div>
  );
}

/** An optional, read-only native image viewer: no fake workspace controls. */
export function ScreenPreviewButton({ scene, compact = false }: { scene: Scene; compact?: boolean }) {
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
      className={compact ? "studio-compact-preview" : "mx-auto flex min-h-11 items-center justify-center gap-2 rounded-md px-3 text-sm font-semibold text-[var(--bm-accent-text)] underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"}
      aria-label={`View actual ${scene[0].toUpperCase() + scene.slice(1)} screen`}>
      {compact ? (scene === "today" ? "Inspect original Today screen" : `View actual ${scene[0].toUpperCase() + scene.slice(1)} screen`) : "View actual screen"} <span aria-hidden="true">{compact?"→":"↗"}</span>
    </button>
    {compact && <noscript><a href={`/demo/product/${scene}.png`} className="studio-compact-preview">Inspect original screen →</a></noscript>}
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
          {scene === "today" && <source media="(max-width:680px)" srcSet="/demo/product/today-mobile.png" />}
          {/* eslint-disable-next-line @next/next/no-img-element -- local, unmodified capture, full-size on demand */}
          <img src={`/demo/product/${scene}.png`} alt={DESCRIPTIONS[scene]} className={`mx-auto block h-auto ${actual ? "w-auto max-w-none" : "max-w-full"}`} />
        </picture>
      </div>
    </dialog>}
  </>;
}



/** Native, read-only illustration of actual feature concepts. It is not the
 * pixel-exact app and its visible fields never pretend to be clickable. */
function NativeDevice({ scene, children, sidebar = false }: { scene: Scene; children: ReactNode; sidebar?: boolean }) {
  return (
    <div data-landing-device={scene} data-native-product={scene} className={`bm-native-device bm-native-device-${scene}`}>
      <div className="bm-native-shell">
        <div className="bm-native-chrome">
          <span className="bm-native-mark" aria-hidden="true"><span/><span/><span/></span>
          <span className="bm-native-brand">BuildMind <span aria-hidden="true">/</span> {scene === "today" ? "Today" : scene === "work" ? "Work" : "Reflect"}</span>
          <span className="bm-native-sample">Example</span>
        </div>
        {sidebar ? <div className="bm-native-workspace"><aside className="bm-native-sidebar" aria-hidden="true"><p>Café booking tool</p><span className="bm-sidebar-current">Today</span><span>Work</span><span>Progress</span><span>Projects</span><span>AI Coach</span></aside><div className="bm-native-body">{children}</div></div> : <div className="bm-native-body">{children}</div>}
      </div>
      {scene !== "reflect" && <div className="bm-native-laptop-base" aria-hidden="true"><span/></div>}
    </div>
  );
}

function StoryNote({ label, title, children }: { label: string; title: string; children?: ReactNode }) {
  return <>
    <div className="bm-note-rail"><span aria-hidden="true"/> <span>{label}</span></div>
    <p className="bm-note-title">{title}</p>
    {children && <div className="bm-note-detail">{children}</div>}
  </>;
}

export function ProductScreen({ scene, className = "", variant = "feature" }: { scene: "work" | "reflect"; className?: string; variant?: "feature" | "journey" }) {
  const work = scene === "work";
  return (
    <ScreenMotion scene={scene} className={className} note={work ? (
      <StoryNote label="Sample interview kit" title="Ask about the last booking.">
        {variant === "feature" ? <ol className="bm-note-list">
          <li>How did you handle your last reservation?</li>
          <li>Where did you record it, and who checked it?</li>
          <li>What happened the last time a booking was missed?</li>
        </ol> : <p>How did you handle your last reservation?</p>}
      </StoryNote>
    ) : (
      <StoryNote label="Example reported observation" title="An owner kept a paper booking log.">
        <p>A founder-reported observation, not a verified outcome.</p>
      </StoryNote>
    )}>
      <NativeDevice scene={scene}>
        {work ? <>
          <p className="bm-ui-kicker">Customer discovery</p>
          <p className="bm-ui-title">Start a customer interview</p>
          <dl className="bm-ui-fields">
            <div><dt>Who will you talk to?</dt><dd>Independent café owners</dd></div>
            <div><dt>What do you need to learn?</dt><dd>How café owners currently manage bookings</dd></div>
          </dl>
          <p className="bm-ui-receipt"><span aria-hidden="true">↳</span> Prepared interview workspace</p>
        </> : <>
          <p className="bm-ui-kicker">Decision loop</p>
          <p className="bm-ui-title">Close the loop</p>
          <p className="bm-ui-subtitle">Record the evidence from today’s work.</p>
          <div className="bm-ui-outcomes" aria-label="Illustrative outcome choices">
            <div><span aria-hidden="true">✓</span> Nailed it</div>
            <div><span aria-hidden="true">◐</span> Partly done</div>
            <div><span aria-hidden="true">×</span> Got blocked</div>
            <div className="bm-ui-outcome-selected"><span aria-hidden="true">✦</span> Learned something <small>Example</small></div>
          </div>
          <p className="bm-ui-receipt"><span aria-hidden="true">↳</span> What did you actually try?</p>
        </>}
      </NativeDevice>
    </ScreenMotion>
  );
}

export default function LandingProductProof() {
  return (
    <figure aria-labelledby="landing-proof-title" className="bm-hero-proof m-0 min-w-0">
      <div className="bm-proof-heading">
        <p className="m-0 flex items-center gap-2 text-xs font-semibold text-[var(--bm-text)]"><span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[var(--bm-accent)]" /> TODAY → REFLECT</p>
        <span className="text-[11px] font-medium uppercase tracking-wide text-[var(--bm-text2)]">Illustrative sample</span>
      </div>
      <ScreenMotion scene="today" companion={
        <NativeDevice scene="reflect">
          <p className="bm-ui-kicker">Example reflection</p>
          <p className="bm-ui-title">What actually happened?</p>
          <div className="bm-ui-outcomes" aria-label="Illustrative outcome choices">
            <div><span aria-hidden="true">✓</span> Nailed it</div>
            <div><span aria-hidden="true">◐</span> Partly done</div>
            <div><span aria-hidden="true">×</span> Got blocked</div>
            <div className="bm-ui-outcome-selected"><span aria-hidden="true">✦</span> Learned something</div>
          </div>
          <p className="bm-ui-receipt">An owner kept a paper booking log.</p>
          <p className="bm-hero-illustration-label">Fictional observation</p>
        </NativeDevice>
      }>
        <NativeDevice scene="today" sidebar>
          <p className="bm-ui-kicker">Recommended today <span>Validation</span></p>
          <h2 id="landing-proof-title" className="bm-ui-title bm-ui-today-title">Interview three independent café owners.</h2>
          <p className="bm-ui-subtitle">Confirm real behavior, not just interest.</p>
          <div className="bm-ui-next">
            <span className="bm-ui-next-icon" aria-hidden="true">↗</span>
            <div><p className="bm-ui-kicker">First move</p><p>Ask one owner how they handled their last booking.</p></div>
          </div>
          <div className="bm-ui-meta"><span><span aria-hidden="true">◷</span> 25 min focus</span><span><span aria-hidden="true">↳</span> Record what happened</span></div>
        </NativeDevice>
      </ScreenMotion>
      <div className="bm-proof-footer">
        <figcaption className="text-sm leading-relaxed text-[var(--bm-text2)]">Sample project, not a live workspace. Product illustration based on the actual screen.</figcaption>
        <ScreenPreviewButton scene="today" />
      </div>
    </figure>
  );
}
