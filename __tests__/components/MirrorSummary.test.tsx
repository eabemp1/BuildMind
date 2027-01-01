// @vitest-environment jsdom
import { afterEach,describe,it,expect,vi } from "vitest";
import React,{act} from "react";
import {createRoot} from "react-dom/client";
import MirrorSummary,{createMirrorSummarySession} from "@/components/founder-mirror/MirrorSummary";
afterEach(()=>{vi.unstubAllGlobals();});
const m={beliefs:[{belief:"One"},{belief:"Two"}]};
describe("Mirror summary owner-visit budget",()=>{
  it("one existing request, same evidence remount reuses, project/evidence change never reuses or automatically requests",async()=>{
    const fetcher=vi.fn().mockResolvedValue({ok:true,json:async()=>({ok:true,summary:"The actual saved summary from the first project."})});
    vi.stubGlobal("fetch",fetcher);vi.stubGlobal("React",React);vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
    const session=createMirrorSummarySession();
    const host=document.createElement("div");document.body.append(host);
    let root=createRoot(host);
    try{
      await act(async()=>root.render(<MirrorSummary mirror={m} projectId="a" session={session}/>));
      expect(host.textContent).toContain("The actual saved summary from the first project.");
      await act(async()=>root.unmount());root=createRoot(host);
      await act(async()=>root.render(<MirrorSummary mirror={{...m}} projectId="a" session={session}/>));
      expect(host.textContent).toContain("The actual saved summary from the first project.");
      await act(async()=>root.render(<MirrorSummary mirror={m} projectId="b" session={session}/>));
      expect(host.textContent).not.toContain("The actual saved summary from the first project.");
      await act(async()=>root.render(<MirrorSummary mirror={{beliefs:[{belief:"Changed"},{belief:"Two"}]}} projectId="a" session={session}/>));
      expect(host.textContent).not.toContain("The actual saved summary from the first project.");
    }finally{await act(async()=>root.unmount());host.remove();}
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("dedupes concurrent claims and does not replay failed requests",async()=>{
    const session=createMirrorSummarySession();
    const load=vi.fn().mockRejectedValue(new Error("unavailable"));
    await expect(Promise.all([session.read("a",load),session.read("a",load),session.read("b",load)])).resolves.toEqual([null,null,null]);
    expect(load).toHaveBeenCalledTimes(1);
  });
});
