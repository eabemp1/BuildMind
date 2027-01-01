// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TodayCompletion } from "@/app/today/components/TodayCompletion";
import { recordedCheckins, recordedReflections } from "@/lib/recordedProgress";
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as unknown as { React: typeof React }).React = React;

const owner="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",peer="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const project="11111111-1111-4111-8111-111111111111",other="22222222-2222-4222-8222-222222222222";
const day="2027-01-01",id="33333333-3333-4333-8333-333333333333";
const scope={ownerId:owner,projectId:project,dayKey:day};
function response(outcome:string, reflection=false, exact=scope){
 const checkins=recordedCheckins([{day_key:day,task_title:"Interview one café owner",outcome,created_at:"2027-01-01T10:00:00Z"}]);
 const reflections=reflection?recordedReflections([{day_key:day,id,outcome:"learned",today_action:"Test a different approach",what_learned:"People need booking reminders",created_at:"2027-01-01T10:30:00Z"}]):[];
 return new Response(JSON.stringify({scope:exact,checkins,reflections}),{status:200});
}
function mount(){const host=document.createElement("div");const root=createRoot(host);return {host,root};}
afterEach(()=>vi.unstubAllGlobals());
describe("Today recorded result",()=>{
 it.each([
  ["completed","Reported complete","Review the result"],
  ["partial","Reported partial progress","Choose one unfinished part"],
  ["blocked","Blocker recorded","Choose one small action"],
  ["learned","Learning recorded","Turn what you learned"],
 ])("shows genuine %s and scoped useful guidance, not an invented reward",async(outcome,label,next)=>{
  const fetcher=vi.fn().mockImplementation(()=>Promise.resolve(response(outcome)));vi.stubGlobal("fetch",fetcher);
  const {host,root}=mount();try{
   await act(async()=>root.render(<TodayCompletion {...scope}/>));
   expect(host.querySelector("h2")?.textContent).toBe(label);
   expect(host.textContent).toContain("Interview one café owner");expect(host.textContent).toContain(next);
   expect(host.textContent).toContain("not independent proof");expect(host.textContent).not.toContain("First task done");
   expect(host.querySelector("a")?.getAttribute("href")).toBe("/reflect?project="+project);
   expect(fetcher).toHaveBeenCalledTimes(1);expect(fetcher.mock.calls[0][0]).toContain("expectedOwner="+owner);
   expect(fetcher.mock.calls[0][1].method).toBeUndefined();
  }finally{await act(async()=>root.unmount());}
 });
 it("shows a later saved reflection separately, and revisit never writes or awards",async()=>{
  const fetcher=vi.fn().mockImplementation(()=>Promise.resolve(response("partial",true)));vi.stubGlobal("fetch",fetcher);
  for(let visit=0;visit<2;visit++){
   const {host,root}=mount();try{
    await act(async()=>root.render(<TodayCompletion {...scope}/>));
    expect(host.textContent).toContain("Reported partial progress");
    expect(host.textContent).toContain("Saved reflection · Learning recorded");
    expect(host.textContent).toContain("People need booking reminders");expect(host.textContent).toContain("shown separately");
    expect(host.textContent).toContain("Turn what you learned into a small test.");
    expect(host.querySelector("a")?.getAttribute("href")).toBe("/reflect?project="+project+"&reflectionId="+id);
   }finally{await act(async()=>root.unmount());}
  }
  expect(fetcher).toHaveBeenCalledTimes(2);expect(fetcher.mock.calls.every(c=>c[1].method===undefined)).toBe(true);
 });
 it("never exposes an old result after owner/project switch and rejects a mismatched response scope",async()=>{
  let resolveOld:(r:Response)=>void=()=>{};
  const fetcher=vi.fn().mockImplementationOnce(()=>new Promise<Response>(resolve=>{resolveOld=resolve;}))
    .mockResolvedValueOnce(response("completed",false,scope))
    .mockResolvedValueOnce(new Response(JSON.stringify({scope:{ownerId:peer,projectId:other,dayKey:day},checkins:[],reflections:[]})));
  vi.stubGlobal("fetch",fetcher);const {host,root}=mount();
  try{
   await act(async()=>root.render(<TodayCompletion {...scope}/>));
   expect(host.textContent).toContain("Checking today");
   await act(async()=>root.render(<TodayCompletion ownerId={peer} projectId={other} dayKey={day}/>));
   expect(host.textContent).toContain("unavailable");expect(host.textContent).not.toContain("Interview one café owner");
   await act(async()=>resolveOld(response("completed")));
   expect(host.textContent).not.toContain("Interview one café owner");
   await act(async()=>host.querySelector("button")?.click());
   expect(host.textContent).toContain("No confirmed check-in details");expect(host.querySelector("a")).toBeNull();
   expect(fetcher.mock.calls[0][1].signal.aborted).toBe(true);
  }finally{await act(async()=>root.unmount());}
 });
 it("handles unavailable read honestly; legacy/empty is not a completion or invitation to repeat a check-in",async()=>{
  const f=vi.fn().mockResolvedValueOnce(new Response(null,{status:503})).mockResolvedValueOnce(new Response(JSON.stringify({scope,checkins:[],reflections:[]})));
  vi.stubGlobal("fetch",f);const {host,root}=mount();
  try{
   await act(async()=>root.render(<TodayCompletion {...scope}/>));
   expect(host.textContent).toContain("couldn't confirm");expect(host.textContent).not.toContain("Reported complete");
   await act(async()=>host.querySelector("button")?.click());
   expect(host.textContent).toContain("No confirmed check-in details");expect(host.textContent).toContain("Nothing has been counted again.");
   expect(host.querySelector("a")).toBeNull();
  }finally{await act(async()=>root.unmount());}
 });
 it("only renders in the existing done branch and replay cannot award a new local completion",async()=>{
  const {readFileSync}=await import("node:fs");
  const source=readFileSync("app/today/page.tsx","utf8"),done=source.slice(source.indexOf("// ── Done state"),source.indexOf("// ── Greeting line"));
  expect(done).toContain("<TodayCompletion ownerId={owner.id} projectId={project.id} dayKey={dayKey}");
  expect(done).not.toContain("FinishExtras");expect(done).not.toContain("First task done.");
  expect(source).toContain('const newlyCompleted = selectedOutcome === "completed" && tcData.replayed !== true;');
  expect(source).toMatch(/if \(newlyCompleted\) \{\s*recordTaskCompletion\(\)/);
  expect(source).toMatch(/if \(newlyCompleted\) notifyReflectPending\(\)/);
 });
});
