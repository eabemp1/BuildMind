import { test } from "vitest";
import assert from "node:assert/strict";
import { normalizeVoiceClip } from "@/lib/voiceClipNormalize";
import { inspectVoiceWav } from "@/lib/voiceTranscriptionBoundary";
const decoded = {duration:1,length:24000,numberOfChannels:2,sampleRate:24000,
  getChannelData:(i:number) => new Float32Array(24000).fill(i ? -0.2 : 0.4)};
const clip = (type = "audio/webm;codecs=opus") => new Blob(["fixture"],{type});
for (const mime of ["audio/webm;codecs=opus", "audio/mp4"]) {
  test("normalize accepted native recorder MIME: " + mime, async ()=>{
    const out=await normalizeVoiceClip(clip(mime),new AbortController().signal,async()=>decoded);
    const bytes=Buffer.from(await out.arrayBuffer());
    assert.equal(inspectVoiceWav({contentType:out.type,bytes}),1000);
    assert.equal(bytes.readInt16LE(44),3277);
  });
}
test("unrecognized format and overlong decode reject", async()=>{
  await assert.rejects(()=>normalizeVoiceClip(clip("video/mp4"),new AbortController().signal,async()=>assert.fail()));
  await assert.rejects(()=>normalizeVoiceClip(clip(),new AbortController().signal,async()=>({...decoded,length:744000,duration:1})));
});
test("abort while decoding does not hand off audio", async()=>{
  const controller=new AbortController();
  await assert.rejects(()=>normalizeVoiceClip(clip(),controller.signal,async()=>{
    controller.abort();
    return decoded;
  }), {name:"AbortError"});
});
