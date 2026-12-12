import { inspectVoiceWav, type VoiceClip } from "./voiceTranscriptionBoundary";

const ENDPOINT = "https://api.openai.com/v1/audio/transcriptions";
const MODEL = "gpt-transcribe";

/** For a server integration only. Caller supplies the private key after pilot approval.
 * No automatic fallback, retry, logging, storage, task outcome, or summary. */
export function createVoiceOpenAITranscriber(options: { apiKey: string; transport: typeof fetch }) {
  if (typeof window !== "undefined") throw new Error("Voice transcription is server-only.");
  const { apiKey, transport } = options;
  if (!apiKey.trim()) throw new Error("Voice transcription is not configured.");
  return async (clip: VoiceClip, signal: AbortSignal): Promise<string> => {
    if (signal.aborted || inspectVoiceWav(clip) === null) throw new Error("Audio was not admitted.");
    const form = new FormData();
    form.set("model", MODEL);
    form.set("response_format", "json");
    const bytes = Uint8Array.from(clip.bytes);
    form.set("file", new Blob([bytes.buffer], { type: "audio/wav" }), "note.wav");
    try {
      const response = await transport(ENDPOINT, {
        method: "POST", headers: { Authorization: `Bearer ${apiKey}` },
        body: form, signal, cache: "no-store", redirect: "error",
      });
      if (signal.aborted || !response.ok) throw new Error("Unavailable");
      const payload: unknown = await response.json();
      if (!payload || typeof payload !== "object" || !("text" in payload)
        || typeof payload.text !== "string" || payload.text.length > 4000) throw new Error("Unavailable");
      return payload.text;
    } catch {
      throw new Error("Voice transcription unavailable.");
    }
  };
}
