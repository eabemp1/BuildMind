import { beforeEach, describe, expect, it, vi } from "vitest";
const A="aaaaaaaa-0000-4000-8000-000000000001", B="bbbbbbbb-0000-4000-8000-000000000002";
const P="11111111-0000-4000-8000-000000000001", Q="22222222-0000-4000-8000-000000000002";
const h=vi.hoisted(()=>({user:null as string|null,tables:{} as Record<string,Record<string,unknown>[]>,badRead:"",rpc:vi.fn(),model:vi.fn(),quota:vi.fn(),queries:[] as string[]}));
vi.mock("@/app/api/ai/_planCheck",()=>({getRouteUser:async()=>h.user?{userId:h.user,plan:"free"}:null}));
vi.mock("@/app/api/ai/_utils",()=>({enforceAndTrackAIUsage:h.quota,groqJSON:h.model}));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:()=>({
  rpc:h.rpc,
  from(table:string){
    h.queries.push(table);
    let rows=[...(h.tables[table]??[])],head=false,limit=Infinity;
    const q:any={
      select(_cols:string,opt?:{head?:boolean}){head=!!opt?.head;return q;},
      eq(k:string,v:unknown){rows=rows.filter(r=>r[k]===v);return q;},
      limit(n:number){limit=n;return q;},
      maybeSingle:async()=>({data:rows[0]??null,error:h.badRead===table?{message:"private"}:null}),
      then(resolve:any){return resolve({data:head?null:rows.slice(0,limit),count:rows.length,error:h.badRead===table?{message:"private"}:null});},
    };return q;
  },
})}));
import { POST } from "@/app/api/ai/generate-roadmap/route";
const req=(body:unknown)=>POST(new Request("https://buildmind.test/api/ai/generate-roadmap",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}));
describe("owner-scoped, append-only roadmap route",()=>{
  beforeEach(()=>{
    h.user=A;h.badRead="";h.queries=[];h.model.mockReset();h.quota.mockReset();h.rpc.mockReset();
    h.tables={projects:[
      {id:P,user_id:A,title:"Canonical startup",description:"Founder idea",target_users:"Editors",problem:"Slow review",startup_stage:"Launch",updated_at:"2027-01-01T00:00:00Z"},
      {id:Q,user_id:B,title:"Other owner",startup_stage:"Idea",updated_at:null},
    ],milestones:[],tasks:[]};
    h.model.mockResolvedValue({roadmap:[{milestone:"Launch",tasks:["A concrete test","A concrete test",""],difficulty:4,estimated_days:9},{milestone:"Revenue",tasks:["Do not seed future stages"],difficulty:1,estimated_days:1}]});
    h.rpc.mockResolvedValue({data:{status:"filled",milestones_added:6,tasks_added:4},error:null});
  });
  it("rejects anonymous, invalid, and cross-owner IDs before quota, model or writes",async()=>{
    h.user=null;expect((await req({projectId:P})).status).toBe(401);
    h.user=A;expect((await req({projectId:"not-a-uuid"})).status).toBe(400);
    expect((await req({projectId:Q,userId:B})).status).toBe(404);
    expect(h.queries).toEqual(["projects"]);expect(h.quota).not.toHaveBeenCalled();expect(h.model).not.toHaveBeenCalled();expect(h.rpc).not.toHaveBeenCalled();
  });
  it("fails closed on ownership/read uncertainty and never spends AI quota",async()=>{
    for(const table of ["projects","milestones"]){h.badRead=table;expect((await req({projectId:P})).status).toBe(503);}
    expect(h.quota).not.toHaveBeenCalled();expect(h.model).not.toHaveBeenCalled();expect(h.rpc).not.toHaveBeenCalled();
  });
  it("uses stored project context; supplies only current/next tasks to atomic owner recheck",async()=>{
    const r=await req({projectId:P,userId:B,title:"ATTACKER TEXT",startup_stage:"Revenue",idea_description:"ATTACKER TEXT"});
    expect(r.status).toBe(200);expect(h.model.mock.calls[0].join(" ")).toContain("Canonical startup");expect(h.model.mock.calls[0].join(" ")).not.toContain("ATTACKER TEXT");
    const [fn,args]=h.rpc.mock.calls[0];expect(fn).toBe("fill_project_roadmap");
    expect(args).toMatchObject({p_owner:A,p_project:P,p_expected_stage:"Launch",p_expected_updated_at:"2027-01-01T00:00:00Z",p_expected_context:{title:"Canonical startup",name:null,description:"Founder idea",target_users:"Editors",problem:"Slow review"}});
    expect(args.p_rows.map((x:any)=>x.milestone)).toEqual(["Idea","Validation","MVP","Launch","Growth","Revenue"]);
    expect(args.p_rows[3].tasks).toEqual(["A concrete test"]);expect(args.p_rows[4].tasks.length).toBe(3);
    for(const i of [0,1,2,5])expect(args.p_rows[i].tasks).toEqual([]);
  });
  it("normalizes a legacy UTC timestamp without dropping database microseconds and fails invalid revisions before AI",async()=>{
    h.tables.projects[0].updated_at="2027-01-01T03:14:15.123456";
    expect((await req({projectId:P})).status).toBe(200);expect(h.rpc.mock.calls[0][1].p_expected_updated_at).toBe("2027-01-01T03:14:15.123456Z");
    h.quota.mockClear();h.model.mockClear();h.rpc.mockClear();h.tables.projects[0].updated_at="invalid";
    expect((await req({projectId:P})).status).toBe(503);expect(h.quota).not.toHaveBeenCalled();expect(h.rpc).not.toHaveBeenCalled();
  });
  it("never spends a model call to replace a populated or completed roadmap",async()=>{
    h.tables.milestones=[{id:"launch",project_id:P,user_id:A,stage:"Launch",is_completed:false,status:"pending"},{id:"growth",project_id:P,user_id:A,stage:"Growth",is_completed:true,status:"completed"}];
    h.tables.tasks=[{id:"task",milestone_id:"launch",user_id:A}];
    h.rpc.mockResolvedValue({data:{status:"unchanged",milestones_added:0,tasks_added:0},error:null});
    const r=await req({projectId:P});expect(r.status).toBe(200);expect(h.quota).not.toHaveBeenCalled();expect(h.model).not.toHaveBeenCalled();
    expect(h.rpc.mock.calls[0][1].p_rows.every((x:any)=>x.tasks.length===0)).toBe(true);
  });
  it("skips abandoned or unknown-status milestones without model calls",async()=>{
    h.tables.milestones=[{id:"launch",project_id:P,user_id:A,stage:"Launch",is_completed:false,status:"abandoned"},{id:"growth",project_id:P,user_id:A,stage:"Growth",is_completed:false,status:null}];
    h.rpc.mockResolvedValue({data:{status:"unchanged",milestones_added:0,tasks_added:0},error:null});
    expect((await req({projectId:P})).status).toBe(200);expect(h.model).not.toHaveBeenCalled();expect(h.quota).not.toHaveBeenCalled();
  });
  it("uses deterministic Revenue fallback when provider/quota fails, not historical or future tasks",async()=>{
    h.tables.projects[0].startup_stage="Revenue";h.quota.mockRejectedValue(new Error("paid limit"));
    expect((await req({projectId:P})).status).toBe(200);expect(h.model).not.toHaveBeenCalled();
    const rows=h.rpc.mock.calls[0][1].p_rows;expect(rows.slice(0,5).every((x:any)=>x.tasks.length===0)).toBe(true);expect(rows[5].tasks.length).toBe(3);expect(rows[5].estimate_is_provisional).toBe(true);
  });
  it("surfaces stale, conflicting, missing RPC, and failed database writes as non-success",async()=>{
    for(const [data,error,status] of [[{status:"stale"},null,409],[{status:"conflict"},null,409],[{status:"not_found"},null,404],[null,{message:"private DB details"},503],[{status:"filled"},null,503]] as const){
      h.rpc.mockResolvedValue({data,error});const r=await req({projectId:P});expect(r.status).toBe(status);const body=await r.json();expect(body.success).toBe(false);expect(JSON.stringify(body)).not.toContain("private DB details");
    }
  });
});
