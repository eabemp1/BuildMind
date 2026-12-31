import { expect,it,vi } from "vitest";
vi.mock("server-only",()=>({}));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:()=>null}));
import {completeAdminRows,completeAdminAuthUsers} from "@/lib/server/adminDashboardRead";
const fixture=(responses:any[])=>{const q:any={select:()=>q,order:()=>q,range:vi.fn(async()=>responses.shift())};return {from:()=>q} as any};
it("reads all pages including a server-capped short page",async()=>{expect(await completeAdminRows(fixture([{data:[{id:1}],count:2},{data:[{id:2}],count:2}]),"t","id",["id"])).toEqual([{id:1},{id:2}]);});
it("rejects duplicate, partial, changing count and errored reads",async()=>{
 for(const replies of [[{data:[{id:1}],count:2},{data:[{id:1}],count:2}],[{data:[],count:1}],[{data:[{id:1}],count:2},{data:[{id:2}],count:3}],[{data:null,error:{message:"private"},count:null}]]) await expect(completeAdminRows(fixture(replies),"t","id",["id"])).rejects.toThrow("unavailable or incomplete");
});
it("does not assume a short Auth page is a complete population",async()=>{
  const users=[{id:"a",created_at:"2026-12-31T00:00:00Z"},{id:"b",created_at:"2026-12-31T00:00:00Z"}];
  const listUsers=vi.fn(async()=>({data:{users:users.length?[users.shift()]:[]},error:null}));
  expect(await completeAdminAuthUsers({auth:{admin:{listUsers}}} as any)).toHaveLength(2);expect(listUsers).toHaveBeenCalledTimes(3);
});
