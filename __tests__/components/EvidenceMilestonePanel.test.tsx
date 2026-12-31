// @vitest-environment jsdom
import React,{act} from "react";
import {createRoot} from "react-dom/client";
import {expect,it,vi} from "vitest";
import {EvidenceMilestonePanel} from "@/app/today/components/EvidenceMilestonePanel";
(globalThis as unknown as {IS_REACT_ACT_ENVIRONMENT:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
(globalThis as unknown as {React:typeof React}).React=React;
const data={state:"available",interview:{recordedAt:"2026-12-01T00:00:00Z"},decision:{decision:"stop"}};
const empty={state:"available",interview:null,decision:null};
it("shows explicit learnings, not verified traction; no stale owner/project evidence; retries failure",async()=>{
 let resolveOld!:(r:Response)=>void;
 const delayed=new Promise<Response>(r=>{resolveOld=r;});
 const fetcher=vi.fn().mockResolvedValueOnce(new Response(JSON.stringify(data))).mockReturnValueOnce(delayed)
 .mockResolvedValueOnce(new Response(null,{status:503})).mockResolvedValueOnce(new Response(JSON.stringify(empty)))
 .mockResolvedValueOnce(new Response(JSON.stringify({state:"inactive",interview:null,decision:null})));
 vi.stubGlobal("fetch",fetcher);
 const host=document.createElement("div");const root=createRoot(host);
 const render=async(u:string,p:string)=>act(async()=>root.render(<EvidenceMilestonePanel userId={u} projectId={p}/>));
 try{
  await render("a","one");
  expect(host.textContent).toContain("First customer interview recorded");expect(host.textContent).toContain("Stop this experiment");
  expect(host.textContent).toContain("not independently verified traction");
  await render("a","two");expect(host.textContent).not.toContain("First customer interview");
  await render("b","one");expect(host.textContent).toContain("Couldn't load");
  await act(async()=>resolveOld(new Response(JSON.stringify(data))));
  expect(host.textContent).not.toContain("First customer interview");
  await act(async()=>host.querySelector("button")?.click());expect(host.textContent).toContain("will appear here");
  await render("b","two");expect(host.textContent).toBe("");
 } finally {await act(async()=>root.unmount());vi.unstubAllGlobals();}
});
