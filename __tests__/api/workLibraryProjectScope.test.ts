import {describe,it,expect,vi} from "vitest";
const h=vi.hoisted(()=>({load:vi.fn(async(_db:unknown,_owner:string,project:string)=>({name:"Exact "+project,targetUsers:"Owned audience",problem:"",description:"",stage:"validation"}))}));
vi.mock("@/app/api/ai/_planCheck",()=>({getRouteUser:async()=>({userId:"aaaaaaaa-0000-4000-8000-000000000000"})}));
vi.mock("@/app/api/ai/_utils",()=>({hasAdminEnv:()=>true}));
vi.mock("@/lib/prep/engine",()=>({loadProject:h.load}));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:()=>({from(){const q:any={select:()=>q,eq:()=>q,order:()=>q,limit:async()=>({data:[],error:null})};return q;}})}));
const P="aaaaaaaa-1111-4111-8111-111111111111";
describe("Work library defaults use selected project, not latest",()=>{
 it("passes explicit selected project to owner-scoped loader while keeping library",async()=>{
  const {GET}=await import("@/app/api/work/items/route");const r=await GET(new Request("https://fixture.invalid/api/work/items?projectId="+P));expect(await r.json()).toMatchObject({ok:true,items:[],project:{name:"Exact "+P}});
  expect(h.load).toHaveBeenCalledWith(expect.any(Object),"aaaaaaaa-0000-4000-8000-000000000000",P);
 });
 it("missing or malformed project never falls back to latest",async()=>{
  h.load.mockClear();const {GET}=await import("@/app/api/work/items/route");for(const suffix of ["","?projectId=invalid"]){const r=await GET(new Request("https://fixture.invalid/api/work/items"+suffix));expect(await r.json()).toMatchObject({ok:true,project:null});}expect(h.load).not.toHaveBeenCalled();
 });
});
