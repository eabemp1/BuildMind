import {afterEach,beforeEach,expect,it,vi} from "vitest";
const state=vi.hoisted(()=>({fail:false,admin:true,badCount:false,filters:[] as string[]}));
vi.mock("@/app/api/ai/_planCheck",()=>({getRouteUser:async()=>({userId:"owner"})}));
vi.mock("@/lib/server/adminAuth",()=>({isAdminUser:async()=>state.admin}));
vi.mock("@/lib/server/adminDashboardRead",()=>({completeAdminRows:async(_a:unknown,table:string,_cols:string,_keys:string[],filter?:(q:any)=>any)=>{
 if(state.fail)throw Error("private");
 const q={like:(k:string,v:string)=>{state.filters.push(k+":"+v);return q;},or:(v:string)=>{state.filters.push(v);return q;},in:(k:string,v:string[])=>{state.filters.push(table+":"+k+":"+v.join(","));return q;},gte:()=>q,lte:()=>q};
 filter?.(q);
 const at="2026-12-30T01:00:00Z",base={user_id:"u1",project_id:"p1",action_shown:"Interview 5 active users about onboarding",created_at:at,recommendation_shown_at:at};
 if(table==="reflexion_learning_log")return [
   ...["completed","partial","pending","learned",null].map((outcome,i)=>({...base,id:String(i),session_id:"today_action:p1:"+i,outcome,...(i===0?{created_at:"2026-12-10T00:00:00Z",prediction_source:"founder_intelligence"}:i===1?{recommendation_shown_at:null}:i===4?{project_id:null}:{})})),
   {...base,id:"bare",session_id:"founder_intelligence:bare",prediction_source:"founder_intelligence",outcome:"pending"}
 ];
 if(table==="reflections")return [{id:"other",user_id:"u1",project_id:"p2",created_at:"2026-12-29T00:00:00Z",what_happened:"I have no users yet, nobody has signed up"}];
 return [];
}}));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:()=>({from:(table:string)=>{const q:any={select:()=>q,gte:()=>q,lte:(k:string)=>{state.filters.push(table+":"+k);return q;},eq:()=>q,then:(resolve:any)=>resolve({count:state.badCount?NaN:10,error:null})};return q;}})}));
import {GET} from "@/app/api/admin/today-quality/route";
const request=(replay=false)=>new Request("https://example.com/api/admin/today-quality"+(replay?"?replay=1&days=21":""));
beforeEach(()=>{vi.useFakeTimers();vi.setSystemTime(new Date("2027-01-02T00:00:00Z"));state.fail=false;state.admin=true;state.badCount=false;state.filters=[];});
afterEach(()=>vi.useRealTimers());
it("reports only matched denominators, due loops and explicitly pending rows, including adopted predictions",async()=>{
 const res=await GET(request());expect(res.status).toBe(200);const body=await res.json();
 expect(state.filters.filter(s=>s==="today_loops:due_at")).toHaveLength(2);
 expect(state.filters.some(s=>s.includes("recommendation_shown_at.gte.")&&s.includes("recommendation_shown_at.is.null"))).toBe(true);
 expect(body.pending).toBe(2);expect(body.counts).toMatchObject({generated:5,completed:1,partial:1,reflected:null});
 expect(body.legacyTimeCount).toBe(1);
 expect(body.slos.find((s:any)=>s.key==="reflection")).toMatchObject({status:"nodata",value:null});
 expect(body.slos.find((s:any)=>s.key==="loops")).toMatchObject({value:100});
});
it("replay scopes reads by owner and project, excludes ambiguous rows and serializes no pair IDs",async()=>{
 const res=await GET(request(true));expect(res.status).toBe(200);const body=await res.json();
 expect(body.replay).toMatchObject({total:4,flagged:0,excludedUnscoped:1,legacyTimeCount:1});
 expect(state.filters).toContain("reflections:user_id:u1");
 expect(state.filters).toContain("reflections:project_id:p1");
 expect(state.filters).toContain("today_feedback:project_id:p1");
 expect(JSON.stringify(body)).not.toContain("u1");expect(JSON.stringify(body)).not.toContain("p1");
 expect(res.headers.get("cache-control")).toBe("private, no-store");
});
it("fails closed on incomplete source or invalid count",async()=>{
 state.fail=true;let res=await GET(request());expect(res.status).toBe(503);expect(await res.json()).not.toHaveProperty("counts");
 state.fail=false;state.badCount=true;res=await GET(request());expect(res.status).toBe(503);expect(await res.json()).not.toHaveProperty("counts");
});
it("denies non-admin before any reads",async()=>{state.admin=false;expect((await GET(request(true))).status).toBe(403);expect(state.filters).toEqual([]);});
