// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import ResultView from "@/components/work/ResultView";
import { SPEC_BY_ID } from "@/lib/work/registry";
const A="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", B="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const mocks = vi.hoisted(()=>({project:"",api:vi.fn()}));
vi.mock("@/components/today/PublishPage",()=>({default:()=>null}));
vi.mock("@/lib/queries",()=>({useActiveProjectId:()=>mocks.project}));
vi.mock("@/components/work/ui",async(importOriginal)=>({...await importOriginal<typeof import("@/components/work/ui")>(),api:mocks.api}));
(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;
const item={id:"aaaaaaaa-1111-4111-8111-111111111111",project_id:A,updated_at:"2027-01-02T10:00:00Z",kind:"whatsapp_message",title:"Invitation",inputs:{},edits:{},status:"draft" as const,note:null,payload:{title:"Invitation",summary:"",variants:[{id:"v1",label:"Short",text:"A draft invitation"}],sections:[],needs:[]}};
let host:HTMLDivElement, root:ReturnType<typeof createRoot>;
const back=vi.fn(), redo=vi.fn(), edit=vi.fn(), deleted=vi.fn();
beforeEach(()=>{mocks.project=A;vi.clearAllMocks();host=document.createElement("div");document.body.append(host);root=createRoot(host);});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();vi.restoreAllMocks();});
const render=(record:any=item)=>act(async()=>root.render(<ResultView item={record} spec={SPEC_BY_ID[record.kind]} regenerating={false} onRegenerate={redo} onEditBrief={edit} onBack={back} onDeleted={deleted}/>));
const btn=(s:string)=>Array.from(host.querySelectorAll("button")).find(b=>b.textContent===s)!;
const click=(s:string)=>act(async()=>btn(s).click());
function field(label:string):HTMLInputElement|HTMLTextAreaElement {
 const l=Array.from(host.querySelectorAll("label")).find(x=>x.textContent===label);
 return (l?.control ?? host.querySelector('[aria-label="'+label+'"]')) as HTMLInputElement|HTMLTextAreaElement;
}
const type=async(label:string,value:string)=>act(async()=>{const el=field(label);const proto=el.tagName==="TEXTAREA"?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,"value")!.set!.call(el,value);el.dispatchEvent(new Event("input",{bubbles:true}));});
describe("actual Work result outreach log",()=>{
 it("only opens for a saved same-project reach artifact, not local or foreign",async()=>{
   await render({...item,id:null});expect(host.textContent).not.toContain("Open outreach log");
   await render();expect(btn("Open outreach log")).toBeTruthy();
   await click("Open outreach log");await type("People contacted","2");
   mocks.project=B;await render();expect(host.textContent).not.toContain("Open outreach log");
   mocks.project=A;await render();await click("Open outreach log");expect(field("People contacted").value).toBe("");
   expect(mocks.api).not.toHaveBeenCalled();
 });
 it("keeps reported observations private, guards navigation, exposes recoverable copy failure",async()=>{
   const confirm=vi.spyOn(window,"confirm").mockReturnValue(false);
   const previous=Object.getOwnPropertyDescriptor(navigator,"clipboard");
   const writeText=vi.fn().mockRejectedValue(new Error("denied"));
   Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText}});
   try{
    await render();await click("Open outreach log");expect(btn("Review outreach notes").disabled).toBe(true);
    await type("People contacted","4");await type("People who replied","5");expect(btn("Review outreach notes").disabled).toBe(true);
    await type("People who replied","2");await type("People who agreed to a next step","1");await type("What did you observe?","Literal <text> 你好");expect(host.textContent).toContain("50.0%");expect(host.textContent).toContain("people who actually agreed");
    await click("Review outreach notes");const report=field("Outreach notes for reflection");expect(report.value).toContain("Founder-reported");expect(report.value).toContain("Literal <text> 你好");
    await click("Copy outreach notes");expect(writeText).toHaveBeenCalledWith(report.value);expect(document.activeElement).toBe(report);expect(host.textContent).toContain("Automatic copy failed");
    for(const label of ["Back","Edit brief","Redo","Delete"]){await click(label);}
    expect(confirm).toHaveBeenCalledTimes(4);expect(back).not.toHaveBeenCalled();expect(edit).not.toHaveBeenCalled();expect(redo).not.toHaveBeenCalled();expect(deleted).not.toHaveBeenCalled();
    expect(window.dispatchEvent(new Event("beforeunload",{cancelable:true}))).toBe(false);
    await type("People who agreed to a next step","0");expect(host.textContent).not.toContain("Automatic copy failed");
    await click("Review outreach notes");expect(field("Outreach notes for reflection").value).toContain("Explicitly agreed to a next step: 0");
    confirm.mockReturnValue(true);await click("Clear outreach log");expect(field("People contacted").value).toBe("");expect(window.dispatchEvent(new Event("beforeunload",{cancelable:true}))).toBe(true);
    expect(mocks.api).not.toHaveBeenCalled();
   }finally{if(previous)Object.defineProperty(navigator,"clipboard",previous);else delete (navigator as any).clipboard;}
 });
});
