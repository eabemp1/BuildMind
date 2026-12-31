import {expect,it,vi} from "vitest";
const state=vi.hoisted(()=>({fail:false,filters:[] as string[]}));
vi.mock("@/app/api/ai/_planCheck",()=>({getRouteUser:async()=>({userId:"owner"})}));
vi.mock("@/lib/server/adminAuth",()=>({isAdminUser:async()=>true}));
vi.mock("@/lib/server/adminDashboardRead",()=>({completeAdminRows:async(_a:any,table:string)=>{if(state.fail)throw Error("private");return table==="reflexion_learning_log"?[{outcome:"completed"},{outcome:"partial"},{outcome:"pending"},{outcome:"learned"},{outcome:null}]:[];}}));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:()=>({from:(table:string)=>{const q:any={select:()=>q,gte:()=>q,lte:(k:string)=>{state.filters.push(table+":"+k);return q;},eq:()=>q,then:(resolve:any)=>resolve({count:10,error:null})};return q;}})}));
import {GET} from "@/app/api/admin/today-quality/route";
it("reports only matched denominators, due loops and explicitly pending rows",async()=>{
 const res=await GET(new Request("https://example.com/api/admin/today-quality"));expect(res.status).toBe(200);const body=await res.json();
 expect(state.filters.filter(s=>s==="today_loops:due_at")).toHaveLength(2);
 expect(body.pending).toBe(2);expect(body.counts.reflected).toBeNull();
 expect(body.slos.find((s:any)=>s.key==="reflection")).toMatchObject({status:"nodata",value:null});
 expect(body.slos.find((s:any)=>s.key==="loops")).toMatchObject({value:100});
});
it("fails closed on incomplete source",async()=>{state.fail=true;const res=await GET(new Request("https://example.com/api/admin/today-quality"));expect(res.status).toBe(503);expect(await res.json()).not.toHaveProperty("counts");});
