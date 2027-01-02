// @vitest-environment jsdom
import React,{act} from "react";
import {createRoot} from "react-dom/client";
import {it,expect,vi} from "vitest";
import InterviewStarter from "@/components/work/InterviewStarter";
import {interviewStarterPayload} from "@/lib/work/interviewStarter";
(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;
const P="aaaaaaaa-1111-4111-8111-111111111111",W="aaaaaaaa-2222-8222-8222-222222222222";
it("real private starter preview → first answer → explicit saved guide, with no raw answer transmission",async()=>{
 const host=document.createElement("div");document.body.append(host);const root=createRoot(host);const calls:any[]=[];const onBack=vi.fn();
 const fetcher=vi.fn(async(_url:any,opts:any)=>{const body=JSON.parse(opts.body);calls.push(body);return Response.json({ok:true,created:true,item:{id:W,project_id:P,kind:"survey",inputs:{audience:body.audience,learn:body.learn},payload:interviewStarterPayload(body)}});});
 vi.stubGlobal("fetch",fetcher);
 const click=async(text:string)=>act(async()=>Array.from(host.querySelectorAll("button")).find(b=>b.textContent===text)!.click());
 try{
  await act(async()=>root.render(<InterviewStarter projectId={P} project={{name:"Alpha",targetUsers:"Founders",problem:"Workflow"}} evidenceEnabled={false} saveEnabled onBack={onBack}/>));
  expect((host.querySelector('[aria-label="Interview audience"]') as HTMLInputElement).value).toBe("Founders");expect(fetcher).not.toHaveBeenCalled();
  await click("Open interview workspace");expect(host.querySelectorAll('textarea[aria-label^="Response to prompt"]')).toHaveLength(6);expect(fetcher).not.toHaveBeenCalled();
  const response=host.querySelector('[aria-label="Response to prompt 1"]') as HTMLTextAreaElement;
  await act(async()=>{Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value")!.set!.call(response,"PRIVATE RAW ANSWER");response.dispatchEvent(new Event("input",{bubbles:true}));});
  expect(host.textContent).toContain("1 of 6 prompts answered");
  await click("Save guide (not answers)");expect(calls).toEqual([{projectId:P,audience:"Founders",learn:"Workflow"}]);
  expect(response.value).toBe("PRIVATE RAW ANSWER");expect(host.textContent).toContain("Guide saved in your Work library");expect(host.textContent).not.toContain("Link one anonymized observation");
  expect(host.textContent).toContain("Nothing here marks your Today task complete.");
  const confirm=vi.spyOn(window,"confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  try {
    await click("Back to Work");
    expect(onBack).not.toHaveBeenCalled();
    expect(response.value).toBe("PRIVATE RAW ANSWER");
    await click("Back to Work");
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledTimes(2);
  } finally { confirm.mockRestore(); }
 }finally{await act(async()=>root.unmount());host.remove();vi.unstubAllGlobals();}
});
