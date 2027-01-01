// @vitest-environment jsdom
import React,{act} from "react";
import {createRoot,type Root} from "react-dom/client";
import {beforeEach,afterEach,describe,it,expect,vi} from "vitest";
import ReckoningPill from "@/components/ReckoningPill";
(globalThis as unknown as {IS_REACT_ACT_ENVIRONMENT:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
let host:HTMLDivElement,root:Root,fetchMock:ReturnType<typeof vi.fn>;
const row=(p:string)=>({id:p+"-review",project_id:p,milestone_id:p+"-goal",milestone_title_snapshot:p+" goal",days_stale_at_detection:30,status:"pending"});
const res=(x:unknown,status=200)=>new Response(JSON.stringify(x),{status});
const render=async(p:string)=>{await act(async()=>root.render(<ReckoningPill projectId={p}/>));};
const click=async(label:string)=>{const b=Array.from(host.querySelectorAll("button")).find(x=>x.textContent?.trim()===label);expect(b).toBeDefined();await act(async()=>b?.click());};
beforeEach(()=>{host=document.createElement("div");document.body.append(host);root=createRoot(host);fetchMock=vi.fn();vi.stubGlobal("fetch",fetchMock);});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();vi.unstubAllGlobals();});
describe("monthly review UI confirmation scope",()=>{
 it("never shows the prior project review when switching, including delayed fetch",async()=>{
  let finish!:(v:Response)=>void;
  fetchMock.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;})).mockResolvedValueOnce(res({ok:true,data:row("B")}));
  await render("A");await render("B");await act(async()=>finish(res({ok:true,data:row("A")})));
  await click("Reckoning");expect(host.textContent).toContain("B goal");expect(host.textContent).not.toContain("A goal");
 });
 it("sends the viewed review id; holds on unverified or stale response",async()=>{
  fetchMock.mockResolvedValueOnce(res({ok:true,data:row("A")})).mockResolvedValueOnce(res({ok:false,error:"Goal changed"},409));
  await render("A");await click("Reckoning");await click("Revive");
  const payload=JSON.parse(fetchMock.mock.calls[1][1].body);expect(payload).toEqual({project_id:"A",reckoning_id:"A-review",action:"revive"});
  expect(host.textContent).toContain("Goal changed");
  fetchMock.mockResolvedValueOnce(res({ok:true,data:{...row("A"),status:"revived"}}));await click("Revive");expect(host.querySelector("button")).toBeNull();
 });
});
