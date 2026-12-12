import { test } from "vitest";
import assert from "node:assert/strict";
import { createVoiceTranscriptionBoundary, inspectVoiceWav } from "@/lib/voiceTranscriptionBoundary";
const scope = {ownerId:"fixture-owner",projectId:"fixture-project",taskId:"fixture-task",dayKey:"2026-12-11"};
function wav(samples = 8000, rate = 8000) {
  const bytes = Buffer.alloc(44 + samples * 2);
  bytes.write("RIFF"); bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write("WAVEfmt ", 8); bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(rate, 24); bytes.writeUInt32LE(rate * 2, 28);
  bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36); bytes.writeUInt32LE(samples * 2, 40);
  return {contentType:"audio/wav",bytes};
}
const request = () => ({requestedScope:scope,operationId:"fixture-request-0001",clip:wav()});
const mustNot = async () => { assert.fail("callback must not run"); };
test("strict canonical waveform, spoof and actual duration", () => {
  assert.equal(inspectVoiceWav(wav()), 1000);
  assert.equal(inspectVoiceWav(wav(240000)), 30000);
  assert.equal(inspectVoiceWav(wav(240001)), null);
  const malformed = wav();
  malformed.bytes.writeUInt32LE(1, 40);
  assert.equal(inspectVoiceWav(malformed), null);
  assert.equal(inspectVoiceWav({...wav(),contentType:"audio/webm"}), null);
});
test("default closed and malformed dates rejected before dependencies", async () => {
  const deps = {enabled:false,authorize:mustNot,reserveOnce:mustNot,transcribe:mustNot};
  assert.deepEqual(await createVoiceTranscriptionBoundary(deps)(request()),{ok:false,code:"disabled"});
  const bad = {...request(),requestedScope:{...scope,dayKey:"2026-02-31"}};
  assert.deepEqual(await createVoiceTranscriptionBoundary({...deps,enabled:true})(bad),{ok:false,code:"invalid"});
});
test("wrong authoritative scope denied; quota refusal cannot call provider", async () => {
  const run = createVoiceTranscriptionBoundary({enabled:true,authorize:async()=>({...scope,taskId:"wrong"}),reserveOnce:mustNot,transcribe:mustNot});
  assert.deepEqual(await run(request()),{ok:false,code:"forbidden"});
  const limited = createVoiceTranscriptionBoundary({enabled:true,authorize:async()=>scope,reserveOnce:async()=>false,transcribe:mustNot});
  assert.deepEqual(await limited(request()),{ok:false,code:"limited"});
});
test("one reservation, same operation replay cannot rerun; validated bytes copied", async () => {
  const data = request(); let count = 0; const calls = new Set<string>();
  const run = createVoiceTranscriptionBoundary({enabled:true,authorize:async()=>{data.clip.bytes[44]=255;return scope;},
    reserveOnce:async(_scope,id,duration)=>{
      assert.equal(duration,1000);
      if(calls.has(id)) return false;
      calls.add(id);return true;
    },
    transcribe:async clip=>{count++;assert.equal(clip.bytes[44],0);return "  I did not send anything.  ";}});
  assert.deepEqual(await run(data),{ok:true,transcript:"I did not send anything."});
  assert.deepEqual(await run(data),{ok:false,code:"limited"});
  assert.equal(count,1);
});
test("timed-out auth cannot later reserve or transcribe", async () => {
  let resolve!: (s: typeof scope) => void;
  const run=createVoiceTranscriptionBoundary({enabled:true,authorize:()=>new Promise(r=>{resolve=r;}),reserveOnce:mustNot,transcribe:mustNot,timeoutMs:2});
  assert.deepEqual(await run(request()),{ok:false,code:"unavailable"});
  resolve(scope);
  await new Promise(r=>setTimeout(r,0));
});
test("cancellation suppresses provider text even if provider ignores signal", async () => {
  const abort=new AbortController();
  const run=createVoiceTranscriptionBoundary({enabled:true,authorize:async()=>scope,reserveOnce:async()=>true,
    transcribe:async(_clip,signal)=>{abort.abort(); assert.equal(signal.aborted,true); return "private";}});
  assert.deepEqual(await run({...request(),signal:abort.signal}),{ok:false,code:"cancelled"});
});
test("provider faults, blank and oversized output are sanitized without fallback", async () => {
  const deps={enabled:true,authorize:async()=>scope,reserveOnce:async()=>true};
  const go=(transcribe:()=>Promise<unknown>)=>createVoiceTranscriptionBoundary({...deps,transcribe})(request());
  assert.deepEqual(await go(async()=>{throw Error("secret payload");}),{ok:false,code:"unavailable"});
  assert.deepEqual(await go(async()=>"  "),{ok:false,code:"empty"});
  assert.deepEqual(await go(async()=>"x".repeat(4001)),{ok:false,code:"unavailable"});
});
