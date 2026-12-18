// Integration across the real Radar service and calendar routes. The only substitutes
// are synthetic account rows and external boundaries; the test cannot contact providers.
import { vi, it, expect } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { RadarView } from "@/lib/radar/store";
import { FakeDb } from "../helpers/fakeAdmin";
const h=vi.hoisted(()=>({db:null as FakeDb | null,user:null as {userId:string;plan:string} | null,read:vi.fn(),model:vi.fn(),search:vi.fn()}));
vi.mock("@/app/api/ai/_planCheck",()=>({getRouteUser:async()=>h.user}));
vi.mock("@/app/api/ai/_utils",()=>({hasAdminEnv:()=>true}));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:()=>h.db}));
vi.mock("@/lib/server/rateLimit",()=>({rateLimitAsync:async()=>({ok:true})}));
vi.mock("@/lib/ai-providers",()=>({callModelJSON:h.model}));
vi.mock("@/lib/search",()=>({webSearch:h.search}));
vi.mock("@/lib/pageReader",async importOriginal=>({...await importOriginal<typeof import("@/lib/pageReader")>(),readPage:h.read}));
import { digestHtml } from "@/lib/pageReader";
import { GET as list } from "@/app/api/radar/route";
import { GET as feed } from "@/app/api/radar/feed/[token]/route";
import { runDiscovery } from "@/lib/radar/discoverRun";
const uid="00000000-0000-4000-8000-000000000001",other="00000000-0000-4000-8000-000000000002";
const a="00000000-0000-4000-8000-000000000010", b="00000000-0000-4000-8000-000000000020";
const token="1".repeat(48), foreign="2".repeat(48);
const base={user_id:uid,project_id:a,type:"program",kind:"grant",kind_confirmed:true,status:"new",url:"https://example.org",eligibility:"Open to founders worldwide.",cost:"Free",source_text:"Deadline: January 14, 2030.",is_virtual:true};
it("real discovery, list route and account calendar preserve publisher proof, project view and date precision",async()=>{
  h.user={userId:uid,plan:"free"};
  const project=(id:string,user_id:string)=>({id,user_id,name:"Solar startup",description:"Solar installer startup",problem:"solar installers",target_users:"solar installers",startup_stage:"growth"});
  const item=(id:string,title:string,meta:Record<string,unknown>)=>({...base,id,title,...meta});
  h.db=new FakeDb({projects:[project(a,uid),project(b,uid)],radar_feeds:[{user_id:uid,token},{user_id:other,token:foreign}],radar_items:[
    item("old-manual","QA manual midnight",{source:"manual",deadline_at:"2030-01-15T00:00:00Z"}),
    item("project-b","QA Project B",{project_id:b,source:"manual",deadline_at:"2030-01-16T18:00:00Z"}),
    item("foreign","QA Other founder",{user_id:other,source:"manual",deadline_at:"2030-01-16T18:00:00Z"}),
    item("closed","QA Closed",{source:"discovered",deadline_at:"2030-01-17T00:00:00Z",source_text:"Applications are closed."}),
  ]});
  const unexpectedNetwork = vi.fn(() => { throw new Error("Unexpected live network request in Radar fixture"); });
  vi.stubGlobal("fetch", unexpectedNetwork);
  vi.useFakeTimers({toFake:["Date"]}); vi.setSystemTime(new Date("2030-01-01T15:00:00Z"));
  try {
    const good="https://example.org/solar-grant", bad="https://example.org/solar-grant-update", start="https://example.org/solar-grant-start";
    h.search.mockResolvedValue({scraped:true,results:[good,bad,start].map(url=>({title:"Worldwide solar startup grant",url,snippet:"Grant for solar startup founders"}))});
    h.read.mockImplementation(async url=>digestHtml(url,`<h1>Worldwide solar startup grant</h1><p>${url===start?"Programme starts":"Deadline:"} January 14, 2030.</p><p>Open to founders worldwide.</p>${url===bad?"<p>Update: extended to January 15, 2030.</p>":""}`));
    h.model.mockImplementation(async (args)=>{const s=JSON.stringify(args);
      const starts=s.includes("Programme starts");
      return {title:"QA discovered solar grant",deadline_at:"2030-01-14T23:59:00Z",eligibility:"Open to founders worldwide.",quotes:{deadline_at:`${starts?"Programme starts":"Deadline:"} January 14, 2030`,eligibility:"Open to founders worldwide."}};
    });
    const d=await runDiscovery(h.db as unknown as SupabaseClient,{userId:uid,projectId:a,mode:"auto",where:"Ghana"});
    expect(d).toMatchObject({ok:true,added:[{title:"QA discovered solar grant",deadline_at:"2030-01-14T00:00:00.000Z"}],stats:{undated:2}});
    expect(h.db.rows("radar_items").filter(r=>r.discovered_query).map(r=>r.url)).toEqual([good]);
    const res=await list(new Request(`http://offline/api/radar?projectId=${a}`));
    expect(res.status).toBe(200);
    const {items}=await res.json() as {items:RadarView[]};
    expect(items.map(i=>i.title)).not.toContain("QA Project B");
    expect(items.map(i=>i.title)).not.toContain("QA Other founder");
    expect(items.find(i=>i.title==="QA Closed")?.ics).toBeNull();
    expect(items.find(i=>i.title==="QA discovered solar grant")?.ics).toContain("DTSTART;VALUE=DATE:20300114");
    const calendar=await feed(new Request("http://offline"),{params:{token}});
    const text=await calendar.text();
    expect(calendar.headers.get("content-type")).toMatch(/text\/calendar/);
    expect(text).toContain("DTEND;VALUE=DATE:20300115");
    expect(text).toContain("Confirm the cutoff time");
    expect(text).toContain("DTSTART:20300115T000000Z");
    expect(text).toContain("QA Project B");
    expect(text).not.toMatch(/QA Other founder|QA Closed/);
    const otherCalendar=await feed(new Request("http://offline"),{params:{token:foreign}});
    expect(await otherCalendar.text()).not.toContain("QA discovered solar grant");
    expect((await feed(new Request("http://offline"),{params:{token:"0".repeat(48)}})).status).toBe(404);
    expect(h.read).toHaveBeenCalledTimes(3);
    expect(h.model).toHaveBeenCalledTimes(3);
    const upcoming = "https://example.org/solar-grant-upcoming";
    h.search.mockResolvedValue({scraped:true,results:[{title:"Worldwide solar startup grant",url:upcoming,snippet:"Grant for solar startup founders"}]});
    h.read.mockImplementation(async url => digestHtml(url, "<h1>Worldwide solar startup grant</h1><p>Applications open on January 10, 2030.</p><p>Deadline: January 14, 2030.</p><p>Open to founders worldwide.</p>"));
    expect(await runDiscovery(h.db as unknown as SupabaseClient,{userId:uid,projectId:a,mode:"auto",where:"Ghana"}))
      .toMatchObject({ok:true,added:[],stats:{undated:1}});
    expect(h.db.rows("radar_items").find(r => r.url===upcoming)).toBeUndefined();
    vi.setSystemTime(new Date("2030-01-11T15:00:00Z"));
    expect(await runDiscovery(h.db as unknown as SupabaseClient,{userId:uid,projectId:a,mode:"auto",where:"Ghana"}))
      .toMatchObject({ok:true,added:[{deadline_at:"2030-01-14T00:00:00.000Z"}]});
    expect(h.db.rows("radar_items").find(r => r.url===upcoming)).toMatchObject({project_id:a,user_id:uid});
    expect(h.read).toHaveBeenCalledTimes(5);
    expect(h.model).toHaveBeenCalledTimes(5);
    expect(unexpectedNetwork).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
