"use client";

import React, { type CSSProperties, useEffect, useId, useRef, useState } from "react";
import type { VoiceReflectionDraft } from "@/lib/voiceReflectionDraft";

const MAX_RECORDING_MS = 30_000;
export type ReviewAdapter = { disclosure: string; transcribe(audio: Blob, signal: AbortSignal): Promise<VoiceReflectionDraft>; onUseText(draft: VoiceReflectionDraft): boolean | void };
// Includes upload time on slower mobile links; the server keeps a separate short deadline.
const REVIEW_TIMEOUT_MS = 50_000;
type Stage = "idle" | "requesting" | "recording" | "finishing" | "review";

function tabHidden() {
  return document.visibilityState === "hidden";
}

function release(stream: MediaStream | null) {
  stream?.getTracks().forEach(track => track.stop());
}

/** Capture stays local until the founder explicitly requests transcription. Scope to one check-in. */
export function VoiceNoteCapture({ scope, review }: { scope: string; review?: ReviewAdapter }) {
  return <Capture key={scope} review={review} />;
}

function Capture({ review }: { review?: ReviewAdapter }) {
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
      setDraft(result);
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

  const button: CSSProperties = {
    minHeight: 44, padding: "8px 12px", borderRadius: 8, border: "1px solid var(--bm-border)",
    color: "var(--bm-text)", background: "var(--bm-surface)", fontSize: 13, fontWeight: 600,
    cursor: "pointer",
  };
  return (
    <section aria-label="Voice note" style={{ display: "grid", gap: 12, padding: 16, border: "1px solid var(--bm-border)", borderRadius: 12, color: "var(--bm-text)" }}>
      <p style={{ margin: 0, fontSize: 13, lineHeight: 1.5, color: "var(--bm-text2)" }}>
        Record up to 30 seconds of your own debrief, not a conversation.{" "}
        {review?.disclosure ?? "Audio stays in this tab and isn’t saved or sent."}
      </p>
      {error && <p role="alert" style={{ margin: 0, fontSize: 13 }}>{error}</p>}
      {stage === "requesting" && <p role="status">Waiting for microphone permission.</p>}
      {stage === "recording" && <p role="status">Microphone on. Recording up to 30 seconds.</p>}
      {stage === "finishing" && <p role="status">Finishing recording.</p>}
      {stage === "review" && playback && (
        <audio aria-label="Play your voice note" controls preload="metadata" src={playback} style={{ width: "100%" }} />
      )}
      {transcribing && <p role="status">Preparing editable text.</p>}
      {draft && review && (
        <fieldset style={{ minWidth: 0, display: "grid", gap: 8 }}>
          <legend>Review and edit your draft</legend>
          <p style={{ margin: 0, fontSize: 13 }}>Put what you want to keep into the fields below. Nothing saves until you submit your reflection.</p>
          {(["transcript", "action", "outcome", "takeaway"] as const).map(field => (
            <div key={field} style={{ display: "grid", gap: 4 }}>
              <label htmlFor={`${fieldId}-${field}`}>{field[0].toUpperCase() + field.slice(1)}</label>
              <textarea id={`${fieldId}-${field}`} value={draft[field]} maxLength={field === "transcript" ? 4000 : 1000}
                onChange={event => setDraft({ ...draft, [field]: event.target.value })} />
            </div>
          ))}
          <button type="button" style={button} disabled={!draft.transcript.trim()} onClick={() => {
            // Hand off edited text to a typed editor, never directly to a save endpoint.
            if (review.onUseText(draft) !== false) discard();
          }}>Use edited text</button>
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
