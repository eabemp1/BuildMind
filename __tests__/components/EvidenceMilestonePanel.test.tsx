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

it("first booked event is actionable before the first recorded interview, but not when opted out",async()=>{
 const project="11111111-1111-4111-8111-111111111111",user="22222222-2222-4222-8222-222222222222",dayKey="2026-12-31";
 const cue={scope:{ownerId:user,projectId:project,dayKey},cue:{kind:"booked",evidenceId:project,experimentId:user,recordedAt:dayKey+"T00:00:00Z"}};
 const f=vi.fn((url:string)=>Promise.resolve(new Response(JSON.stringify(url.includes("/cue?")?cue:empty))));
 vi.stubGlobal("fetch",f);const host=document.createElement("div"),root=createRoot(host);
 try {
  await act(async()=>root.render(<EvidenceMilestonePanel userId={user} projectId={project} dayKey={dayKey}/>));
  expect(f.mock.calls.some(([url])=>url.includes("/cue?"))).toBe(false);
  await act(async()=>root.render(<EvidenceMilestonePanel userId={user} projectId={project} dayKey={dayKey} checkinDone/>));
  expect(host.textContent).toContain("You recorded a booked call");
  expect(host.textContent).not.toContain("First customer interview recorded");
  await act(async()=>root.render(<EvidenceMilestonePanel userId={user} projectId={project} dayKey={dayKey}/>));
  expect(host.textContent).not.toContain("You recorded a booked call");
 }finally{await act(async()=>root.unmount());vi.unstubAllGlobals();}
});
