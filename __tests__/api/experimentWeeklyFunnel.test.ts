import { describe, it, expect, vi, beforeEach } from "vitest";
const h=vi.hoisted(()=>({owner:"owner-a",tables:{} as Record<string,Record<string,unknown>[]>,missingCount:false,overflow:false,fail:false}));
vi.mock("@/app/api/ai/_planCheck",()=>({getRouteUser:async()=>({userId:h.owner})}));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:()=>({
  from(table:string){
    let rows=[...(h.tables[table]??[])]; let lim=Infinity;
    const out:any={ select:()=>out,eq:(k:string,v:unknown)=>{rows=rows.filter(r=>r[k]===v);return out;},
      in:(k:string,vs:unknown[])=>{rows=rows.filter(r=>vs.includes(r[k]));return out;},
      order:()=>out, limit:(n:number)=>{lim=n;return out;},
      maybeSingle:async()=>({data:rows[0]??null,error:null}),
      then:(resolve:any)=>resolve({data:rows.slice(0,lim),count:h.missingCount?null:rows.length+(h.overflow?1:0),error:h.fail?{message:"fixture read error"}:null})};
    return out;
  }
})}));
const project="aaaaaaaa-1111-4111-8111-111111111111", other="bbbbbbbb-1111-4111-8111-111111111111";
const req=(id=project)=>new Request("https://example.invalid/api/experiments?summary=weekly&projectId="+id);
describe("weekly contact funnel API",()=>{
  beforeEach(()=>{
    h.owner="owner-a";h.missingCount=false;h.overflow=false;h.fail=false;
    const now = new Date(Date.now()-60000).toISOString();
    h.tables={projects:[{id:project,user_id:"owner-a"},{id:other,user_id:"owner-b"}],
      customer_experiments:[{id:"exp-a",goal:"Archived test",user_id:"owner-a",project_id:project,status:"archived"},{id:"exp-b",goal:"Other founder",user_id:"owner-b",project_id:other}],
      experiment_events:[{id:"ev-a",experiment_id:"exp-a",user_id:"owner-a",who:"A",kind:"booked",synthetic:false,corrects_id:null,work_item_id:null,created_at:now,detail:""},
        {id:"ev-b",experiment_id:"exp-a",user_id:"owner-b",who:"B",kind:"paid",synthetic:false,corrects_id:null,work_item_id:null,created_at:now,detail:""}]};
  });
  it("includes archived experiment and owner scoped records, not another owner",async()=>{
    const {GET}=await import("@/app/api/experiments/route");
    const r=await GET(req()); expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ok:true,projectId:project,experiments:[{id:"exp-a",report:{last7Days:{booked:1,reportedPaid:0,interviewsCompleted:0}}}]});
    expect((await GET(req(other))).status).toBe(404);
  });
  it("fails closed on missing count, truncation, or read failure",async()=>{
    const {GET}=await import("@/app/api/experiments/route");
    for(const key of ["missingCount","overflow","fail"] as const){h[key]=true;expect((await GET(req())).status).toBe(503);h[key]=false;}
    h.tables.experiment_events[0].corrects_id="missing-predecessor";
    expect((await GET(req())).status).toBe(503);
  });
});
