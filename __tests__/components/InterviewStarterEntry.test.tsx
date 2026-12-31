// @vitest-environment jsdom
import React,{act} from "react";
import {createRoot} from "react-dom/client";
import {beforeEach,afterEach,it,expect,vi} from "vitest";
import WorkApp from "@/components/work/WorkApp";
const A="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",B="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const s=vi.hoisted(()=>({project:"",query:"",api:vi.fn(),select:vi.fn()}));
vi.mock("next/navigation",()=>({useSearchParams:()=>new URLSearchParams(s.query)}));
vi.mock("@/lib/api",()=>({getActiveProjectId:()=>s.project,setActiveProjectId:s.select,ACTIVE_PROJECT_CHANGED_EVENT:"bm-project-change"}));
vi.mock("@/lib/queries",()=>({useActiveProjectId:()=>s.project}));
vi.mock("@/components/work/VoiceSample",()=>({default:()=>null}));
vi.mock("@/components/visuals/LiveVisual",()=>({LiveVisual:()=>null}));
vi.mock("@/components/today/PreparedWork",()=>({default:()=>null}));
vi.mock("@/components/work/ScreenshotReview",()=>({default:()=>null}));
vi.mock("@/components/work/ResultView",()=>({default:()=>null}));
vi.mock("@/components/work/ui",async(importOriginal)=>({...await importOriginal<typeof import("@/components/work/ui")>(),api:s.api}));
let el:HTMLDivElement,root:ReturnType<typeof createRoot>;
(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;
beforeEach(()=>{vi.clearAllMocks();s.project=A;s.query="";s.api.mockImplementation(async(url:string)=>({ok:true,data:{items:[],project:{name:url.includes(A)?"Alpha":"Beta",targetUsers:"Founders",problem:"Workflow"}}}));vi.stubGlobal("fetch",vi.fn(async()=>Response.json({values:{}})));el=document.createElement("div");document.body.append(el);root=createRoot(el);});
afterEach(async()=>{await act(async()=>root.unmount());el.remove();vi.unstubAllGlobals();});
const mount=async()=>act(async()=>root.render(<WorkApp/>));
const click=async(text:string)=>act(async()=>Array.from(el.querySelectorAll("button")).find(b=>b.textContent?.includes(text))!.click());
it("Work catalogue entry opens real reusable private questionnaire without generation",async()=>{
 await mount();await click("Start a customer interview");expect(el.textContent).toContain("Project: Alpha");
 await click("Open interview workspace");expect(el.querySelectorAll('textarea[aria-label^="Response to prompt"]')).toHaveLength(6);expect(Array.from(el.querySelectorAll("button")).find(b=>b.textContent==="Save guide (not answers)")?.disabled).toBe(true);expect(s.api.mock.calls.some(c=>String(c[0]).includes("/generate")||String(c[0]).includes("interview-starter"))).toBe(false);
});
it("Today starter route honors requested project, no silent switch and clears when current project changes",async()=>{
 s.query="start=interview&project="+B;await mount();expect(el.textContent).toContain("Select the intended project");expect(s.select).not.toHaveBeenCalled();
 s.query="start=interview&project="+A;await mount();expect(el.textContent).toContain("Project: Alpha");await click("Open interview workspace");
 await act(async()=>{s.project=B;window.dispatchEvent(new CustomEvent("bm-project-change",{detail:{projectId:B}}));});await mount();expect(el.querySelectorAll('textarea[aria-label^="Response to prompt"]')).toHaveLength(0);expect(s.select).not.toHaveBeenCalled();
});

it("keeps the free interactive workspace visible in an empty Library, distinct from prepared drafts",async()=>{
 await mount();await click("Library");expect(el.textContent).toContain("Interactive workspace · Free");
 await click("Start a customer interview");expect(el.textContent).toContain("Project: Alpha");
 await click("Open interview workspace");expect(el.querySelectorAll('textarea[aria-label^="Response to prompt"]')).toHaveLength(6);
 expect(s.api.mock.calls.some(c=>/generate|interview-starter/.test(String(c[0])))).toBe(false);
});
it("shows the entry without a project but refuses to open a guide until one is selected",async()=>{
 s.project="";await mount();await click("Library");await click("Start a customer interview");
 expect(el.textContent).toContain("Select the intended project");expect(el.querySelectorAll('textarea[aria-label^="Response to prompt"]')).toHaveLength(0);expect(s.select).not.toHaveBeenCalled();
});
it("does not expose the workspace when owner verification fails",async()=>{
 await act(async()=>root.render(<WorkApp ownerId={null}/>));expect(el.textContent).toContain("could not be verified");expect(el.textContent).not.toContain("Start a customer interview");
});
