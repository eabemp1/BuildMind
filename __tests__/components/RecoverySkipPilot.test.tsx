// @vitest-environment jsdom
import React,{act} from "react";
import {createRoot,type Root} from "react-dom/client";
import {beforeEach,afterEach,describe,it,expect,vi} from "vitest";
import RecoverySkipPilot from "@/components/today/RecoverySkipPilot";
(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;
const P="aaaaaaaa-1111-4111-8111-111111111111",R="aaaaaaaa-2222-4222-8222-222222222222";
const action={taskTitle:"Exact task",stage:"Idea",dayKey:"2026-12-30",logRowId:R,recommendationId:R};
let host:HTMLDivElement,root:Root;const fetcher=vi.fn();
const resp=(v:unknown)=>new Response(JSON.stringify(v),{status:200});
const render=async(a=action)=>{await act(async()=>root.render(<RecoverySkipPilot projectId={P} action={a}/>));await act(async()=>{});};
beforeEach(()=>{vi.stubGlobal("React",React);vi.stubGlobal("fetch",fetcher);fetcher.mockReset();host=document.createElement("div");document.body.append(host);root=createRoot(host);});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();vi.unstubAllGlobals();vi.unstubAllEnvs();});
describe("private skip pilot UI",()=>{
 it("off renders nothing and sends no request",async()=>{vi.stubEnv("NEXT_PUBLIC_RECOVERY_SKIP_PILOT","");await render();expect(host.textContent).toBe("");expect(fetcher).not.toHaveBeenCalled();});
 it("requires explicit opt-in, then exposes explicit categories; no automatic skip",async()=>{
   vi.stubEnv("NEXT_PUBLIC_RECOVERY_SKIP_PILOT","1");fetcher.mockResolvedValueOnce(resp({ok:true,enabled:true,enrollment:null}));
   await render();expect(fetcher).toHaveBeenCalledTimes(1);expect(host.textContent).toContain("Join private pilot");
   fetcher.mockResolvedValueOnce(resp({ok:true,enabled:true,enrollment:{projectId:P,consentAt:"now",arm:null}}));
   await act(async()=>[...host.querySelectorAll("button")].find(b=>b.textContent==="Join private pilot")!.click());
   expect(JSON.parse(fetcher.mock.calls.at(-1)![1].body)).toEqual({kind:"enroll",projectId:P,consent:true});
   expect(host.textContent).toContain("Missing contacts or access");
   expect([...host.querySelectorAll("button")].find(b=>b.textContent==="Record this explicit skip")?.disabled).toBe(true);
 });
 it("explicit skip sends exact action/day and retries same operation without changing the task",async()=>{
   vi.stubEnv("NEXT_PUBLIC_RECOVERY_SKIP_PILOT","1");
   fetcher.mockResolvedValueOnce(resp({ok:true,enabled:true,enrollment:{projectId:P,consentAt:"now",arm:null}}));
   await render();
   const select=host.querySelector("select")!;
   await act(async()=>{Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value")!.set!.call(select,"time");select.dispatchEvent(new Event("change",{bubbles:true}));});
   const button=[...host.querySelectorAll("button")].find(b=>b.textContent==="Record this explicit skip")!;
   expect(button.disabled).toBe(false);
   fetcher.mockResolvedValueOnce(new Response(JSON.stringify({ok:false,error:"Try again"}),{status:503}));
   await act(async()=>button.click());
   const first=JSON.parse(fetcher.mock.calls.at(-1)![1].body);
   expect(first).toMatchObject({kind:"skip",projectId:P,...action,reason:"time"});
   fetcher.mockResolvedValueOnce(resp({ok:true,enabled:true,enrollment:{projectId:P,arm:"offer",offerReason:"time",assignedAt:"now"},skipped:true}));
   await act(async()=>button.click());
   expect(JSON.parse(fetcher.mock.calls.at(-1)![1].body)).toEqual(first);
   expect(host.textContent).toContain("A smaller next action");
   expect(host.textContent).toContain("No completion, XP or momentum was awarded");
 });
 it("holdout has no smaller-action offer, both arms can withdraw",async()=>{
   vi.stubEnv("NEXT_PUBLIC_RECOVERY_SKIP_PILOT","1");fetcher.mockResolvedValue(resp({ok:true,enabled:true,enrollment:{projectId:P,arm:"holdout",assignedAt:"now"},window:"pending"}));
   await render();expect(host.textContent).toContain("Keep using Today as usual");expect(host.textContent).not.toContain("A smaller next action");expect(host.textContent).toContain("Leave pilot");
 });
});
