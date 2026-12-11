import { describe, expect, it, vi } from "vitest";
import { createVoiceOpenAITranscriber } from "@/lib/voiceOpenAITranscription";

function clip() {
  const bytes=new Uint8Array(44+160);
  const v=new DataView(bytes.buffer);
  const tag=(start:number,s:string)=>bytes.set(new TextEncoder().encode(s),start);
  tag(0,"RIFF"); tag(8,"WAVE"); tag(12,"fmt "); tag(36,"data");
  v.setUint32(4,bytes.length-8,true); v.setUint32(16,16,true);
  v.setUint16(20,1,true); v.setUint16(22,1,true);
  v.setUint32(24,16000,true); v.setUint32(28,32000,true);
  v.setUint16(32,2,true); v.setUint16(34,16,true); v.setUint32(40,160,true);
  return {contentType:"audio/wav",bytes};
}
const signal=()=>new AbortController().signal;
describe("offline OpenAI Voice adapter contract", () => {
  it("makes one fixed endpoint request with a validated WAV and preserves negation", async () => {
    const transport=vi.fn<[input: RequestInfo | URL, init?: RequestInit], Promise<Response>>().mockResolvedValue(Response.json({text:"I didn’t send it. Nobody paid."}));
    const call=createVoiceOpenAITranscriber({apiKey:"synthetic",transport});
    expect(await call(clip(),signal())).toEqual("I didn’t send it. Nobody paid.");
    expect(transport).toHaveBeenCalledOnce();
    const [url,init]=transport.mock.calls[0];
    expect(url).toBe("https://api.openai.com/v1/audio/transcriptions");
    const form=init!.body as FormData;
    expect(form.get("model")).toBe("gpt-transcribe");
    expect(form.get("response_format")).toBe("json");
    expect(form.get("file")).toMatchObject({name:"note.wav",type:"audio/wav",size:204});
    expect(init).toMatchObject({method:"POST",redirect:"error",cache:"no-store"});
  });
  it("does not contact a transport on aborted or invalid audio", async () => {
    const transport=vi.fn<[input: RequestInfo | URL, init?: RequestInit], Promise<Response>>();
    const call=createVoiceOpenAITranscriber({apiKey:"synthetic",transport});
    const scope=new AbortController(); scope.abort();
    await expect(call(clip(),scope.signal)).rejects.toThrow("not admitted");
    await expect(call({...clip(),contentType:"audio/mpeg"},signal())).rejects.toThrow("not admitted");
    expect(transport).not.toHaveBeenCalled();
  });
  it("does not retry or disclose provider details on error", async () => {
    const transport=vi.fn<[input: RequestInfo | URL, init?: RequestInit], Promise<Response>>().mockResolvedValue(Response.json({error:"private provider data"},{status:429}));
    const call=createVoiceOpenAITranscriber({apiKey:"synthetic",transport});
    await expect(call(clip(),signal())).rejects.toThrow(/^Voice transcription unavailable\.$/);
    expect(transport).toHaveBeenCalledOnce();
  });
});
