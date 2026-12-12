export type VoiceScope = Readonly<{ ownerId: string; projectId: string; taskId: string; dayKey: string }>;
export type VoiceClip = Readonly<{ contentType: string; bytes: Uint8Array }>;
export type VoiceInput = Readonly<{
  requestedScope: VoiceScope;
  operationId: string;
  clip: VoiceClip;
  signal?: AbortSignal;
}>;

type Dependencies = {
  // These are trusted server callbacks, not client claims. No default implementation.
  enabled: boolean;
  authorize(scope: VoiceScope, signal: AbortSignal): Promise<VoiceScope | null>;
  reserveOnce(scope: VoiceScope, operationId: string, milliseconds: number, signal: AbortSignal): Promise<boolean>;
  transcribe(clip: VoiceClip, signal: AbortSignal): Promise<unknown>;
  timeoutMs?: number;
};
export type VoiceResult =
  | { ok: true; transcript: string }
  | { ok: false; code: "disabled" | "invalid" | "forbidden" | "unavailable" | "limited" | "cancelled" | "empty" };

const MIN_RATE = 8_000;
const MAX_RATE = 48_000;
const MAX_SECONDS = 30;
export const MAX_VOICE_BYTES = 44 + MAX_RATE * MAX_SECONDS * 2;

// Accept only canonical mono PCM16 WAV, not a renamed container or a caller's claimed duration.
// The capture client must decode/normalize its native WebM/MP4 in a future integration.
export function inspectVoiceWav({contentType, bytes}: VoiceClip): number | null {
  if (contentType !== "audio/wav" || bytes.byteLength <= 44 || bytes.byteLength > MAX_VOICE_BYTES) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (offset: number, value: string) => [...value].every((char, i) => bytes[offset + i] === char.charCodeAt(0));
  const u32 = (offset: number) => view.getUint32(offset, true);
  const u16 = (offset: number) => view.getUint16(offset, true);
  if (!tag(0, "RIFF") || !tag(8, "WAVE") || !tag(12, "fmt ") || !tag(36, "data")) return null;
  const rate = u32(24);
  const dataBytes = bytes.byteLength - 44;
  if (u32(4) !== bytes.byteLength - 8 || u32(16) !== 16 || u16(20) !== 1 || u16(22) !== 1 ||
      rate < MIN_RATE || rate > MAX_RATE || u32(28) !== rate * 2 || u16(32) !== 2 || u16(34) !== 16 ||
      u32(40) !== dataBytes || dataBytes % 2 !== 0 || dataBytes > rate * MAX_SECONDS * 2) return null;
  return Math.ceil(dataBytes * 500 / rate);
}

function validScope(s: VoiceScope) {
  if (![s.ownerId, s.projectId, s.taskId].every(v => typeof v === "string" && /^[A-Za-z0-9_-]{1,120}$/.test(v)) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(s.dayKey)) return false;
  const date = new Date(s.dayKey + "T00:00:00Z");
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === s.dayKey;
}
function sameScope(a: VoiceScope, b: VoiceScope) {
  return a.ownerId === b.ownerId && a.projectId === b.projectId && a.taskId === b.taskId && a.dayKey === b.dayKey;
}

export function createVoiceTranscriptionBoundary(deps: Dependencies) {
  const enabled = deps.enabled === true;
  const { authorize, reserveOnce, transcribe } = deps;
  const timeoutMs = Math.max(1, Math.min(10_000, deps.timeoutMs ?? 8_000));
  return async ({requestedScope, operationId, clip, signal}: VoiceInput): Promise<VoiceResult> => {
    if (!enabled) return {ok: false, code: "disabled"};
    if (signal?.aborted) return {ok: false, code: "cancelled"};
    if (!validScope(requestedScope) || !/^[A-Za-z0-9_-]{16,100}$/.test(operationId)) return {ok: false, code: "invalid"};
    const scope = Object.freeze({...requestedScope});
    const inputDuration = inspectVoiceWav(clip);
    if (inputDuration === null) return {ok: false, code: "invalid"};
    // Copy at admission so checked bytes cannot be changed during an awaited auth or quota decision.
    const admittedClip = {contentType: "audio/wav", bytes: Uint8Array.from(clip.bytes)};
    if (inspectVoiceWav(admittedClip) !== inputDuration) return {ok: false, code: "invalid"};

    const controller = new AbortController();
    let finish!: (r: VoiceResult) => void;
    const halted = new Promise<VoiceResult>(resolve => { finish = resolve; });
    const stop = (code: "cancelled" | "unavailable") => {
      finish({ok: false, code});
      controller.abort();
    };
    const onCancel = () => stop("cancelled");
    signal?.addEventListener("abort", onCancel, {once: true});
    const timer = setTimeout(() => stop("unavailable"), timeoutMs);
    try {
      const work = async (): Promise<VoiceResult> => {
        try {
          const verified = await authorize(scope, controller.signal);
          if (controller.signal.aborted) return {ok: false, code: "cancelled"};
          if (!verified || !sameScope(scope, verified)) return {ok: false, code: "forbidden"};
          const reserved = await reserveOnce(scope, operationId, inputDuration, controller.signal);
          if (controller.signal.aborted) return {ok: false, code: "cancelled"};
          if (reserved !== true) return {ok: false, code: "limited"};
          const output = await transcribe(admittedClip, controller.signal);
          if (controller.signal.aborted) return {ok: false, code: "cancelled"};
          if (typeof output !== "string" || output.length > 4000) return {ok: false, code: "unavailable"};
          const transcript = output.trim();
          // No summaries, inferred completion, or write to the typed draft on the server.
          return transcript ? {ok: true, transcript} : {ok: false, code: "empty"};
        } catch {
          // Never return audio, provider exception bodies, or raw metadata.
          return {ok: false, code: "unavailable"};
        }
      };
      return await Promise.race([halted, work()]);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onCancel);
    }
  };
}
