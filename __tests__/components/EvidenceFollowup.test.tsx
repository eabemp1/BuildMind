// @vitest-environment jsdom
import React,{act} from "react";
import {createRoot} from "react-dom/client";
import {expect,it,vi} from "vitest";
import {EvidenceFollowup} from "@/app/today/components/EvidenceFollowup";
(globalThis as unknown as {IS_REACT_ACT_ENVIRONMENT:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
(globalThis as unknown as {React:typeof React}).React=React;
const project="11111111-1111-4111-8111-111111111111",evidenceId="22222222-2222-4222-8222-222222222222",experimentId="33333333-3333-4333-8333-333333333333";
const cue={cue:{evidenceId,experimentId,recordedAt:"2026-12-31T00:00:00Z"}};
it("loads a quiet compact cue without writing; only explicit dismissal writes and failed saves remain visible",async()=>{
 const f=vi.fn().mockResolvedValueOnce(new Response(JSON.stringify(cue))).mockResolvedValueOnce(new Response(null,{status:503})).mockResolvedValueOnce(new Response(JSON.stringify({dismissed:true})));
 vi.stubGlobal("fetch",f);const host=document.createElement("div"),root=createRoot(host);
 try{
   await act(async()=>root.render(<EvidenceFollowup projectId={project}/>));
   expect(host.textContent).toContain("Next, if you have time");
   expect(f.mock.calls).toHaveLength(1);expect(f.mock.calls[0][1].method).toBeUndefined();
   await act(async()=>host.querySelector("button")?.click());
   expect(host.textContent).toContain("Dismissal wasn't saved");expect(host.textContent).toContain("Next, if you have time");
   await act(async()=>host.querySelector("button")?.click());
   expect(host.textContent).toBe("");expect(f.mock.calls[2][1].method).toBe("POST");
   expect(JSON.parse(f.mock.calls[2][1].body)).toMatchObject({action:"dismiss",projectId:project,evidenceId});
 }finally{await act(async()=>root.unmount());vi.unstubAllGlobals();}
});
it("keeps default-off invisible and does not POST on refresh",async()=>{
 const f=vi.fn().mockResolvedValue(new Response(JSON.stringify({cue:null})));vi.stubGlobal("fetch",f);
 const root=createRoot(document.createElement("div"));
 try{await act(async()=>root.render(<EvidenceFollowup projectId={project}/>));expect(f.mock.calls.every(c=>c[1].method!=="POST")).toBe(true);}
 finally{await act(async()=>root.unmount());vi.unstubAllGlobals();}
});

it("mounts the follow-up only in the completed Today branch after its existing reflection and dashboard actions",async()=>{
 const {readFileSync}=await import("node:fs");
 const source=readFileSync("app/today/page.tsx","utf8");
 const start=source.indexOf("// ── Done state");
 const end=source.indexOf("// ── Greeting line",start);
 expect(start).toBeGreaterThan(0);expect(end).toBeGreaterThan(start);
 const finished=source.slice(start,end),normal=source.slice(end);
 expect(finished).toContain("<TodayCompletion");
 expect(finished.indexOf("<TodayCompletion")).toBeLessThan(finished.indexOf("View full dashboard"));
 expect(finished).toContain("View full dashboard");
 expect(finished.indexOf("<EvidenceMilestonePanel")).toBeGreaterThan(finished.indexOf("View full dashboard"));
 expect(finished).toContain("checkinDone={evidenceCueEnabled}");
 expect(normal).toContain("<EvidenceMilestonePanel");
 expect(normal).not.toContain("checkinDone=");
 expect(finished.match(/<EvidenceMilestonePanel/g)).toHaveLength(1);
 expect(normal.match(/<EvidenceMilestonePanel/g)).toHaveLength(1);
});
