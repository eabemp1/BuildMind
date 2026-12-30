// @vitest-environment jsdom
import React,{act} from "react";
import {createRoot} from "react-dom/client";
import {beforeEach,afterEach,describe,it,expect,vi} from "vitest";
import WorkApp from "@/components/work/WorkApp";
const A="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",B="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const s=vi.hoisted(()=>({project:"",query:"",api:vi.fn(),select:vi.fn(),authListener:null as any}));
vi.mock("@/lib/supabase/client",()=>({createClient:()=>({auth:{onAuthStateChange:(cb:any)=>{s.authListener=cb;return {data:{subscription:{unsubscribe:()=>{}}}};}}})}));
vi.mock("next/navigation",()=>({useSearchParams:()=>new URLSearchParams(s.query)}));
vi.mock("@/lib/api",()=>({getActiveProjectId:()=>s.project,setActiveProjectId:s.select,ACTIVE_PROJECT_CHANGED_EVENT:"bm-project-change"}));
vi.mock("@/lib/queries",()=>({useActiveProjectId:()=>s.project}));
vi.mock("@/components/work/VoiceSample",()=>({default:()=>null}));
vi.mock("@/components/visuals/LiveVisual",()=>({LiveVisual:()=>null}));
vi.mock("@/components/today/PreparedWork",()=>({default:()=>null}));
vi.mock("@/components/work/ScreenshotReview",()=>({default:()=>null}));
vi.mock("@/components/work/BriefForm",()=>({default:(p:any)=><div><button onClick={()=>p.onSubmit({learn:"Test",audience:"Founder"})}>Submit synthetic brief</button><button onClick={p.onBack}>Back from brief</button><p>{p.project?.name??"No project defaults"}</p></div>}));
vi.mock("@/components/work/ResultView",()=>({default:(p:any)=><div>{p.item.title}<button onClick={p.onRegenerate}>Redo fixture</button><button onClick={p.onEditBrief}>Edit brief fixture</button></div>}));
vi.mock("@/components/work/ui",async(importOriginal)=>({...await importOriginal<typeof import("@/components/work/ui")>(),api:s.api}));
const item=(project_id:string,title:string)=>({id:"aaaaaaaa-1111-4111-8111-111111111111",project_id,kind:"survey",title,updated_at:"2026-12-30T10:00:00Z",payload:{title,sections:[],variants:[],needs:[]},edits:{},inputs:{},status:"draft",note:null});
const defaultApi=(url:string)=>Promise.resolve({ok:true,data:{items:[],project:{name:url.includes(A)?"Alpha":url.includes(B)?"Beta":"No selected"}}});
function switchTo(id:string){s.project=id;window.dispatchEvent(new CustomEvent("bm-project-change",{detail:{projectId:id}}));}
let el:HTMLDivElement,root:ReturnType<typeof createRoot>;
(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;
beforeEach(()=>{vi.clearAllMocks();s.project=A;s.query="kind=survey";s.api.mockImplementation(defaultApi);s.select.mockImplementation(switchTo);vi.stubGlobal("fetch",vi.fn(async()=>Response.json({values:{}})));el=document.createElement("div");document.body.append(el);root=createRoot(el);});
afterEach(async()=>{await act(async()=>root.unmount());el.remove();vi.unstubAllGlobals();});
const mount=async(ownerId?:string|null)=>act(async()=>root.render(<WorkApp ownerId={ownerId}/>));
const click=async(text:string)=>act(async()=>Array.from(el.querySelectorAll("button")).find(b=>b.textContent===text)!.click());
describe("actual WorkApp generation navigation scope",()=>{
 it("normal same-project response appears",async()=>{s.api.mockImplementation((url:string)=>url==="/api/work/generate"?Promise.resolve({ok:true,data:{item:item(A,"Normal result")}}):defaultApi(url));await mount();await click("Submit synthetic brief");expect(el.textContent).toContain("Normal result");});
 it("a new Edit brief navigation invalidates a delayed Redo result and carries actual caller revision",async()=>{
   let finish:(v:any)=>void=()=>{};s.query="item=aaaaaaaa-1111-4111-8111-111111111111";
   s.api.mockImplementation((url:string)=>url.includes("?id=")?Promise.resolve({ok:true,data:{item:item(A,"Saved draft")}}):url==="/api/work/generate"?new Promise(r=>{finish=r;}):defaultApi(url));
   await mount();await click("Redo fixture");expect(JSON.parse(s.api.mock.calls.find(c=>c[0]==="/api/work/generate")![1].body)).toMatchObject({expectedUpdatedAt:"2026-12-30T10:00:00Z"});
   await click("Edit brief fixture");await act(async()=>finish({ok:true,data:{item:item(A,"Late redo result")}}));expect(el.textContent).not.toContain("Late redo result");expect(el.textContent).toContain("Submit synthetic brief");
 });
 it("account switch even same project invalidates old owner's pending Work response",async()=>{
   let finish:(v:any)=>void=()=>{};s.api.mockImplementation((url:string)=>url==="/api/work/generate"?new Promise(r=>{finish=r;}):defaultApi(url));
   await mount("owner-A");await click("Submit synthetic brief");
   await act(async()=>s.authListener("SIGNED_IN",{user:{id:"owner-B"}}));
   await act(async()=>finish({ok:true,data:{item:item(A,"Previous owner private result")}}));
   expect(el.textContent).not.toContain("Previous owner private result");expect(el.textContent).toContain("Reload Work");
 });
 it("ignores delayed project A response after A→B→A",async()=>{let finish:(v:any)=>void=()=>{};s.api.mockImplementation((url:string)=>url==="/api/work/generate"?new Promise(r=>{finish=r;}):defaultApi(url));await mount();await click("Submit synthetic brief");await act(async()=>{switchTo(B);switchTo(A);});await mount();await act(async()=>finish({ok:true,data:{item:item(A,"Stale result")}}));expect(el.textContent).not.toContain("Stale result");});
 it("ignores delayed response after Back from brief",async()=>{let finish:(v:any)=>void=()=>{};s.api.mockImplementation((url:string)=>url==="/api/work/generate"?new Promise(r=>{finish=r;}):defaultApi(url));await mount();await click("Submit synthetic brief");await click("Back from brief");await act(async()=>finish({ok:true,data:{item:item(A,"Stale result")}}));expect(el.textContent).not.toContain("Stale result");});
 it.each([{...item(B,"Wrong scope")},{...item(A,"Wrong scope"),kind:"faq"}])("rejects returned wrong-project or kind even when HTTP succeeds",async(bad)=>{s.api.mockImplementation((url:string)=>url==="/api/work/generate"?Promise.resolve({ok:true,data:{item:bad}}):defaultApi(url));await mount();await click("Submit synthetic brief");expect(el.textContent).not.toContain("Wrong scope");});
 it("does not hydrate a different project's brief from a late library response",async()=>{let finish:(v:any)=>void=()=>{};s.api.mockImplementation((url:string)=>url.includes(A)?new Promise(r=>{finish=r;}):defaultApi(url));await mount();await act(async()=>switchTo(B));s.query="kind=survey&fresh=1";await mount();await act(async()=>finish({ok:true,data:{items:[],project:{name:"Previous private Alpha"}}}));expect(el.textContent).not.toContain("Previous private Alpha");expect(el.textContent).toContain("Beta");});
});
