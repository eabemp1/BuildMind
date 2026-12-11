import { normalizeVoiceClip } from "./voiceClipNormalize";
import type { VoiceReflectionDraft } from "./voiceReflectionDraft";

export type VoiceCheckinScope = { projectId: string; checkinId: string; dayKey: string };

export async function transcribeReflectionVoice(
  scope: VoiceCheckinScope, audio: Blob, signal: AbortSignal,
  deps = {
    normalize: normalizeVoiceClip,
    // Native Window.fetch must not be invoked with the dependency object as its receiver.
    fetcher: (...args: Parameters<typeof fetch>) => globalThis.fetch(...args),
    newId: () => crypto.randomUUID() as string,
  },
): Promise<VoiceReflectionDraft> {
  signal.throwIfAborted();
  const wav = await deps.normalize(audio, signal);
  signal.throwIfAborted();
  const response = await deps.fetcher("/api/reflections/voice", {
    method: "POST", cache: "no-store", signal, body: wav,
    headers: { "Content-Type": "audio/wav", "X-Voice-Project": scope.projectId, "X-Voice-Checkin": scope.checkinId,
      "X-Voice-Day": scope.dayKey, "X-Voice-Attempt": deps.newId() },
  });
  const payload: unknown = await response.json();
  if (!response.ok || !payload || typeof payload !== "object" || !("transcript" in payload)
      || typeof payload.transcript !== "string" || !payload.transcript.trim() || payload.transcript.length > 4000) {
    throw new Error("Could not prepare voice transcript.");
  }
  signal.throwIfAborted();
  // The founder, not an extraction model, chooses which words belong in each field.
  return { transcript: payload.transcript, action: "", outcome: "", takeaway: "" };
}
