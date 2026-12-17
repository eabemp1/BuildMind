import { expect,it,vi } from "vitest";
import { FakeDb } from "../helpers/fakeAdmin";
const h=vi.hoisted(()=>({search:vi.fn(),model:vi.fn(),db:null as FakeDb|null,user:null as {userId:string;plan:string}|null}));
vi.mock("@/lib/search",()=>({webSearch:h.search}));
vi.mock("@/lib/ai-providers",()=>({callModelJSON:h.model}));
vi.mock("@/app/api/ai/_planCheck",()=>({getRouteUser:async()=>h.user}));
vi.mock("@/app/api/ai/_usageGate",()=>({gateAIUsage:async()=>null}));
vi.mock("@/lib/server/featureGate",()=>({gateFeature:async()=>null}));
vi.mock("@/app/api/ai/_utils",()=>({hasAdminEnv:()=>true}));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:()=>h.db}));
import { POST as discover } from "@/app/api/radar/discover/route";
const userId="00000000-0000-4000-8000-000000000001";
const a="00000000-0000-4000-8000-000000000010", b="00000000-0000-4000-8000-000000000020", c="00000000-0000-4000-8000-000000000030";
const origin="https://organizer.example/solar", hit1="https://first.example/solar", hit2="https://second.example/solar", older=origin+"?cycle=2026", current=origin+"?cycle=2027";
it("traces actual controlled redirects through extraction and the signed-in Radar POST decision",async()=>{
  const project=(id:string,uid:string)=>({id,user_id:uid,name:"Solar startup",description:"solar installers",problem:"solar installers",target_users:"solar installers",startup_stage:"growth"});
  h.db=new FakeDb({projects:[project(a,userId),project(b,userId),project(c,"another founder")],radar_items:[{id:"previous-edition",user_id:userId,project_id:b,url:older}]});
  h.user={userId,plan:"builder"};
  // Catch all page HTTP traffic. This never delegates to a real transport.
  const http=vi.fn(async (url:string,init:RequestInit)=>{
    expect(init.redirect).toBe("manual");
    if([hit1,hit2,current].includes(url)) return new Response(null,{status:302,headers:{location:origin+"?utm_source=fixture"}});
    if(url===origin+"?utm_source=fixture") return new Response("<title>Worldwide solar startup grant</title><h1>Worldwide solar startup grant</h1><p>Deadline: January 14, 2030</p><p>Open to founders worldwide.</p>",{headers:{"content-type":"text/html"}});
    throw new Error("unexpected fixture URL");
  });
  vi.stubGlobal("fetch",http);
  vi.useFakeTimers({toFake:["Date"]}); vi.setSystemTime(new Date("2030-01-01T15:00:00Z"));
  try {
    h.model.mockResolvedValue({title:"Solar grant",deadline_at:"2030-01-14T18:00:00Z",eligibility:"Open to founders worldwide.",quotes:{deadline_at:"Deadline: January 14, 2030",eligibility:"Open to founders worldwide."}});
    const result=(...urls:string[])=>({scraped:true,results:urls.map(url=>({url,title:"Worldwide solar startup grant",snippet:"Grant for solar startup founders"}))});
    const post=async (projectId:string)=>await discover(new Request("http://offline/api/radar/discover",{method:"POST",body:JSON.stringify({projectId})}));
    h.search.mockResolvedValue(result(hit1,hit2));
    const first=await post(a);
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ok:true,added:[{title:"Solar grant"}],stats:{added:1}});
    expect(h.db.rows("radar_items").filter(r=>r.project_id===a).map(r=>r.url)).toEqual([origin]);
    expect(http.mock.calls.map(([url])=>url)).toContain(hit1);
    expect(http.mock.calls.map(([url])=>url)).toContain(hit2);
    expect(http.mock.calls.map(([url])=>url)).toContain(origin+"?utm_source=fixture");
    h.search.mockResolvedValue(result(hit2));
    expect(await (await post(b)).json()).toMatchObject({ok:true,stats:{added:1}});
    h.search.mockResolvedValue(result(current));
    expect(await (await post(b)).json()).toMatchObject({ok:true,stats:{added:1}});
    expect(h.db.rows("radar_items").filter(r=>r.project_id===b).map(r=>r.url)).toEqual([older,origin,current]);
    const traffic=h.search.mock.calls.length;
    const denied=await post(c);
    expect(denied.status).toBe(400);
    expect(h.search.mock.calls.length).toBe(traffic);
    h.user=null; expect((await post(a)).status).toBe(401);
    expect(h.search.mock.calls.length).toBe(traffic);
  } finally { vi.useRealTimers();vi.unstubAllGlobals(); }
});
