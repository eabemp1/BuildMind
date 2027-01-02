// @vitest-environment jsdom
import React,{act} from "react";
import {createRoot,type Root} from "react-dom/client";
import {beforeEach,afterEach,it,expect,vi} from "vitest";
const m=vi.hoisted(()=>({owner:"aaaaaaaa-0000-4000-8000-000000000000",project:"aaaaaaaa-1111-4111-8111-111111111111",fetch:vi.fn()}));
vi.mock("@/lib/supabase/client",()=>({createClient:()=>({auth:{getUser:async()=>({data:{user:{id:m.owner}},error:null})}})}));
vi.mock("@/lib/api",()=>({getActiveProjectId:()=>m.project}));
import MissionPilot from "@/components/work/mission-preview/MissionPilot";
(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;
let host:HTMLDivElement,root:Root;
const p="aaaaaaaa-1111-4111-8111-111111111111",id="aaaaaaaa-2222-4222-8222-222222222222";
const list=(rows:unknown[])=>Response.json({ok:true,missions:rows});
function button(name:string){const b=[...host.querySelectorAll("button")].find(x=>x.textContent?.trim()===name);expect(b,name).toBeDefined();return b!}
function input(type:string){return host.querySelector<HTMLInputElement>("input[type='"+type+"']")!}
async function render(){await act(async()=>root.render(<MissionPilot ownerId={m.owner} projectId={m.project} entries={[]} onFind={()=>{}}/>))}
async function typeAudience(text:string){const el=host.querySelector<HTMLInputElement>("input[maxlength='160']")!;const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")!.set!;await act(async()=>{setter.call(el,text);el.dispatchEvent(new Event("input",{bubbles:true}));el.dispatchEvent(new Event("change",{bubbles:true}))})}
beforeEach(()=>{m.owner="aaaaaaaa-0000-4000-8000-000000000000";m.project=p;m.fetch.mockReset();vi.stubGlobal("fetch",m.fetch);vi.stubGlobal("React",React);host=document.createElement("div");document.body.append(host);root=createRoot(host)});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();vi.unstubAllGlobals()});
it("unknown result holds new work and retries same operation only after confirmed read",async()=>{
 m.fetch.mockResolvedValueOnce(list([])).mockRejectedValueOnce(Error("network")).mockResolvedValueOnce(list([]));
 await render();expect(host.textContent).toContain("No missions in this project.");expect(button("Start test mission").disabled).toBe(true);
 await typeAudience("Independent shops");await act(async()=>input("checkbox").click());expect(button("Start test mission").disabled).toBe(false);
 await act(async()=>button("Start test mission").click());expect(host.textContent).toContain("Mission status unavailable.");expect(host.textContent).not.toContain("No missions in this project.");
 const first=JSON.parse(m.fetch.mock.calls[1][1].body);
 await act(async()=>button("Refresh mission status").click());expect(button("Retry identical request").disabled).toBe(false);
 const row={id,project_id:p,state:"queued",revision:0,attempts:0,artifact:null,reason:null,request:first.request,created_at:"2027-01-01T00:00:00Z",updated_at:"2027-01-01T00:00:00Z",expires_at:"2027-01-02T00:00:00Z"};
 m.fetch.mockResolvedValueOnce(Response.json({ok:true,result:"replayed",mission:row})).mockResolvedValueOnce(list([row]));
 await act(async()=>button("Retry identical request").click());expect(JSON.parse(m.fetch.mock.calls[3][1].body)).toEqual(first);expect(host.textContent).toContain("Waiting for the separately controlled test worker.");
 expect(host.textContent).not.toContain("Simulate a manual send");
});
it("read failure is unavailable and blocks all mission writes",async()=>{
 m.fetch.mockResolvedValueOnce(Response.json({ok:false},{status:503}));await render();expect(host.textContent).toContain("Mission status unavailable.");expect(host.textContent).not.toContain("No missions in this project.");expect(m.fetch).toHaveBeenCalledTimes(1);
});
