// @vitest-environment jsdom
import React,{act} from "react";
import {createRoot} from "react-dom/client";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";

const mock=vi.hoisted(()=>({owner:"owner-a",listener:null as null|((event:string,session:any)=>void),read:vi.fn(),write:vi.fn(),lookup:vi.fn(),fetch:vi.fn(),saveHandlers:[] as Array<()=>void>}));
vi.mock("next/navigation",()=>({useSearchParams:()=>new URLSearchParams()}));
vi.mock("@/lib/supabase/client",()=>({createClient:()=>({
  auth:{getUser:async()=>({data:{user:{id:mock.owner,email:"fixture@example.invalid"}},error:null}),
    onAuthStateChange:(cb:any)=>{mock.listener=cb;return {data:{subscription:{unsubscribe:()=>{mock.listener=null;}}}};}},
  from:(table:string)=>({select:(fields:string)=>({eq:(_key:string,id:string)=>({
    maybeSingle:()=>mock.read(id),neq:()=>({maybeSingle:()=>mock.lookup(id)})
  })}),upsert:(payload:any)=>({select:()=>({single:()=>mock.write(table,payload)})})})
})}));
vi.mock("@/lib/buildmind",()=>({ensureUserProfile:async()=>({})}));
vi.mock("@/lib/storage",()=>({storage:{set:vi.fn(),get:vi.fn(),onSignIn:vi.fn()}}));
vi.mock("@/lib/usePlan",()=>({usePlan:()=>({plan:"free"})}));
vi.mock("@/lib/founderMemory",()=>({clearFounderInsight:vi.fn()}));
vi.mock("@/components/settings/LimitsCard",()=>({default:()=>null}));
vi.mock("@/components/ProfileCompletenessBar",()=>({ProfileCompletenessBar:()=>null}));
vi.mock("@/components/AvatarUpload",()=>({default:()=>null}));
vi.mock("@/components/PushNotificationToggle",()=>({default:()=>null}));
vi.mock("@/components/integrations/ConnectedApps",()=>({default:()=>null}));
vi.mock("@/components/settings/BillingChangeNotice",()=>({default:()=>null}));
vi.mock("@/components/TrialDetails",()=>({TrialDetails:()=>null}));
vi.mock("framer-motion",async()=>{
  const React=await import("react");
  return {AnimatePresence:({children}:any)=>children,motion:new Proxy({},{
    get:(_t,tag:string)=>React.forwardRef(({initial,animate,exit,transition,whileHover,whileTap,...props}:any,ref)=>{if(tag==="button"&&props.style?.background==="var(--grad-primary)"&&typeof props.onClick==="function")mock.saveHandlers.push(props.onClick);return React.createElement(tag,{...props,ref});})
  })};
});
import SettingsPage from "@/app/(dashboard)/settings/page";

const row=(name:string,username:string)=>({data:{name,username,bio:"Synthetic bio",avatar_url:null,public_profile:false},error:null});
const ok=(data:any)=>({ok:true,json:async()=>data});
const failed={data:null,error:{message:"synthetic denied"}};
function pending<T>(){let resolve!:(value:T)=>void;const promise=new Promise<T>(r=>resolve=r);return {promise,resolve};}
let host:HTMLDivElement,root:ReturnType<typeof createRoot>;
const button=(text:string)=>[...host.querySelectorAll("button")].find(b=>b.textContent?.trim()===text)!;
const text=()=>host.textContent??"";
const input=(placeholder:string)=>host.querySelector<HTMLInputElement>('input[placeholder="'+placeholder+'"]')!;
const save=()=>button("Save changes");
async function click(el:HTMLElement){await act(async()=>el.click());}
async function edit(el:HTMLInputElement,value:string){await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")!.set!.call(el,value);el.dispatchEvent(new Event("input",{bubbles:true}));});}
beforeEach(()=>{
  vi.stubGlobal("React",React);vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  vi.stubGlobal("matchMedia",()=>({matches:false,addEventListener:()=>{},removeEventListener:()=>{}}));
  mock.owner="owner-a";mock.saveHandlers.length=0;mock.read.mockReset();mock.write.mockReset();mock.lookup.mockReset();mock.fetch.mockReset();
  mock.read.mockResolvedValue(row("Returning Founder","cedar"));
  mock.write.mockResolvedValue({data:{id:"owner-a"},error:null});
  mock.lookup.mockResolvedValue({data:null,error:null});
  mock.fetch.mockImplementation(async(url:string,options:any)=>options?.method==="PATCH"?ok({ok:true}):ok({ok:true,ownerVerified:true,values:{ai_personality:"supportive"} }));
  vi.stubGlobal("fetch",mock.fetch);
  host=document.createElement("div");document.body.append(host);root=createRoot(host);
});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();vi.unstubAllGlobals();});
describe("Settings owner-verified profile and preference saves",()=>{
  it("does not expose a blank editable profile while loading or on failed read; retries and preserves edits on denied save",async()=>{
    const first=pending<any>();mock.read.mockReturnValueOnce(first.promise);
    await act(async()=>root.render(<SettingsPage/>));
    expect(text()).toContain("Loading your profile");expect(save().disabled).toBe(true);expect(input("Alex Johnson")).toBeNull();
    await act(async()=>first.resolve(failed));
    expect(text()).toContain("Could not load your profile");expect(save().disabled).toBe(true);expect(mock.write).not.toHaveBeenCalled();
    await click(button("Retry"));
    expect(input("Alex Johnson").value).toBe("Returning Founder");
    await edit(input("Alex Johnson"),"Edited Founder");
    mock.write.mockResolvedValueOnce(failed);
    await click(save());
    expect(text()).toContain("Could not save your profile");expect(text()).not.toContain("Saved");
    expect(input("Alex Johnson").value).toBe("Edited Founder");
    await click(save());expect(text()).toContain("Saved");
    expect(mock.write.mock.calls[0][1]).toMatchObject({id:"owner-a",name:"Edited Founder",username:"cedar"});
    expect(mock.fetch.mock.calls.filter(([,o])=>o?.method==="PATCH")).toHaveLength(0);
  });
  it("unlocks a genuinely absent profile but not an unconfirmed public save",async()=>{
    mock.read.mockResolvedValueOnce({data:null,error:null});
    await act(async()=>root.render(<SettingsPage/>));expect(save().disabled).toBe(false);
    await click(button("Public Profile"));
    await edit(input("alexbuilds"),"cedar");
    mock.write.mockResolvedValueOnce(failed);await click(save());
    expect(text()).toContain("Could not save your public profile");expect(text()).not.toContain("Saved");
    expect(input("alexbuilds").value).toBe("cedar");
    await click(save());expect(text()).toContain("Saved");
  });
  it("AI preference save does not upsert profile; failed PATCH cannot claim saved",async()=>{
    await act(async()=>root.render(<SettingsPage/>));
    await click(button("AI Preferences"));
    const challenger=[...host.querySelectorAll("button")].find(b=>b.textContent?.includes("Challenger"))!;
    await click(challenger);
    mock.fetch.mockImplementationOnce(async()=>({ok:false,json:async()=>({ok:false})}));
    await click(save());expect(text()).toContain("Could not save your preference");expect(text()).not.toContain("Preference saved.");
    expect([...host.querySelectorAll("button")].find(b=>b.textContent?.includes("Challenger"))?.getAttribute("aria-pressed")).toBe("true");
    await click(save());expect(text()).toContain("Preference saved.");
    expect(mock.write).not.toHaveBeenCalled();
    const patch=mock.fetch.mock.calls.filter(([,o])=>o?.method==="PATCH").at(-1)!;
    expect(JSON.parse(patch[1].body)).toEqual({expectedOwner:"owner-a",values:{ai_personality:"challenger"}});
  });
  it("rejects a retained click handler from the exiting Settings tab",async()=>{
    await act(async()=>root.render(<SettingsPage/>));
    const stale=mock.saveHandlers.at(-1)!;
    await click(button("Public Profile"));
    await act(async()=>stale());
    expect(mock.write).not.toHaveBeenCalled();
    await click(save());
    expect(mock.write).toHaveBeenCalledTimes(1);
    expect(mock.write.mock.calls[0][1]).toMatchObject({id:"owner-a",username:"cedar",public_profile:false});
    expect(mock.write.mock.calls[0][1]).not.toHaveProperty("name");
  });
  it("discards an out-of-order old-owner read and save response across account switches",async()=>{
    const first=pending<any>();mock.read.mockImplementation((id)=>id==="owner-a"?first.promise:Promise.resolve(row("Second Founder","oak")));
    await act(async()=>root.render(<SettingsPage/>));
    await act(async()=>{mock.owner="owner-b";mock.listener?.("SIGNED_IN",{user:{id:"owner-b"}});});
    expect(input("Alex Johnson").value).toBe("Second Founder");
    await act(async()=>first.resolve(row("Private old name","old")));
    expect(input("Alex Johnson").value).toBe("Second Founder");
    const write=pending<any>();mock.write.mockReturnValueOnce(write.promise);
    await act(async()=>{save().click();});
    expect(mock.write.mock.calls[0][1].id).toBe("owner-b");
    await act(async()=>{mock.owner="owner-c";mock.listener?.("SIGNED_IN",{user:{id:"owner-c"}});});
    await act(async()=>write.resolve({data:{id:"owner-b"},error:null}));
    expect(text()).not.toContain("Saved");
    expect(save().disabled).toBe(false);
  });
});