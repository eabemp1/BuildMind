"use client";

import React, { type CSSProperties, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Keyboard, Mic } from "lucide-react";
import { applyVoiceDraft, REFLECTION_VOICE_DESTINATIONS, REFLECTION_VOICE_FIELD_LIMIT, suggestVoiceReflectionFields, type TypedReflectionDraft, type VoiceReflectionDraft } from "@/lib/voiceReflectionDraft";

const MAX_RECORDING_MS = 30_000;
const PRIMARY_DESTINATIONS = ["action", "outcome", "takeaway"] as const;
type Transfer = { focus: keyof TypedReflectionDraft; keepDraft: boolean };
export type ReviewAdapter = {
  disclosure: string;
  transcribe(audio: Blob, signal: AbortSignal): Promise<VoiceReflectionDraft>;
  typedDraft?: TypedReflectionDraft;
  onUseText(draft: VoiceReflectionDraft): boolean | void | Transfer;
};
// Includes upload time on slower mobile links; the server keeps a separate short deadline.
const REVIEW_TIMEOUT_MS = 50_000;
type Stage = "idle" | "requesting" | "recording" | "finishing" | "review";
type VoiceInput = { scope: string; review: ReviewAdapter };

export function ReflectionInputMode({ voice, children }: { voice?: VoiceInput; children: ReactNode }) {
  if (!voice) return <>{children}</>;
  return <ScopedInputMode key={voice.scope} voice={voice}>{children}</ScopedInputMode>;
}

function ScopedInputMode({ voice, children }: { voice: VoiceInput; children: ReactNode }) {
  const [mode, setMode] = useState<"type" | "mic">("type");
  const [keepDraft, setKeepDraft] = useState(false);
  const typeButton = useRef<HTMLButtonElement>(null);
  const typePanel = useRef<HTMLDivElement>(null);
  const focusNext = useRef<Transfer["focus"]>();
  useEffect(() => {
    if (mode !== "type" || !focusNext.current) return;
    const field = typePanel.current?.querySelector<HTMLElement>(
      `[data-reflection-field="${focusNext.current}"]`,
    );
    focusNext.current = undefined;
    (field ?? typeButton.current)?.focus();
  }, [mode]);
  const panel = useId();
  const modes = [{ id: "type", label: "Type", Icon: Keyboard }, { id: "mic", label: "Mic", Icon: Mic }] as const;
  return (
    <div>
      <div role="group" aria-label="Reflection input mode" style={{
        display: "inline-flex", gap: 4, padding: 3, marginBottom: 12, borderRadius: 999,
        border: "1px solid var(--bm-border)", background: "var(--bm-bg2)",
      }}>
        {modes.map(({ id, label, Icon }) => (
          <button key={id} ref={id === "type" ? typeButton : undefined} type="button"
            aria-pressed={mode === id} aria-controls={panel} onClick={() => setMode(id)}
            style={{
              minHeight: 44, padding: "0 13px", display: "inline-flex", alignItems: "center", gap: 6,
              borderRadius: 999, border: 0, font: "inherit", fontSize: 13, fontWeight: mode === id ? 700 : 500,
              color: mode === id ? "var(--bm-text)" : "var(--bm-text2)", cursor: "pointer",
              background: mode === id ? "var(--bm-accent-dim)" : "transparent",
            }}>
            <Icon size={15} aria-hidden="true" />{label}
          </button>
        ))}
      </div>
      <div id={panel}>
        {mode === "type" && <div ref={typePanel}>{children}</div>}
        {(mode === "mic" || keepDraft) && (
          <div hidden={mode !== "mic"} style={{ marginBottom: 12 }}>
            <VoiceNoteCapture scope={voice.scope} compact onReset={() => setKeepDraft(false)} review={{ ...voice.review,
              onUseText: (draft) => {
                const result = voice.review.onUseText(draft);
                if (result === false) return false;
                const textInFields = [draft.action, draft.outcome, draft.takeaway, draft.blocker ?? ""];
                const unplaced = suggestVoiceReflectionFields(draft.transcript).unassigned
                  .some(fragment => !textInFields.some(value => value.includes(fragment)));
                const pending = (typeof result === "object" && result.keepDraft) || unplaced;
                setKeepDraft(pending);
                if (typeof result === "object") focusNext.current = result.focus;
                else typeButton.current?.focus();
                setMode("type");
                return pending ? false : undefined;
              },
            }} />
          </div>
        )}
      </div>
    </div>
  );
}

function RecordingIndicator() {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const start = performance.now();
    const tick = setInterval(() => setElapsed(Math.min(30, Math.floor((performance.now() - start) / 1000))), 200);
    return () => clearInterval(tick);
  }, []);
  return (
    <div aria-hidden="true" style={{
      display: "flex", alignItems: "center", gap: 12, minHeight: 34,
      color: "var(--bm-accent)", fontWeight: 700, fontVariantNumeric: "tabular-nums",
    }}>
      <span data-voice-wave style={{ display: "inline-flex", alignItems: "center", gap: 4, height: 30 }}>
        {[9, 17, 12, 24, 15, 20, 10].map((height, index) => (
          <i key={index} className="bm-reflect-wave-bar" style={{
            display: "block", width: 3, height, borderRadius: 9, background: "currentColor",
            animationDelay: `${index * -90}ms`,
          }} />
        ))}
      </span>
      <span>0:{String(elapsed).padStart(2, "0")}</span>
    </div>
  );
}

function tabHidden() {
  return document.visibilityState === "hidden";
}

function release(stream: MediaStream | null) {
  stream?.getTracks().forEach(track => track.stop());
}

/** Capture stays local until the founder explicitly requests transcription. Scope to one check-in. */
export function VoiceNoteCapture({ scope, review, compact = false, onReset }: {
  scope: string; review?: ReviewAdapter; compact?: boolean; onReset?: () => void;
}) {
  return <Capture key={scope} review={review} compact={compact} onReset={onReset} />;
}

function Capture({ review, compact, onReset }: { review?: ReviewAdapter; compact: boolean; onReset?: () => void }) {
  const [stage, setStage] = useState<Stage>("idle");
  const fieldId = useId();
  const [error, setError] = useState("");
  const [playback, setPlayback] = useState<string>();
  const [draft, setDraft] = useState<VoiceReflectionDraft>();
  const [transcribing, setTranscribing] = useState(false);
  const audio = useRef<Blob | undefined>(undefined);
  const pending = useRef<AbortController | undefined>(undefined);
  const reviewTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const generation = useRef(0);
  const stream = useRef<MediaStream | null>(null);
  const requestingMic = useRef(false);
  const current = useRef<MediaRecorder | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const preview = useRef<string | undefined>(undefined);

  function clearTimer() {
    clearTimeout(timer.current);
    timer.current = undefined;
  }

  function dispose() {
    ++generation.current;
    requestingMic.current = false;
    pending.current?.abort();
    pending.current = undefined;
    clearTimeout(reviewTimer.current);
    audio.current = undefined;
    clearTimer();
    const recorder = current.current;
    current.current = null;
    if (recorder && recorder.state !== "inactive") {
      try { recorder.stop(); } catch { /* Tracks are still released. */ }
    }
    release(stream.current);
    stream.current = null;
    if (preview.current) URL.revokeObjectURL(preview.current);
    preview.current = undefined;
  }

  useEffect(() => {
    const onHidden = () => {
      if (tabHidden() && (requestingMic.current || current.current)) {
        discard();
        setError("Recording was cancelled when you left this tab. You can try again or type your note.");
      }
    };
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      document.removeEventListener("visibilitychange", onHidden);
      dispose();
    };
  }, []);

  function discard() {
    onReset?.();
    dispose();
    setPlayback(undefined);
    setDraft(undefined);
    setTranscribing(false);
    setStage("idle");
    setError("");
  }

  function finish() {
    clearTimer();
    if (!current.current || current.current.state === "inactive") return;
    setStage("finishing");
    timer.current = setTimeout(() => {
      discard();
      setError("The recording couldn’t finish. Try again or type your note.");
    }, 2_000);
    try {
      current.current.stop();
      release(stream.current);
      stream.current = null;
    } catch {
      discard();
      setError("The recording couldn’t finish. Try again or type your note.");
    }
  }

  async function record() {
    discard();
    const attempt = generation.current;

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("Recording isn’t supported in this browser. You can still type your note.");
      return;
    }
    if (tabHidden()) {
      setError("Return to this tab before recording. You can still type your note.");
      return;
    }
    requestingMic.current = true;
    setStage("requesting");
    try {
      const media = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      if (generation.current !== attempt) {
        release(media);
        return;
      }
      if (tabHidden()) {
        release(media);
        discard();
        setError("Recording was cancelled when you left this tab. You can try again or type your note.");
        return;
      }
      requestingMic.current = false;
      stream.current = media;
      const recorder = new MediaRecorder(media);
      current.current = recorder;
      const chunks: Blob[] = [];
      recorder.addEventListener("dataavailable", (event: BlobEvent) => {
        if (generation.current === attempt && event.data.size > 0) chunks.push(event.data);
      });
      recorder.addEventListener("stop", () => {
        if (generation.current !== attempt) return;
        clearTimer();
        release(stream.current);
        stream.current = null;
        current.current = null;
        if (!chunks.length) {
          setStage("idle");
          setError("No audio came through. Try again or type your note.");
          return;
        }
        audio.current = new Blob(chunks, { type: recorder.mimeType });
        preview.current = URL.createObjectURL(audio.current);
        setPlayback(preview.current);
        setStage("review");
      }, { once: true });
      recorder.addEventListener("error", () => {
        if (generation.current !== attempt) return;
        discard();
        setError("The recording stopped unexpectedly. Try again or type your note.");
      }, { once: true });
      recorder.start();
      setStage("recording");
      timer.current = setTimeout(finish, MAX_RECORDING_MS);
    } catch (cause) {
      if (generation.current !== attempt) return;
      discard();
      const denied = cause instanceof DOMException && cause.name === "NotAllowedError";
      setError(denied
        ? "Microphone access was denied. You can still type your note."
        : "The microphone couldn’t start. Try again or type your note.");
    }
  }

  async function makeDraft() {
    if (!review || !audio.current || pending.current) return;
    const attempt = generation.current;
    const controller = new AbortController();
    pending.current = controller;
    setError("");
    setTranscribing(true);
    const isCurrent = () => generation.current === attempt && pending.current === controller;
    reviewTimer.current = setTimeout(() => {
      if (!isCurrent()) return;
      pending.current = undefined;
      controller.abort();
      setTranscribing(false);
      setError("Transcription timed out. Try again or type your note.");
    }, REVIEW_TIMEOUT_MS);
    try {
      const result = await review.transcribe(audio.current, controller.signal);
      if (!isCurrent()) return;
      if (!result.transcript.trim()) {
        setError("No clear words came through. Record again or type your note.");
        return;
      }
      if (!compact) {
        setDraft(result);
      } else {
        const suggested = suggestVoiceReflectionFields(result.transcript);
        const blocker = result.blocker?.trim() ? result.blocker : suggested.blocker;
        setDraft({
          ...result,
          action: result.action.trim() ? result.action : suggested.action,
          outcome: result.outcome.trim() ? result.outcome : suggested.outcome,
          takeaway: result.takeaway.trim() ? result.takeaway : suggested.takeaway,
          ...(blocker ? { blocker } : {}),
        });
      }
    } catch {
      if (isCurrent()) setError("Transcription didn’t finish. Try again or type your note.");
    } finally {
      if (isCurrent()) {
        pending.current = undefined;
        clearTimeout(reviewTimer.current);
        setTranscribing(false);
      }
    }
  }

  const destinations = compact && (draft?.blocker !== undefined || review?.typedDraft?.blocker !== undefined)
    ? [...PRIMARY_DESTINATIONS, "blocker"] as const
    : PRIMARY_DESTINATIONS;

  function destinationStatus(field: keyof typeof REFLECTION_VOICE_DESTINATIONS, value: string) {
    const existing = review?.typedDraft?.[REFLECTION_VOICE_DESTINATIONS[field].field]?.trim();
    if (existing === undefined) return "Stays in Mic. Choose Got blocked or Partly done to add a blocker.";
    if (existing === value) return "Already in Type.";
    if (existing) return "Already filled. Your typed text stays.";
    return value.length > REFLECTION_VOICE_FIELD_LIMIT ? "Shorten to 500 characters to add this." : "Will fill in Type.";
  }

  const button: CSSProperties = {
    minHeight: 44, padding: "8px 12px", borderRadius: 8, border: "1px solid var(--bm-border)",
    color: "var(--bm-text)", background: "var(--bm-surface)", fontSize: 13, fontWeight: 600,
    cursor: "pointer",
  };
  return (
    <section aria-label="Voice note" className={compact ? "bm-reflect-capture" : undefined} style={{ display: "grid",
      gap: compact ? 8 : 12, padding: compact ? 12 : 16, border: "1px solid var(--bm-border)", borderRadius: 12, color: "var(--bm-text)",
    }}>
      {compact && <style>{`
        @media (prefers-reduced-motion: no-preference) {
          .bm-reflect-capture, .bm-reflect-capture fieldset { animation: bm-reflect-enter 160ms ease-out both; }
          .bm-reflect-wave-bar { animation: bm-reflect-pulse 660ms ease-in-out infinite alternate; }
        }
        @keyframes bm-reflect-enter { from { opacity: 0; transform: translateY(3px); } to { opacity: 1; transform: translateY(0); } }
        @keyframes bm-reflect-pulse { from { transform: scaleY(.45); } to { transform: scaleY(1); } }
      `}</style>}
      <p style={{ margin: 0, fontSize: 13, lineHeight: 1.5, color: "var(--bm-text2)" }}>
        Record up to 30 seconds of your own debrief, not a conversation.{" "}
        {review?.disclosure ?? "Audio stays in this tab and isn’t saved or sent."}
      </p>
      {error && <p role="alert" style={{ margin: 0, fontSize: 13 }}>{error}</p>}
      {stage === "requesting" && <p role="status">Waiting for microphone permission.</p>}
      {stage === "recording" && <p role="status">Microphone on. Recording up to 30 seconds.</p>}
      {compact && stage === "recording" && <RecordingIndicator />}
      {stage === "finishing" && <p role="status">Finishing recording.</p>}
      {stage === "review" && playback && (
        <audio aria-label="Play your voice note" controls preload="metadata" src={playback} style={{ width: "100%" }} />
      )}
      {transcribing && <p role="status">Preparing editable text.</p>}
      {draft && review && (
        <fieldset style={{ minWidth: 0, display: "grid", gap: 8,
          ...(compact ? { margin: 0, padding: "8px 0 0", border: 0 } : {}),
        }}>
          <legend>Review and edit your draft</legend>
          <p style={{ margin: 0, fontSize: 13 }}>{compact
            ? "Your note is split into suggested fields below. Add them together, then review or edit before saving. Unsorted text stays in your transcript."
            : "Put what you want to keep into the fields below. Nothing saves until you submit your reflection."}</p>
          {(compact ? [...destinations, "transcript"] as const : ["transcript", ...destinations] as const).map(field => {
            const row = (
            <div key={field} style={{ display: "grid", gap: 4 }}>
              <label htmlFor={`${fieldId}-${field}`}>{compact && field !== "transcript"
                ? REFLECTION_VOICE_DESTINATIONS[field].label
                : field[0].toUpperCase() + field.slice(1)}</label>
              <textarea id={`${fieldId}-${field}`} value={draft[field] ?? ""} maxLength={field === "transcript" ? 4000 : 1000}
                rows={compact ? (field === "transcript" ? 3 : 2) : undefined}
                style={compact ? { boxSizing: "border-box", width: "100%", resize: "vertical", padding: 8,
                  background: "var(--bm-bg2)", color: "var(--bm-text)", border: "1px solid var(--bm-border)",
                  borderRadius: 8, font: "inherit",
                } : undefined}
                onChange={event => setDraft({ ...draft, [field]: event.target.value })} />
              {compact && field !== "transcript" && review.typedDraft && draft[field]?.trim() && (
                <p style={{ margin: 0, fontSize: 12, color: "var(--bm-text2)" }}>
                  {destinationStatus(field, draft[field].trim())}
                </p>
              )}
              {compact && field === "transcript" && <>
                <div role="group" aria-label="Copy transcript to a draft field"
                  style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {destinations.map(key => (
                    <button key={key} type="button" style={button}
                      disabled={!draft.transcript.trim() || draft.transcript.trim().length > REFLECTION_VOICE_FIELD_LIMIT || Boolean(draft[key]?.trim())}
                      onClick={() => setDraft({ ...draft, [key]: draft.transcript.trim() })}>Copy to {REFLECTION_VOICE_DESTINATIONS[key].label}</button>
                  ))}
                </div>
                {draft.transcript.trim().length > REFLECTION_VOICE_FIELD_LIMIT &&
                  <p style={{ margin: 0, fontSize: 12 }}>Shorten the transcript or paste an excerpt into a draft field below.</p>}
              </>}
            </div>
            );
            return compact && field === "transcript"
              ? <details key={field} style={{ color: "var(--bm-text2)" }}>
                  <summary style={{ minHeight: 44, display: "list-item", alignContent: "center", cursor: "pointer" }}>
                    Transcript and manual copy
                  </summary>
                  {row}
                </details>
              : row;
          })}
          {compact && review.typedDraft && !applyVoiceDraft(review.typedDraft, draft).added &&
            <p style={{ margin: 0, fontSize: 13, color: "var(--bm-text2)" }}>
              Nothing new can be added. Your suggestions stay here so you can edit or copy them.
            </p>}
          <button type="button" style={button}
            disabled={compact && review.typedDraft
              ? !applyVoiceDraft(review.typedDraft, draft).added
              : !draft.transcript.trim()} onClick={() => {
            // Hand off edited text to a typed editor, never directly to a save endpoint.
            if (review.onUseText(draft) !== false) discard();
          }}>{compact ? "Add to reflection" : "Use edited text"}</button>
        </fieldset>
      )}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        {stage === "idle" && <button type="button" style={button} onClick={record}>Record a short note</button>}
        {stage === "recording" && <button type="button" style={button} onClick={finish}>Stop recording</button>}
        {(stage === "requesting" || stage === "recording" || stage === "finishing") &&
          <button type="button" style={button} onClick={discard}>Cancel recording</button>}
        {stage === "review" && <>
          {review && !draft && <button type="button" style={button} disabled={transcribing} onClick={makeDraft}>Prepare editable transcript</button>}
          <button type="button" style={button} onClick={record}>Record again</button>
          <button type="button" style={button} onClick={discard}>Discard recording</button>
        </>}
      </div>
    </section>
  );
}
