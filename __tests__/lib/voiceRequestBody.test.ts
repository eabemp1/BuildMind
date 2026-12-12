import { describe, expect, it } from "vitest";
import { readVoiceRequestBody, MAX_VOICE_UPLOAD_BYTES } from "@/lib/voiceRequestBody";

function make(chunks: Uint8Array[], headers: Record<string, string> = {}) {
  return new Request("http://localhost/voice", {
    method: "POST", headers: { "Content-Type": "audio/wav", ...headers },
    body: new ReadableStream({ start(c) { chunks.forEach(chunk => c.enqueue(chunk)); c.close(); } }),
    duplex: "half",
  } as RequestInit);
}

describe("bounded voice upload body", () => {
  it("accepts the full 30-second browser-normalized body, including streamed requests", async () => {
    const data = await readVoiceRequestBody(make([new Uint8Array(960_044)]));
    expect(data.ok && data.bytes.length).toBe(960_044);
  });
  it("rejects unsupported encoding, declared oversize, and actual oversize with no length header", async () => {
    expect(await readVoiceRequestBody(make([], { "Content-Type": "audio/mp4" }))).toEqual({ ok: false, status: 415 });
    expect(await readVoiceRequestBody(make([], { "Content-Encoding": "gzip" }))).toEqual({ ok: false, status: 415 });
    expect(await readVoiceRequestBody(make([], { "Content-Length": "2000000" }))).toEqual({ ok: false, status: 413 });
    expect(await readVoiceRequestBody(make([new Uint8Array(MAX_VOICE_UPLOAD_BYTES), Uint8Array.of(2)]))).toEqual({ ok: false, status: 413 });
  });
  it("rejects a malformed or mismatched declared length", async () => {
    expect(await readVoiceRequestBody(make([Uint8Array.of(1)], { "Content-Length": "2" }))).toEqual({ ok: false, status: 400 });
    expect(await readVoiceRequestBody(make([], { "Content-Length": "+12" }))).toEqual({ ok: false, status: 400 });
  });
});
