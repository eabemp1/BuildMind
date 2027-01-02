// @vitest-environment jsdom
import React,{act} from "react";
import {createRoot} from "react-dom/client";
import {it,expect,vi} from "vitest";
import ResultView from "@/components/work/ResultView";
import {SPEC_BY_ID} from "@/lib/work/registry";
vi.mock("@/components/today/PublishPage",()=>({default:()=>null}));
vi.mock("@/lib/queries",()=>({useActiveProjectId:()=>"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"}));
vi.mock("@/components/work/ui",async(importOriginal)=>({...await importOriginal<typeof import("@/components/work/ui")>(),api:vi.fn(async()=>({ok:true}))}));
(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;

it("keeps a local draft through a malformed rewrite and cancelled replacement",async()=>{
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const cancel = vi.spyOn(window,"confirm").mockReturnValue(false);
  const replace = vi.fn();
  const variant = {id:"v1",label:"Short",text:"Keep this wording",why:"Example"};
  const item = {
    id:null, kind:"whatsapp_message", title:"Invite", inputs:{}, edits:{}, status:"draft" as const, note:null,
    payload:{title:"Invite",summary:"",variants:[variant],sections:[],needs:[]}
  };
  const btn = (label:string) => Array.from(host.querySelectorAll("button")).find(b=>b.textContent===label)!;
  try {
    await act(async()=>root.render(<ResultView item={item} spec={SPEC_BY_ID.whatsapp_message} regenerating={false}
      onRegenerate={replace} onEditBrief={replace} onBack={replace} onDeleted={replace}/>));
    expect(btn("Download backup")).toBeTruthy();
    for (const label of ["Back","Redo","Edit brief","Discard"]) {
      await act(async()=>btn(label).click());
    }
    expect(replace).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledTimes(4);
    await act(async()=>host.querySelector<HTMLButtonElement>("details button")!.click());
    expect(host.querySelector("textarea")?.value).toBe(variant.text);
    expect(host.textContent).toContain("Your draft is unchanged");
    expect(window.dispatchEvent(new Event("beforeunload",{cancelable:true}))).toBe(false);
  } finally {
    await act(async()=>root.unmount());
    host.remove();
    cancel.mockRestore();
  }
  expect(window.dispatchEvent(new Event("beforeunload",{cancelable:true}))).toBe(true);
});
