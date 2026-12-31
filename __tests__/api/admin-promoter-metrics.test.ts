import {expect,it,vi} from "vitest";
const state=vi.hoisted(()=>({fail:false}));
vi.mock("@/lib/supabase/server",()=>({createClient:async()=>({auth:{getUser:async()=>({data:{user:{id:"owner"}}})}})}));
vi.mock("@/lib/server/adminAuth",()=>({isAdminUser:async()=>true}));
vi.mock("@/lib/server/adminDashboardRead",()=>({completeAdminRows:async()=>[{id:"p",name:"Synthetic",access_token:"fixture",created_at:"2026-01-01"}]}));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:()=>({from:(table:string)=>{const q:any={select:()=>q,eq:()=>q,order:()=>q,limit:async()=>({data:Array.from({length:200},()=>({completed_at:"2026-01-01T00:00:00Z"})),error:null}),then:(resolve:any)=>resolve({count:table==="promoter_activity"?250:5,error:state.fail?{message:"private"}:null})};return q;}})}));
import {GET} from "@/app/api/promote/list/route";
it("uses the exact count rather than calling a 200-row sample a total",async()=>{const r=await GET();expect(r.status).toBe(200);expect((await r.json()).promoters[0]).toMatchObject({totalLogged:250,momentumSample:200,conversions:5});});
it("does not turn a failed conversion or total read into zero",async()=>{state.fail=true;const r=await GET();expect(r.status).toBe(503);expect(await r.json()).not.toHaveProperty("promoters");});
