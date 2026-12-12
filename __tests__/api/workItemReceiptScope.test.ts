import {beforeEach,describe,expect,it,vi} from "vitest";
import {GET} from "@/app/api/work/items/route";
const m=vi.hoisted(()=>({auth:vi.fn(),env:vi.fn(),client:vi.fn()}));
vi.mock("@/app/api/ai/_planCheck",()=>({getRouteUser:m.auth}));
vi.mock("@/app/api/ai/_utils",()=>({hasAdminEnv:m.env}));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:m.client}));
vi.mock("@/lib/prep/engine",()=>({loadProject:vi.fn()}));
const owner="11111111-1111-4111-8111-111111111111";
const saved="aa110000-1111-4111-8111-111111111111", project="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const selected="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const entry={id:saved,kind:"evidence_test",project_id:project};
const req=()=>new Request(`http://localhost/api/work/items?id=${saved}&projectId=${selected}`);
function fixture(savedRow:unknown=entry,projectName:unknown={data:{name:"Alpha"}}){
 const filters:unknown[][]=[];
 const from=vi.fn((table:string)=>{
  const stage={select:vi.fn(()=>stage),eq:vi.fn((...values:unknown[])=>{filters.push([table,...values]);return stage;}),
    maybeSingle:vi.fn(async()=>table==="work_items"?{data:savedRow}:projectName)};
  return stage;
 });
 m.client.mockReturnValue({from});
 return {from,filters};
}
beforeEach(()=>{vi.clearAllMocks();m.auth.mockResolvedValue({userId:owner});m.env.mockReturnValue(true);});
describe("owned receipt project label",()=>{
 it("resolves only the stored project within the signed-in founder's row",async()=>{
  const f=fixture();const res=await GET(req());
  expect(f.filters).toEqual([
   ["work_items","id",saved],["work_items","user_id",owner],["projects","id",project],["projects","user_id",owner],
  ]);
  expect(res.headers.get("Cache-Control")).toBe("private, no-store");
  expect(await res.json()).toEqual({ok:true,item:entry,projectName:"Alpha"});
 });
 it("returns no competing project name when a lookup is unavailable",async()=>{
  fixture(entry,{data:null,error:{message:"temporarily down"}});
  expect(await (await GET(req())).json()).toEqual({ok:true,item:entry,projectName:null});
 });
 it("does not try to resolve a name without a receipt",async()=>{
  const f=fixture(null);
  expect((await GET(req())).status).toBe(404);
  expect(f.from).toHaveBeenCalledTimes(1);
 });
});
