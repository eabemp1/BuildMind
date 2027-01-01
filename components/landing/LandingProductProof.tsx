// The image is a real crop of Today's compiled browser UI using an isolated,
// synthetic project. It is not a live workspace, fabricated traction or a mockup.
export default function LandingProductProof() {
  return (
    <figure className="m-0 min-w-0" aria-labelledby="landing-proof-title">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <p id="landing-proof-title" className="m-0 text-sm font-semibold text-[var(--bm-text)]">
          BuildMind in action
        </p>
        <span className="rounded-full border border-[var(--bm-border2)] px-2.5 py-1 text-xs font-medium text-[var(--bm-text2)]">
          Actual app · sample project
        </span>
      </div>
      <div className="grid min-w-0 items-center gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,176px)]">
        <div
          className="mx-auto w-full max-w-[330px] overflow-hidden rounded-2xl"
          style={{ background: "#09090A", border: "1px solid var(--bm-border2)", boxShadow: "0 12px 32px rgba(0,0,0,.18)" }}
        >
          {/* A native, explicitly sized image avoids image-optimizer CPU on
              first visit and prevents layout shift while it downloads. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/demo/buildmind-today-preview.webp"
            alt="Cropped actual BuildMind Today screen in a synthetic café project: interview three independent café owners, confirm real behavior, then start a 15-minute focus block."
            width={390}
            height={500}
            loading="eager"
            {...{ fetchpriority: "high" }}
            decoding="async"
            className="block h-auto w-full"
          />
        </div>
        <figcaption className="grid min-w-0 gap-3 text-sm leading-relaxed text-[var(--bm-text2)] sm:gap-4">
          <div className="border-b border-[var(--bm-border)] pb-3">
            <p className="mb-1 text-xs font-semibold uppercase tracking-wider text-[var(--bm-accent-text)]">01 · Decide</p>
            <p className="m-0">Interview three independent café owners.</p>
          </div>
          <div className="border-b border-[var(--bm-border)] pb-3">
            <p className="mb-1 text-xs font-semibold uppercase tracking-wider text-[var(--bm-accent-text)]">02 · Understand</p>
            <p className="m-0">Confirm real behavior, not just interest.</p>
          </div>
          <div>
            <p className="mb-1 text-xs font-semibold uppercase tracking-wider text-[var(--bm-accent-text)]">03 · Act</p>
            <p className="m-0">Start the focus block, then record what happens.</p>
          </div>
          <p className="m-0 text-xs text-[var(--bm-text3)]">Captured with synthetic data; cropped to the action area. Your own next step depends on your context.</p>
        </figcaption>
      </div>
    </figure>
  );
}
