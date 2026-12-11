import { describe, expect, it, vi } from "vitest";
import { transcribeReflectionVoice } from "@/lib/voiceReflectionClient";
const scope = { projectId: "project", checkinId: "checkin", dayKey: "2026-12-11" };
const audio = new Blob(["synthetic"], { type: "audio/webm" });
const wav = new Blob(["normalized"], { type: "audio/wav" });
const signal = new AbortController().signal;
describe("reflection voice client", () => {
  it("normalizes audio and sends only after explicit invocation; keeps exact words and never saves", async () => {
    const normalize = vi.fn(async () => wav);
    const fetcher = vi.fn(async () => Response.json({ ok: true, transcript: "I did not get a reply." }));
    expect(await transcribeReflectionVoice(scope, audio, signal, { normalize, fetcher, newId: () => "attempt" }))
      .toEqual({ transcript: "I did not get a reply.", action: "", outcome: "", takeaway: "" });
    expect(fetcher).toHaveBeenCalledWith("/api/reflections/voice", expect.objectContaining({ method: "POST", body: wav, signal,
      headers: { "Content-Type": "audio/wav", "X-Voice-Project": "project", "X-Voice-Checkin": "checkin", "X-Voice-Day": "2026-12-11", "X-Voice-Attempt": "attempt" } }));
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("invokes native browser fetch on its global receiver after normalization", async () => {
    vi.stubGlobal("OfflineAudioContext", class {
      async decodeAudioData() {
        return { duration: 0.01, length: 160, numberOfChannels: 1, sampleRate: 16_000,
          getChannelData: () => new Float32Array(160) };
      }
    });
    const fetcher = vi.fn(function (this: unknown) {
      if (this !== globalThis) throw new TypeError("Illegal invocation");
      return Promise.resolve(Response.json({ ok: true, transcript: "Two replies." }));
    });
    vi.stubGlobal("fetch", fetcher);
    try {
      const draft = await transcribeReflectionVoice(scope, audio, signal);
      expect(draft.transcript).toBe("Two replies.");
      expect(fetcher).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("never uploads if the scope was cancelled during normalization", async () => {
    const control = new AbortController();
    const fetcher = vi.fn();
    const normalize = vi.fn(async () => { control.abort(); return wav; });
    await expect(transcribeReflectionVoice(scope, audio, control.signal, { normalize, fetcher, newId: () => "attempt" })).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });
});
