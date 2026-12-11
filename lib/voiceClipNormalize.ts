const SAMPLE_RATE = 16_000;
const MAX_SECONDS = 30;
const MAX_INPUT_BYTES = 4 * 1024 * 1024;
type DecodedAudio = Pick<AudioBuffer, "duration" | "length" | "numberOfChannels" | "sampleRate" | "getChannelData">;

export function encodeVoiceWav(input: Float32Array): Blob {
  if (!input.length || input.length > SAMPLE_RATE * MAX_SECONDS) throw new Error("Invalid voice duration.");
  const buf = new ArrayBuffer(44 + input.length * 2);
  const view = new DataView(buf);
  const tag = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };
  tag(0, "RIFF"); view.setUint32(4, buf.byteLength - 8, true);
  tag(8, "WAVE"); tag(12, "fmt "); view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, SAMPLE_RATE, true); view.setUint32(28, SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  tag(36, "data"); view.setUint32(40, input.length * 2, true);
  for (let i = 0; i < input.length; i++) {
    // Audio is a reviewed recording, not evidence of completion. Prevent nonfinite samples.
    if (!Number.isFinite(input[i])) throw new Error("Invalid voice samples.");
    const amp = Math.max(-1, Math.min(1, input[i]));
    view.setInt16(44 + i * 2, Math.round(amp * (amp < 0 ? 32768 : 32767)), true);
  }
  return new Blob([buf], {type: "audio/wav"});
}

export async function normalizeVoiceClip(
  clip: Blob,
  signal: AbortSignal,
  decode: (buffer: ArrayBuffer) => Promise<DecodedAudio> = async buffer => {
    // Scope this to the client's private opt-in action; decode only, never play or send.
    const context = new OfflineAudioContext(1, 1, SAMPLE_RATE);
    return context.decodeAudioData(buffer);
  },
): Promise<Blob> {
  signal.throwIfAborted();
  if (!/^audio\/(webm|mp4|ogg|wav)(?:\s*;|$)/i.test(clip.type) || !clip.size || clip.size > MAX_INPUT_BYTES) {
    throw new Error("Unsupported or oversized voice recording.");
  }
  const buffer = await clip.arrayBuffer();
  signal.throwIfAborted();
  const decoded = await decode(buffer);
  signal.throwIfAborted();
  if (!Number.isInteger(decoded.length) || !Number.isInteger(decoded.numberOfChannels) ||
      !Number.isFinite(decoded.duration) || !Number.isFinite(decoded.sampleRate) ||
      decoded.length < 1 || decoded.numberOfChannels < 1 || decoded.numberOfChannels > 2 ||
      decoded.sampleRate < 8000 || decoded.sampleRate > 96_000 ||
      decoded.duration <= 0 || decoded.duration > MAX_SECONDS ||
      decoded.length / decoded.sampleRate > MAX_SECONDS) throw new Error("Invalid voice duration.");
  const channels = Array.from({length:decoded.numberOfChannels}, (_, i) => decoded.getChannelData(i));
  if (channels.some(channel => channel.length !== decoded.length)) throw new Error("Invalid voice channel.");
  const length = Math.max(1, Math.floor(decoded.length * SAMPLE_RATE / decoded.sampleRate));
  const samples = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const pos = i * decoded.sampleRate / SAMPLE_RATE;
    const a = Math.floor(pos);
    const b = Math.min(a + 1, decoded.length - 1);
    const weight = pos - a;
    let sum = 0;
    for (const ch of channels) sum += ch[a] * (1 - weight) + ch[b] * weight;
    samples[i] = sum / channels.length;
  }
  return encodeVoiceWav(samples);
}
