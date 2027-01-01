// @vitest-environment jsdom
import React,{act} from "react";
import {createRoot,type Root} from "react-dom/client";
import {beforeEach,afterEach,describe,expect,it,vi} from "vitest";
import PathCard from "@/components/today/PathCard";
(globalThis as unknown as {IS_REACT_ACT_ENVIRONMENT:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
let host:HTMLDivElement,root:Root,f:ReturnType<typeof vi.fn>;
const goal=(p:string,n=2,revision="2027-01-01T00:00:00Z")=>({vision:"Vision "+p,label:p+" conversations",target:10,current:n,daysLeft:60,revision});
const row=(p:string,n=2)=>({ok:true,projectId:p,setup:false,stage:"Growth",stages:["Idea","Validation","MVP","Launch","Growth","Revenue"],goal:goal(p,n)});
const res=(x:unknown,status=200)=>new Response(JSON.stringify(x),{status});
const render=async(p:string)=>{await act(async()=>root.render(<PathCard projectId={p}/>));};
beforeEach(()=>{host=document.createElement("div");document.body.append(host);root=createRoot(host);f=vi.fn();vi.stubGlobal("fetch",f);});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();vi.unstubAllGlobals();});
describe("Today path card is project- and revision-bound",()=>{
 it("drops delayed old-project reads and sends the new project's revision",async()=>{
  let done!:(v:Response)=>void;f.mockImplementationOnce(()=>new Promise(x=>done=x)).mockResolvedValueOnce(res(row("B"))).mockResolvedValueOnce(res({ok:true,projectId:"B",goal:goal("B",3,"2027-01-01T00:00:01Z")}));
  await render("A");await render("B");await act(async()=>done(res(row("A"))));expect(host.textContent).toContain("B conversations");expect(host.textContent).not.toContain("A conversations");
  await act(async()=>host.querySelector<HTMLButtonElement>('[aria-label="Add one"]')?.click());expect(JSON.parse(f.mock.calls[2][1].body)).toEqual({project_id:"B",expected_revision:"2027-01-01T00:00:00Z",delta:1});expect(host.textContent).toContain("3 of 10");
 });
 it("blocks repeated clicks after ambiguous save until authoritative refresh",async()=>{
  f.mockResolvedValueOnce(res(row("A"))).mockRejectedValueOnce(new Error("link lost")).mockResolvedValueOnce(res(row("A",3)));
  await render("A");await act(async()=>host.querySelector<HTMLButtonElement>('[aria-label="Add one"]')?.click());
  expect(host.querySelector<HTMLButtonElement>('[aria-label="Add one"]')?.disabled).toBe(true);expect(host.textContent).toContain("Refresh the goal");
  const refresh=Array.from(host.querySelectorAll("button")).find(b=>b.textContent==="Refresh goal");await act(async()=>refresh?.click());
  expect(host.querySelector<HTMLButtonElement>('[aria-label="Add one"]')?.disabled).toBe(false);expect(host.textContent).toContain("3 of 10");expect(f).toHaveBeenCalledTimes(3);
 });
});
