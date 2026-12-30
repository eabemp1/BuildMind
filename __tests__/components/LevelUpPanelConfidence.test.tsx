// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import LevelUpPanel from "@/components/projects/LevelUpPanel";
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as any).React = React;
describe("native Level Up confidence display",()=>{
  it("shows actually scored reflections, not legacy check-in count or invented days",async()=>{
    vi.stubGlobal("fetch",vi.fn(async(url:string)=>new Response(JSON.stringify(url.includes("level-up")?{
      readiness:{tier:"checklist_only",nextStage:"Validation",stageProgress:{completedMilestones:1,totalMilestones:1,isComplete:true},
        evidence:{filledSlots:2,totalSlots:4,meetsBar:true},reflection:{count:3,confidenceCount:2,avgConfidence:5,meetsBar:false},headline:"Checklist done"}
    }:{ok:true,rows:[],completeness:{filledSlotKeys:[]}}),{status:200})));
    const host=document.createElement("div"); document.body.appendChild(host); const root=createRoot(host);
    try {
      await act(async()=>root.render(<LevelUpPanel projectId="p" currentStage="Idea" onLevelUp={()=>{}}/>));
      await act(async()=>{await new Promise(r=>setTimeout(r,0));});
      expect(host.textContent).toContain("Score confidence in 3 recent check-ins2/3");
      expect(host.textContent).not.toContain("Check in on 3 days");
    } finally { await act(async()=>root.unmount());host.remove();vi.unstubAllGlobals(); }
  });
});
