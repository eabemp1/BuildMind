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
