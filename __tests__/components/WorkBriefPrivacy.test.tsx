// @vitest-environment jsdom
import React,{act} from "react";
import {createRoot} from "react-dom/client";
import {it,expect,vi} from "vitest";
import BriefForm from "@/components/work/BriefForm";
import {SPEC_BY_ID} from "@/lib/work/registry";
(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;
it("ignores and removes previous account's raw brief; uses selected project defaults; never writes raw brief to localStorage",async()=>{
 const host=document.createElement("div");document.body.append(host);const root=createRoot(host);const submitted=vi.fn();
 try{localStorage.setItem("bm_work_last_survey",JSON.stringify({learn:"PRIVATE prior account brief",audience:"PRIVATE prior audience"}));localStorage.setItem("bm_active_user_id","new-synthetic-owner");
 await act(async()=>root.render(<BriefForm spec={SPEC_BY_ID.survey} project={{name:"New owner",targetUsers:"NEW audience",problem:"",description:""}} busy={false} error="" onSubmit={submitted} onBack={()=>{}}/>));
 expect((host.querySelector("#f-learn") as HTMLInputElement).value).toBe("");expect((host.querySelector("#f-audience") as HTMLInputElement).value).toBe("NEW audience");expect(localStorage.getItem("bm_work_last_survey")).toBeNull();
 await act(async()=>root.render(<BriefForm key="saved" spec={SPEC_BY_ID.survey} project={null} given={{learn:"Owned saved brief",audience:"Owned audience"}} busy={false} error="" onSubmit={submitted} onBack={()=>{}}/>));
 await act(async()=>Array.from(host.querySelectorAll("button")).find(x=>x.textContent==="Prepare")!.click());
 expect(submitted).toHaveBeenCalledWith({learn:"Owned saved brief",audience:"Owned audience"});expect(localStorage.getItem("bm_work_last_survey")).toBeNull();
 }finally{await act(async()=>root.unmount());host.remove();localStorage.clear();}
});

it("late project default fills only untouched blank audience, never overwrites a typed choice",async()=>{
 const host=document.createElement("div");document.body.append(host);const root=createRoot(host);const submitted=vi.fn();
 const render=(project:any)=>act(async()=>root.render(<BriefForm spec={SPEC_BY_ID.survey} project={project} busy={false} error="" onSubmit={submitted} onBack={()=>{}}/>));
 const get=()=>host.querySelector("#f-audience") as HTMLInputElement;
 try{await render(null);expect(get().value).toBe("");await render({name:"Owned",targetUsers:"First verified audience",description:"",problem:""});expect(get().value).toBe("First verified audience");
 await act(async()=>{const input=get();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")!.set!.call(input,"Typed choice");input.dispatchEvent(new Event("input",{bubbles:true}));});
 await render({name:"Owned",targetUsers:"Updated project default",description:"",problem:""});expect(get().value).toBe("Typed choice");
 }finally{await act(async()=>root.unmount());host.remove();}
});

it("keeps a current private backup after preparation fails, rejects stale copy status and guards Back",async()=>{
 const host=document.createElement("div");document.body.append(host);const root=createRoot(host);
 const onBack=vi.fn(), onSubmit=vi.fn();const confirm=vi.spyOn(window,"confirm").mockReturnValue(false);
 const clipboard=Object.getOwnPropertyDescriptor(navigator,"clipboard");const writeText=vi.fn().mockRejectedValue(new Error("denied"));
 Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText}});
 const render=(error="")=>act(async()=>root.render(<BriefForm spec={SPEC_BY_ID.survey} project={{name:"Owned",targetUsers:"Founder",description:"",problem:""}} busy={false} error={error} onSubmit={onSubmit} onBack={onBack}/>));
 const click=(text:string)=>act(async()=>Array.from(host.querySelectorAll("button")).find(b=>b.textContent===text)!.click());
 const change=(v:string)=>act(async()=>{const el=host.querySelector("#f-learn") as HTMLInputElement;Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")!.set!.call(el,v);el.dispatchEvent(new Event("input",{bubbles:true}));});
 try{
  await render(); await click("Back");expect(onBack).toHaveBeenCalledTimes(1);expect(confirm).not.toHaveBeenCalled();
  await change("Test <literal> 你好");await click("Prepare");expect(onSubmit).toHaveBeenCalledWith({learn:"Test <literal> 你好",audience:"Founder"});
  await render("Could not reach BuildMind");
  const buttons=Array.from(host.querySelectorAll("button"));expect(buttons.findIndex(b=>b.textContent==="Prepare")).toBeLessThan(buttons.findIndex(b=>b.textContent==="Keep a copy of this brief"));
  await click("Keep a copy of this brief");
  const backup=host.querySelector('[aria-label="Unsaved brief backup"]') as HTMLTextAreaElement;expect(backup.readOnly).toBe(true);expect(backup.value).toContain("Test <literal> 你好");expect(backup.value).toContain("Founder");
  await click("Copy brief");expect(writeText).toHaveBeenCalledWith(backup.value);expect(host.textContent).toContain("Could not copy automatically");expect(document.activeElement).toBe(backup);
  await act(async()=>backup.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",ctrlKey:true,bubbles:true})));expect(onSubmit).toHaveBeenCalledTimes(1);
  await change("New answer");expect(backup.value).toContain("New answer");expect(backup.value).not.toContain("Test <literal>");expect(host.textContent).not.toContain("Could not copy automatically");
  let resolve!:()=>void;writeText.mockImplementationOnce(()=>new Promise<void>(r=>{resolve=r}));await click("Copy brief");await change("Newest answer");await act(async()=>resolve());expect(host.textContent).not.toContain("Copied the brief");
  await click("Back");expect(confirm).toHaveBeenCalledTimes(1);expect(onBack).toHaveBeenCalledTimes(1);expect(backup.value).toContain("Newest answer");
  confirm.mockReturnValue(true);await click("Back");expect(onBack).toHaveBeenCalledTimes(2);expect(localStorage.getItem("bm_work_last_survey")).toBeNull();
 }finally{await act(async()=>root.unmount());host.remove();confirm.mockRestore();if(clipboard)Object.defineProperty(navigator,"clipboard",clipboard);else delete (navigator as any).clipboard;}
});
