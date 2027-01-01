// @vitest-environment jsdom
import React,{act} from "react";
import {createRoot} from "react-dom/client";
import {beforeEach,afterEach,describe,it,expect,vi} from "vitest";
import {usePlan} from "@/lib/usePlan";
const mocks=vi.hoisted(()=>({getUser:vi.fn(),signIn:vi.fn(),signOut:vi.fn(),setPlan:vi.fn()}));
vi.mock("@/lib/supabase/client",()=>({createClient:()=>({auth:{getUser:mocks.getUser}})}));
vi.mock("@/lib/storage",()=>({storage:{onSignIn:mocks.signIn,onSignOut:mocks.signOut,setPlan:mocks.setPlan}}));
const user=(id:string)=>({data:{user:{id}},error:null});
beforeEach(()=>{vi.resetAllMocks();vi.stubGlobal("React",React);vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);});
afterEach(()=>vi.unstubAllGlobals());
function Harness(){const x=usePlan("owner");return <div>{x.plan}:{String(x.isVerified)}:{x.userId??"none"}<button onClick={()=>void x.refresh()}>Refresh</button></div>;}
describe("Projects plan is only verified by a same-owner authoritative response",()=>{
 it("fallback free after 503 is not a verified allowance; successful retry is",async()=>{
  mocks.getUser.mockResolvedValue(user("owner"));
  const fetcher=vi.fn().mockResolvedValueOnce(new Response("{}",{status:503})).mockResolvedValue(new Response(JSON.stringify({ok:true,authenticated:true,plan:"builder"}),{status:200}));
  vi.stubGlobal("fetch",fetcher);
  const el=document.createElement("div");document.body.append(el);const root=createRoot(el);
  try{
    await act(async()=>root.render(<Harness/>));
    expect(el.textContent).toContain("free:false:owner");
    expect(mocks.setPlan).not.toHaveBeenCalled();
    await act(async()=>el.querySelector("button")!.click());
    expect(el.textContent).toContain("builder:true:owner");
    expect(fetcher).toHaveBeenCalledTimes(2);
  }finally{await act(async()=>root.unmount());el.remove();}
 });
 it("different account after billing read cannot authorize creation",async()=>{
  mocks.getUser.mockResolvedValueOnce(user("owner")).mockResolvedValueOnce(user("other"));
  vi.stubGlobal("fetch",vi.fn().mockResolvedValue(new Response(JSON.stringify({ok:true,authenticated:true,plan:"builder"}),{status:200})));
  const el=document.createElement("div");document.body.append(el);const root=createRoot(el);
  try{await act(async()=>root.render(<Harness/>));expect(el.textContent).toContain("free:false:other");expect(mocks.setPlan).not.toHaveBeenCalled();}finally{await act(async()=>root.unmount());el.remove();}
 });
});
