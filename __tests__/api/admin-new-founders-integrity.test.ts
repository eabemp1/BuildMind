import {afterEach,beforeEach,expect,it,vi} from "vitest";
const state=vi.hoisted(()=>({admin:true,fail:false,changed:false,reads:[] as string[]}));
vi.mock("@/app/api/ai/_planCheck",()=>({getRouteUser:async()=>({userId:"owner"})}));
vi.mock("@/lib/server/adminAuth",()=>({isAdminUser:async()=>state.admin}));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:()=>({})}));
vi.mock("@/lib/server/adminDashboardRead",()=>({
  completeAdminAuthUsers:async()=>[{id:"owner",email:"owner@fixture.invalid"},{id:"founder",email:"founder@fixture.invalid"},{id:"qa",email:"founder+qa@fixture.invalid"}],
  completeAdminRows:async(_a:unknown,table:string,columns:string,_keys:string[],filter?:(q:any)=>any)=>{
    state.reads.push(table);
    if(state.fail && table==="reflexion_learning_log")throw Error("private fixture error");
    const filters:Record<string,string[]>={};
    const q={in:(key:string,value:string[])=>{filters[key]=value;return q},like:()=>q,gte:()=>q,eq:()=>q};
    filter?.(q);
    const p1={id:"p1",user_id:"founder",created_at:"2026-12-29T00:00:00Z",name:"First",title:null,startup_stage:"Validation",target_users:"Example segment"};
    const p2={...p1,id:"p2",name:"Second",created_at:"2026-12-30T00:00:00Z"};
    if(table==="projects")return filter?[state.changed?{...p1,user_id:"owner"}:p1]:[p2,p1,{...p1,id:"q1",user_id:"qa"}];
    if(table==="profiles")return [{id:"owner"}];
    expect(filters.project_id).toEqual(["p1"]);
    expect(filters.user_id).toEqual(["founder"]);
    expect(columns).toContain("project_id");
    if(table==="today_quality_events")return [{id:"x",user_id:"founder",project_id:"p2",rules:["first_run_curated"],created_at:p2.created_at}];
    // Deliberately malicious/mis-scoped fixture row despite filter: pure scope check is a second guard.
    return [{id:"x",user_id:"founder",project_id:"p2",session_id:"today_action:p2:1",action_shown:"Other project",outcome:"completed",created_at:p2.created_at},
      ...["A","B","C","D"].map((action_shown,i)=>({id:String(i),user_id:"founder",project_id:"p1",session_id:"today_action:p1:"+i,action_shown,outcome:i===3?"completed":null,created_at:`2027-01-01T00:0${i}:00Z`}))];
  }
}));
import {GET} from "@/app/api/admin/new-founders/route";
const request=()=>new Request("https://fixture.invalid/api/admin/new-founders?days=7");
beforeEach(()=>{vi.useFakeTimers();vi.setSystemTime(new Date("2027-01-02T00:00:00Z"));state.admin=true;state.fail=false;state.changed=false;state.reads=[];});
afterEach(()=>vi.useRealTimers());
it("labels only first-project evidence and excludes owner and QA accounts",async()=>{
  const res=await GET(request());
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toBe("private, no-store");
  const data=await res.json();
  expect(data.founders).toHaveLength(1);
  expect(data.founders[0]).toMatchObject({label:"Founder 1",project:"First",recordedCompleted:1,finished:0,status:{level:"ok"},tasks:[{task:"A",curated:false},{task:"B"},{task:"C"}]});
  expect(JSON.stringify(data)).not.toContain("Other project");
  expect(JSON.stringify(data)).not.toContain("@fixture.invalid");
});
it("reports incomplete sources and changed cohort as unavailable, never a zero cohort",async()=>{
  state.fail=true;let res=await GET(request());expect(res.status).toBe(503);expect(await res.json()).not.toHaveProperty("founders");
  state.fail=false;state.changed=true;res=await GET(request());expect(res.status).toBe(503);expect(await res.json()).not.toHaveProperty("founders");
});
it("rejects non-admin before any data reads",async()=>{state.admin=false;expect((await GET(request())).status).toBe(403);expect(state.reads).toEqual([]);});
