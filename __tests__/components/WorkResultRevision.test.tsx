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
it("Redo and Edit brief disabled during regeneration or after local saved-draft mutation",async()=>{
 const host=document.createElement("div");document.body.append(host);const root=createRoot(host);const noop=()=>{};const item={id:"aaaaaaaa-1111-4111-8111-111111111111",kind:"survey",title:"Guide",inputs:{learn:"Test",audience:"Founders"},project_id:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",updated_at:"2026-12-30T10:00:00Z",payload:{title:"Guide",summary:"",variants:[],sections:[],needs:[]},edits:{},status:"draft" as const,note:null};
 const render=(regenerating:boolean)=>act(async()=>root.render(<ResultView item={item} spec={SPEC_BY_ID.survey} regenerating={regenerating} onRegenerate={noop} onEditBrief={noop} onBack={noop} onDeleted={noop}/>));
 const btn=(s:string)=>Array.from(host.querySelectorAll("button")).find(b=>b.textContent===s)!;
 try{await render(true);expect(btn("Edit brief").disabled).toBe(true);expect(btn("Preparing…").disabled).toBe(true);await render(false);expect(btn("Redo").disabled).toBe(false);await act(async()=>btn("Mark used").click());expect(btn("Redo").disabled).toBe(true);expect(btn("Edit brief").disabled).toBe(true);expect(host.textContent).toContain("Reopen this draft from your Library");}
 finally{await act(async()=>root.unmount());host.remove();}
});
