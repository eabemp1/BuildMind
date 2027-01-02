/**
 * Product photography: complete, unmodified viewport captures from an isolated
 * compiled BuildMind instance with synthetic data. The frames are decorative;
 * images are not interactive and text outside them remains readable at 320px.
 */
export function ProductScreen({ scene, className = "" }: { scene: "work" | "reflect"; className?: string }) {
  const phone = scene === "reflect";
  const alt = {
    work: "BuildMind Work screen preparing a customer interview for a fictional café booking project.",
    reflect: "BuildMind Reflect screen asking what happened, with outcome choices and an evidence field.",
  }[scene];
  return (
    <div className={`relative mx-auto min-w-0 ${phone ? "max-w-[250px] px-1 py-3 sm:py-4" : "w-full px-3 py-2 sm:px-7 sm:py-5"} ${className}`}>
      <div data-landing-device={scene} className={`relative origin-center ${phone ? "[transform:perspective(1000px)_rotateY(-8deg)_rotateX(2deg)_rotateZ(-6deg)]" : "[transform:perspective(1000px)_rotateY(7deg)_rotateX(2deg)_rotateZ(3deg)] sm:[transform:perspective(1200px)_rotateY(11deg)_rotateX(3deg)_rotateZ(4deg)]"}`}>
      <div className={`relative overflow-hidden bg-[#14171c] shadow-[0_24px_54px_-22px_rgba(0,0,0,.5)] ${phone ? "rounded-[24px] p-[7px]" : "rounded-[12px] p-[5px] sm:rounded-[17px] sm:p-[8px]"}`}>
        <div aria-hidden="true" className="absolute left-1/2 top-[2px] z-10 h-[3px] w-[3px] -translate-x-1/2 rounded-full bg-[#545a64]" />
        {/* eslint-disable-next-line @next/next/no-img-element -- fixed, same-origin, unmodified screenshot; no optimizer/server work. */}
        <img src={`/demo/product/${scene}.png`} alt={alt} width={phone ? 390 : 1440} height={phone ? 844 : 900} loading="lazy" decoding="async" className={`block h-auto w-full ${phone ? "rounded-[17px]" : "rounded-[6px] sm:rounded-[9px]"}`} />
      </div>
      {!phone && <div aria-hidden="true" className="relative mx-auto h-[6px] w-[106%] -translate-x-[2.8%] rounded-b-[50%] rounded-t-sm bg-gradient-to-b from-[#878d95] via-[#565b64] to-[#252a30] shadow-sm sm:h-[9px]"><div className="absolute left-1/2 top-0 h-[2px] w-1/6 -translate-x-1/2 rounded-b bg-[#252a30]" /></div>}
      </div>
    </div>
  );
}

function TodayDevice() {
  return (
    <div className="relative order-2 mx-auto w-full min-w-0 max-w-[220px] px-1 py-2 min-[360px]:max-sm:order-none sm:order-none sm:max-w-none sm:px-6 sm:py-4">
      <div data-landing-device="today" className="relative origin-center [transform:perspective(900px)_rotateY(-5deg)_rotateX(1deg)_rotateZ(-3.5deg)_scale(.95)] sm:[transform:perspective(1200px)_rotateY(-11deg)_rotateX(3deg)_rotateZ(-4deg)]">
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
    </div>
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
      <div className="grid min-w-0 items-center gap-3 min-[360px]:max-sm:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] sm:block">
      <TodayDevice />
      <div className="order-1 px-1 min-[360px]:max-sm:order-none sm:mt-5">
        <h2 id="landing-proof-title" className="m-0 text-lg font-semibold leading-tight tracking-tight text-[var(--bm-text)] sm:text-[20px]">Interview three independent café owners.</h2>
        <p className="m-0 mt-1 text-sm leading-relaxed text-[var(--bm-text)]">Confirm real behavior, not just interest.</p>
      </div>
      </div>
      <figcaption className="mt-3 px-1 text-[11px] leading-relaxed text-[var(--bm-text2)]">Sample project, not a live workspace. Actual product screen with fictional data.</figcaption>
    </figure>
  );
}
