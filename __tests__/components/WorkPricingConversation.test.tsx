// @vitest-environment jsdom
import React,{act} from "react";
import {createRoot} from "react-dom/client";
import {it,expect,vi} from "vitest";
import ResultView from "@/components/work/ResultView";
import {SPEC_BY_ID} from "@/lib/work/registry";
const A="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",B="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const mock=vi.hoisted(()=>({project:"",api:vi.fn()}));
vi.mock("@/components/today/PublishPage",()=>({default:()=>null}));
vi.mock("@/lib/queries",()=>({useActiveProjectId:()=>mock.project}));
vi.mock("@/components/work/ui",async(importOriginal)=>({...await importOriginal<typeof import("@/components/work/ui")>(),api:mock.api}));
(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;
const item={id:"aaaaaaaa-1111-4111-8111-111111111111",project_id:A,updated_at:"2027-01-02T10:00:00Z",kind:"pricing_page",title:"Pricing draft",inputs:{},edits:{},status:"draft" as const,note:null,payload:{title:"Pricing draft",summary:"",variants:[],sections:[{heading:"Starter",body:"[add: price]"}],needs:[]}};
it("only records a real pricing conversation for a saved same-project draft, guards notes and never mutates pricing",async()=>{
 const host=document.createElement("div");document.body.append(host);const root=createRoot(host);mock.project=A;mock.api.mockClear();
 const back=vi.fn(),redo=vi.fn(),confirm=vi.spyOn(window,"confirm").mockReturnValue(false);
 const clip=Object.getOwnPropertyDescriptor(navigator,"clipboard");const writeText=vi.fn().mockRejectedValue(new Error("denied"));Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText}});
 const render=(record:any=item)=>act(async()=>root.render(<ResultView item={record} spec={SPEC_BY_ID[record.kind]} regenerating={false} onBack={back} onRegenerate={redo} onEditBrief={redo} onDeleted={redo}/>));
 const btn=(name:string)=>Array.from(host.querySelectorAll("button")).find(b=>b.textContent===name)!;
 const click=(name:string)=>act(async()=>btn(name).click());
 const field=(name:string)=>host.querySelector('[aria-label="'+name+'"]') as HTMLInputElement|HTMLTextAreaElement|HTMLSelectElement;
 const type=(name:string,value:string)=>act(async()=>{const el=field(name);const proto=el.tagName==="SELECT"?HTMLSelectElement.prototype:el.tagName==="TEXTAREA"?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,"value")!.set!.call(el,value);el.dispatchEvent(new Event(el.tagName==="SELECT"?"change":"input",{bubbles:true}));});
 try{
  await render({...item,id:null});expect(host.textContent).not.toContain("Open pricing conversation");
  await render();await click("Open pricing conversation");expect(btn("Review pricing notes").disabled).toBe(true);expect(field("Price and terms actually presented").value).toBe("");
  await type("What was their response?","expressed_interest");expect(btn("Review pricing notes").disabled).toBe(true);
  await type("Price and terms actually presented","GHS 50/month");await type("Past behavior or cost","Used paper before");await type("What did they say or do?","Asked how it works");
  expect(host.textContent).toContain("Stated willingness is not a sale");await click("Review pricing notes");const report=field("Pricing notes for reflection");expect(report.value).toContain("Expressed willingness to pay");expect(report.value).toContain("GHS 50/month");
  await click("Copy pricing notes");expect(writeText).toHaveBeenCalledWith(report.value);expect(document.activeElement).toBe(report);expect(host.textContent).toContain("Automatic copy failed");
  await click("Back");expect(back).not.toHaveBeenCalled();await click("Redo");expect(redo).not.toHaveBeenCalled();
  expect(window.dispatchEvent(new Event("beforeunload",{cancelable:true}))).toBe(false);
  await type("What was their response?","declined");expect(host.textContent).toContain("Do not assume lowering the price");expect(host.textContent).not.toContain("Automatic copy failed");
  mock.project=B;await render();expect(host.textContent).not.toContain("Open pricing conversation");mock.project=A;await render();await click("Open pricing conversation");expect(field("Price and terms actually presented").value).toBe("");expect(mock.api).not.toHaveBeenCalled();
 }finally{await act(async()=>root.unmount());host.remove();confirm.mockRestore();if(clip)Object.defineProperty(navigator,"clipboard",clip);else delete(navigator as any).clipboard;}
});
