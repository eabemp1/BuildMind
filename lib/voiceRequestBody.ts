// At most 30 seconds of mono 16 kHz PCM16 plus the canonical WAV header.
// The parser checks transport size; inspectVoiceWav still validates actual audio.
export const MAX_VOICE_UPLOAD_BYTES = 44 + 16_000 * 30 * 2;
const MAX_READ_MS = 40_000;
type ReadResult = { ok: true; bytes: Uint8Array } | { ok: false; status: 400 | 408 | 413 | 415 };

export async function readVoiceRequestBody(request: Request): Promise<ReadResult> {
  if (request.headers.get("content-type") !== "audio/wav" ||
    ![null, "identity"].includes(request.headers.get("content-encoding"))) return { ok: false, status: 415 };
  const length = request.headers.get("content-length");
  if (length !== null && !/^\d+$/.test(length)) return { ok: false, status: 400 };
  const declared = length === null ? null : Number(length);
  if (declared !== null && declared > MAX_VOICE_UPLOAD_BYTES) return { ok: false, status: 413 };
  if (!request.body) return { ok: false, status: 400 };
  if (request.signal.aborted) return { ok: false, status: 408 };

  const reader = request.body.getReader();
  const buf = new Uint8Array(declared ?? MAX_VOICE_UPLOAD_BYTES);
  let stop!: () => void;
  const stopped = new Promise<"stopped">(resolve => { stop = () => resolve("stopped"); });
  const timer = setTimeout(stop, MAX_READ_MS);
  request.signal.addEventListener("abort", stop, { once: true });
  let offset = 0;
  let finished = false;
  try {
    while (true) {
      const part = await Promise.race([stopped, reader.read()]);
      if (part === "stopped") return { ok: false, status: 408 };
      if (part.done) { finished = true; break; }
      offset += part.value.byteLength;
      if (offset > MAX_VOICE_UPLOAD_BYTES) return { ok: false, status: 413 };
      if (offset > buf.byteLength) return { ok: false, status: 400 };
      buf.set(part.value, offset - part.value.byteLength);
    }
    if (offset < 45 || (declared !== null && offset !== declared)) return { ok: false, status: 400 };
    return { ok: true, bytes: buf.subarray(0, offset) };
  } catch {
    return { ok: false, status: 400 };
  } finally {
    clearTimeout(timer);
    request.signal.removeEventListener("abort", stop);
    if (!finished) void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
