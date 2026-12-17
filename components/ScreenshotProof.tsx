"use client";

import { useId, useRef, useState } from "react";
import { ImagePlus } from "lucide-react";
import { fingerprintBytes, metricsLine, readReflectionScreenshotText } from "@/lib/screenshotMetrics";

const MAX_BYTES = 8 * 1024 * 1024;

// The raw image stays in the browser. Only a reviewed excerpt and the existing
// deduplication fingerprint enter the draft, with no inferred result or count.
export default function ScreenshotProof({ canUse, replacing, onUse }: {
  canUse: boolean; replacing: boolean; onUse: (proof: string) => void;
}) {
  const input = useRef<HTMLInputElement | null>(null);
  const excerptId = useId();
  const edited = useRef(false);
  const [reading, setReading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [fingerprint, setFingerprint] = useState("");
  const [excerpt, setExcerpt] = useState("");
  const [added, setAdded] = useState(false);

  async function pick(file: File | undefined) {
    if (!file || reading) return;
    edited.current = false;
    setFingerprint(""); setExcerpt(""); setError(""); setAdded(false);
    if (!/^image\/(png|jpeg|webp)$/i.test(file.type)) { setError("Choose a PNG, JPG or WebP screenshot."); return; }
    if (!file.size || file.size > MAX_BYTES) { setError("Choose a non-empty screenshot up to 8 MB."); return; }
    setReading(true); setProgress(0);
    let hasFingerprint = false;
    try {
      const bytes = await file.arrayBuffer();
      setFingerprint(await fingerprintBytes(bytes));
      hasFingerprint = true;
      const { createWorker } = await import("tesseract.js");
      const worker = await createWorker("eng", 1, {
        workerPath: "/ocr/worker.min.js", corePath: "/ocr", langPath: "/ocr/lang", workerBlobURL: false, gzip: true,
        logger: (m: { status?: string; progress?: number }) => {
          if (m.status === "recognizing text" && typeof m.progress === "number") setProgress(Math.round(m.progress * 100));
        },
      });
      try {
        const { data } = await worker.recognize(new Blob([bytes], { type: file.type }));
        const result = readReflectionScreenshotText(data.text);
        if (!result.readable) setError("I couldn’t read the relevant message. Paste or type the reply below, or try a screenshot cropped to the message.");
        else if (!edited.current) setExcerpt([result.excerpt, metricsLine(result.metrics)].filter(Boolean).join("\n").slice(0, 460));
      } finally {
        await worker.terminate().catch(() => undefined);
      }
    } catch {
      setError(hasFingerprint
        ? "Screenshot reading is unavailable. Type the relevant part below or try again."
        : "I couldn’t open this screenshot. Choose it again or paste the reply in the proof field.");
    } finally {
      setReading(false);
    }
  }

  // Match the existing screenshot proof validator; do not change evidence trust.
  const longEnough = excerpt.replace(/[^a-z0-9]/gi, "").length >= 25;
  return (
    <div className="my-3">
      <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
      <button type="button" onClick={() => input.current?.click()} disabled={reading}
        className="inline-flex min-h-11 items-center gap-2 rounded-[var(--r-md)] border border-[var(--bm-border)] bg-[var(--bm-bg3)] px-3.5 text-sm font-medium text-[var(--bm-text)]">
        <ImagePlus size={16} aria-hidden="true" />{reading ? `Reading screenshot${progress ? ` ${progress}%` : "…"}` : "Add a screenshot"}
      </button>
      <p className="mt-2 text-xs leading-relaxed text-[var(--bm-text2)]">The image stays on this device. Remove names and phone numbers from the excerpt before saving. Only the text you approve is saved, not the image.</p>
      {reading && <p role="status" className="mt-2 text-sm text-[var(--bm-text2)]">Reading locally. You can type the excerpt below without waiting.</p>}
      {error && <p role="alert" className="mt-2 text-sm text-[var(--bm-text)]">{error}</p>}
      {fingerprint && (
        <div className="mt-3 grid gap-2 rounded-[var(--r-md)] bg-[var(--bm-bg3)] p-3.5 text-sm text-[var(--bm-text2)]">
          <label htmlFor={excerptId} className="font-medium text-[var(--bm-text)]">Screenshot excerpt</label>
          <textarea id={excerptId} rows={3} maxLength={460}
            className="w-full rounded-[var(--r-md)] border border-[var(--bm-border)] bg-[var(--bm-bg2)] p-2 text-[var(--bm-text)]"
            value={excerpt} onChange={e => { edited.current = true; setExcerpt(e.target.value); setAdded(false); }} />
          <p className="text-xs">{!canUse
            ? "Choose what the task produced below before using this excerpt."
            : !longEnough ? "Use at least 25 letters or numbers from the relevant part."
              : "A screenshot supports your report, but BuildMind doesn’t independently verify it."}</p>
          <div>
            <button type="button" disabled={!canUse || !longEnough || added}
              className="min-h-11 rounded-[var(--r-md)] bg-[var(--bm-accent)] px-3.5 text-sm font-bold text-[#151109] disabled:opacity-50"
              onClick={() => { onUse(`Screenshot ${fingerprint}: ${excerpt.trim()}`); setAdded(true); }}>
              {replacing && !added ? "Replace proof with this excerpt" : "Use this as my proof"}
            </button>
          </div>
          {added && <p role="status">Copied to the proof field. Review it before saving.</p>}
        </div>
      )}
    </div>
  );
}

