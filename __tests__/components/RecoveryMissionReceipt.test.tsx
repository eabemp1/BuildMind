// @vitest-environment jsdom
import React,{act} from "react";
import {createRoot,type Root} from "react-dom/client";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import RecoveryModeCard from "@/components/RecoveryModeCard";
vi.mock("framer-motion",async()=>{
 const r=await import("react");const cache:Record<string,React.ComponentType<any>>={};
 return {motion:new Proxy(cache,{get:(target,tag:string)=>(target[tag]??=r.forwardRef<HTMLElement,Record<string,unknown>>(({initial,animate,transition,whileHover,whileTap,...props},ref)=>r.createElement(tag,{...props,ref})))})};
});
(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;
const P="aaaaaaaa-1111-4111-8111-111111111111",Q="aaaaaaaa-2222-4222-8222-222222222222",R="aaaaaaaa-3333-4333-8333-333333333333";
const packet=(projectId=P)=>({ok:true,recoveryActive:true,projectId,missionId:R,recoveryTrigger:"inactivity",resetMission:{task:"Write the interview question",rationale:"Start with one question",estimatedMinutes:5}});
let host:HTMLDivElement,root:Root;const done=vi.fn(),dismiss=vi.fn(),fetcher=vi.fn();
const respond=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status});
const btn=(text:string)=>[...host.querySelectorAll("button")].find(b=>b.textContent?.trim()===text)!;
const mount=async(projectId=P,offer=false)=>{await act(async()=>root.render(<RecoveryModeCard projectId={projectId} offerInactivityRecovery={offer} onComplete={done} onDismiss={dismiss}/>));await act(async()=>{});};
beforeEach(()=>{vi.stubGlobal("React",React);vi.stubGlobal("fetch",fetcher);fetcher.mockReset().mockResolvedValue(respond(packet()));host=document.createElement("div");document.body.append(host);root=createRoot(host);done.mockReset();dismiss.mockReset();});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();vi.unstubAllGlobals();});
describe("recovery mission real card",()=>{
 it("renders persisted mission and does not POST or complete on load",async()=>{
   await mount();expect(host.textContent).toContain("Write the interview question");
   expect(fetcher).toHaveBeenCalledTimes(1);expect(fetcher.mock.calls[0][0]).toContain(P);
   expect(btn("Done — I finished it").disabled).toBe(true);expect(done).not.toHaveBeenCalled();
 });
 it("requires note and commits exact completed mission only after server confirmation",async()=>{
   await mount();
   const input=host.querySelector("textarea")!;
   await act(async()=>{
     Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value")!.set!.call(input,"I wrote one question");
     input.dispatchEvent(new Event("input",{bubbles:true}));
   });
   expect(btn("Done — I finished it").disabled).toBe(false);
   fetcher.mockResolvedValueOnce(respond({ok:true,missionId:R,outcome:"completed",momentumScore:100,momentumDelta:1}));
   await act(async()=>btn("Done — I finished it").click());
   expect(JSON.parse(fetcher.mock.calls.at(-1)![1].body)).toEqual({projectId:P,missionId:R,outcome:"completed",evidence:"I wrote one question"});
   expect(done).toHaveBeenCalledWith(100);expect(host.textContent).toContain("Momentum +1.");expect(host.textContent).not.toContain("Momentum +4.");
 });
 it("records partial distinctly without completion or fabricated score",async()=>{
   await mount();
   fetcher.mockResolvedValueOnce(respond({ok:true,missionId:R,outcome:"partial",momentumScore:40,momentumDelta:0}));
   await act(async()=>btn("Partly done").click());
   expect(JSON.parse(fetcher.mock.calls.at(-1)![1].body)).toEqual({projectId:P,missionId:R,outcome:"partial",evidence:""});
   expect(done).not.toHaveBeenCalled();expect(dismiss).toHaveBeenCalledTimes(1);
 });
 it("failed receipt leaves evidence controls visible and permits retry",async()=>{
   await mount();
   fetcher.mockResolvedValueOnce(respond({ok:false},503));await act(async()=>btn("Blocked").click());
   expect(host.textContent).toContain("Outcome not confirmed");
   expect(btn("Blocked").disabled).toBe(false);expect(dismiss).not.toHaveBeenCalled();
 });
 it("legacy offer needs a separate explicit start, never auto POST",async()=>{
   fetcher.mockReset().mockResolvedValueOnce(respond({ok:true,recoveryActive:false,offerInactivityRecovery:true}));
   await mount(P,true);expect(fetcher).toHaveBeenCalledTimes(1);expect(btn("Start recovery")).toBeDefined();
   fetcher.mockResolvedValueOnce(respond(packet()));await act(async()=>btn("Start recovery").click());
   expect(JSON.parse(fetcher.mock.calls.at(-1)![1].body)).toEqual({projectId:P,trigger:"inactivity"});
   expect(host.textContent).toContain("Write the interview question");
 });
 it("drops a late old-project mission after switching",async()=>{
   let resolveOld:(v:Response)=>void=()=>{};fetcher.mockReset().mockImplementationOnce(()=>new Promise<Response>(r=>{resolveOld=r;})).mockResolvedValueOnce(respond({...packet(Q),resetMission:{task:"New project task",rationale:"Scoped",estimatedMinutes:5}}));
   await mount(P);await mount(Q);await act(async()=>resolveOld(respond(packet(P))));
   expect(host.textContent).toContain("New project task");expect(host.textContent).not.toContain("Write the interview question");
 });
});
