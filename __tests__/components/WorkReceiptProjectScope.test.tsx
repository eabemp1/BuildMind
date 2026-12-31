// @vitest-environment jsdom
import React,{act} from "react";
import {createRoot} from "react-dom/client";
import {beforeEach,afterEach,describe,it,expect,vi} from "vitest";
import WorkApp from "@/components/work/WorkApp";
const A="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", B="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const wA="aa110000-1111-4111-8111-111111111111", wB="bb110000-1111-4111-8111-111111111111";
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
const item=(id:string,project_id:string,text:string)=>({id,kind:"evidence_test",project_id,payload:{title:"Same test title",variants:[{text}]},edits:{},inputs:{},status:"draft",note:null});
const rows=[{id:wA,project_id:A,project:"Alpha",kind:"evidence_test",title:"Shared title",status:"draft",updated_at:"2026-12-01"},{id:wB,project_id:B,project:"Beta",kind:"evidence_test",title:"Shared title",status:"draft",updated_at:"2026-12-02"}];
const defaultApi=(url:string)=>url.includes("?id=")
  ? Promise.resolve({ok:true,data:url.includes(wA)?{item:item(wA,A,"Alpha's receipt body"),projectName:"Alpha"}:{item:item(wB,B,"Beta's receipt body"),projectName:"Beta"}})
  : Promise.resolve({ok:true,data:{items:rows,project:{name:"Selected project"}}});
function switchTo(id:string){s.project=id;window.dispatchEvent(new CustomEvent("bm-project-change",{detail:{projectId:id}}));}
let el:HTMLDivElement, root:ReturnType<typeof createRoot>;
(globalThis as typeof globalThis & {IS_REACT_ACT_ENVIRONMENT:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
beforeEach(()=>{
  vi.clearAllMocks();s.project=B;s.query="";s.api.mockImplementation(defaultApi);
  s.select.mockImplementation(switchTo);
  vi.stubGlobal("fetch", vi.fn(async()=>Response.json({values:{}})));
  el=document.createElement("div");document.body.append(el);root=createRoot(el);
});
afterEach(async()=>{await act(async()=>root.unmount());el.remove();vi.unstubAllGlobals();vi.unstubAllEnvs();});
const mount=async(pilotEnabled=false)=>{await act(async()=>root.render(<WorkApp outcomePilotEnabled={pilotEnabled}/>));};
const showProject=async(id:string)=>{await act(async()=>{switchTo(id);root.render(<WorkApp/>);});};
const buttons=(q:string)=>Array.from(el.querySelectorAll("button")).filter(b=>b.textContent?.includes(q));
describe("owned saved Work receipt context",()=>{
  it("shows outcome controls only for server-authorized same-project Work",async()=>{
    vi.stubEnv("NEXT_PUBLIC_WORK_OUTCOME_LINEAGE","1");
    s.query="item="+wB;await mount();
    expect(buttons("Record what happened")).toHaveLength(0);
    await mount(true);
    expect(buttons("Record what happened")).toHaveLength(1);
    await act(async()=>{switchTo(A);});
    await mount(true);
    expect(buttons("Record what happened")).toHaveLength(0);
  });

  it("labels A from its verified receipt when B is selected without switching B",async()=>{
    s.query="item="+wA;await mount();
    expect(el.textContent).toContain("Alpha's receipt body");
    expect(el.textContent).toContain("Project: Alpha");
    expect(el.textContent).not.toMatch(/no result has been recorded/i);
    expect(buttons("Record what happened")).toHaveLength(0);
    expect(s.select).not.toHaveBeenCalled();
    expect(s.project).toBe(B);
  });
  it("loads the same-project receipt and keeps Back in that project",async()=>{
    s.query="item="+wB;await mount();
    expect(el.textContent).toContain("Project: Beta");
    expect(el.textContent).toContain("Beta's receipt body");
    await act(async()=>buttons("Back to Work")[0].click());
    expect(s.select).not.toHaveBeenCalled();
    expect(s.project).toBe(B);
    expect(el.querySelector("h1")?.textContent).toBe("Work");
  });
  it("retains the all-project Library and gives the same item the same label",async()=>{
    await mount();await act(async()=>buttons("Library")[0].click());
    const holdings=buttons("Shared title");
    expect(holdings).toHaveLength(2);
    await act(async()=>holdings.find(b=>b.textContent?.includes("Alpha"))!.click());
    expect(el.textContent).toContain("Project: Alpha");
    expect(s.project).toBe(B);
    expect(s.select).not.toHaveBeenCalled();
  });
  it("ignores a slow A receipt after the founder manually switches projects even back to the prior scope",async()=>{
    let finish:(value:unknown)=>void=()=>{};
    s.project=A;s.query="item="+wA;
    s.api.mockImplementation((url:string)=>url.includes(wA)?new Promise(resolve=>{finish=resolve;}):defaultApi(url));
    await mount();await act(async()=>{switchTo(B);switchTo(A);});
    await act(async()=>finish({ok:true,data:{item:item(wA,A,"Alpha stale request"),projectName:"Alpha"}}));
    expect(el.textContent).not.toContain("Alpha stale request");
    expect(s.select).not.toHaveBeenCalled();
    expect(s.project).toBe(A);
    expect(el.querySelector("h1")?.textContent).toBe("Work");
  });
  it("does not let a slow older receipt overwrite a newer item URL",async()=>{
    let finish:(value:unknown)=>void=()=>{};
    s.query="item="+wA;
    s.api.mockImplementation((url:string)=>url.includes(wA)?new Promise(resolve=>{finish=resolve;}):defaultApi(url));
    await mount();s.query="item="+wB;await mount();
    expect(el.textContent).toContain("Beta's receipt body");
    await act(async()=>finish({ok:true,data:{item:item(wA,A,"Alpha stale request"),projectName:"Alpha"}}));
    expect(el.textContent).not.toContain("Alpha stale request");
    expect(el.textContent).toContain("Beta's receipt body");
  });
  it("does not call an in-flight or failed library empty, and retries explicitly", async () => {
    let finish:(value:unknown)=>void=()=>{};
    s.api.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
    await mount(); await act(async()=>buttons("Library")[0].click());
    expect(el.textContent).toContain("Loading your saved work");
    expect(el.textContent).not.toContain("Nothing saved yet");
    await act(async()=>finish({ok:false,error:"offline"}));
    expect(el.textContent).toContain("Could not load your saved work");
    await act(async()=>buttons("Retry library")[0].click());
    expect(buttons("Shared title")).toHaveLength(2);
  });
  it("keeps the last loaded rows through refresh and ignores a stale list response", async () => {
    await mount(); await act(async()=>buttons("Library")[0].click());
    let finish:(value:unknown)=>void=()=>{};
    s.api.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
    await showProject(A);
    expect(el.textContent).toContain("Refreshing your library");
    expect(buttons("Shared title")).toHaveLength(2);
    await showProject(B);
    await act(async()=>finish({ok:true,data:{items:[],project:null}}));
    expect(buttons("Shared title")).toHaveLength(2);
    expect(el.textContent).not.toContain("Nothing saved yet");
  });
});
