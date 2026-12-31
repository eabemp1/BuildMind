import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/progress/milestones/route";
const mocks=vi.hoisted(()=>({getUser:vi.fn(),admin:vi.fn()}));
vi.mock("@/app/api/ai/_planCheck",()=>({getRouteUser:mocks.getUser}));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:mocks.admin}));
const project="11111111-1111-4111-8111-111111111111";
const id="22222222-2222-4222-8222-222222222222";
const owner="test-owner";
const date="2025-01-01T00:00:00Z";
const request=(p=project)=>new Request(`https://example.invalid/api/progress/milestones?projectId=${p}`);
type Result={data:unknown;error:unknown;count?:number};
function query(result:Result) {
 const q={select:vi.fn(),eq:vi.fn(),in:vi.fn(),order:vi.fn(),limit:vi.fn(),maybeSingle:vi.fn().mockResolvedValue(result),
  then:(resolve:(r:Result)=>unknown,reject:(e:unknown)=>unknown)=>Promise.resolve(result).then(resolve,reject)};
 for(const key of ["select","eq","in","order","limit"] as const) q[key].mockReturnValue(q);
 return q;
}
const row={id,project_id:project,status:"decided",decision:"stop",decision_note:"A private lesson",updated_at:date};
const event={id:"33333333-3333-4333-8333-333333333333",experiment_id:id,who:"Contact",detail:"Private detail",created_at:date,kind:"interview_completed",corrects_id:null,synthetic:false,work_item_id:null,conversation_person_id:null};
function setup(overrides:Partial<Record<string,Result>>={}) {
 const values:Record<string,Result>={projects:{data:{id:project,user_id:owner,name:"Real workspace",description:null,problem:null},error:null},user_behavior_state:{data:{user_id:owner,key:"test_mode",value:{on:false}},error:null},
 customer_experiments:{data:[row],count:1,error:null},experiment_events:{data:[event],count:1,error:null},...overrides};
 const queries=Object.fromEntries(Object.entries(values).map(([key,value])=>[key,query(value)]));
 const from=vi.fn((table:string)=>queries[table]); mocks.admin.mockReturnValue({from});return{queries,from};
}
beforeEach(()=>{vi.resetAllMocks();mocks.getUser.mockResolvedValue({userId:owner})});
describe("evidence milestones route",()=>{
 it("authenticates and validates before any data lookup",async()=>{
  const {from}=setup();mocks.getUser.mockResolvedValueOnce(null);
  expect((await GET(request())).status).toBe(401);expect((await GET(request("bad"))).status).toBe(400);expect(from).not.toHaveBeenCalled();
 });
 it("fails closed for foreign and unavailable projects",async()=>{
  let {from,queries}=setup({projects:{data:null,error:null}});
  expect((await GET(request())).status).toBe(404);
  expect(queries.projects.eq).toHaveBeenCalledWith("id",project);
  expect(queries.projects.eq).toHaveBeenCalledWith("user_id",owner);
  expect(from).not.toHaveBeenCalledWith("customer_experiments");
  setup({user_behavior_state:{data:null,error:"unavailable"}});
  expect((await GET(request())).status).toBe(503);
 });
 it("suppresses explicit test mode and simulated projects; malformed mode is unavailable",async()=>{
  const {from}=setup({user_behavior_state:{data:{user_id:owner,key:"test_mode",value:{on:true}},error:null}});
  expect(await (await GET(request())).json()).toEqual({state:"inactive",interview:null,decision:null});
  expect(from).not.toHaveBeenCalledWith("customer_experiments");
  setup({projects:{data:{id:project,user_id:owner,name:"Synthetic demonstration",description:null,problem:null},error:null}});
  expect(await (await GET(request())).json()).toEqual({state:"inactive",interview:null,decision:null});
  setup({user_behavior_state:{data:{user_id:owner,key:"test_mode",value:null},error:null}});
  expect((await GET(request())).status).toBe(503);
 });
 it("a successful absent preference is the documented default off",async()=>{
   setup({user_behavior_state:{data:null,error:null}});
   expect((await (await GET(request())).json()).interview).toEqual({recordedAt:"2025-01-01T00:00:00.000Z"});
 });
 it("only returns fixed aggregate proof and uses bounded owner/project reads",async()=>{
  const {queries}=setup();const res=await GET(request());const body=await res.json();
  expect(res.headers.get("Cache-Control")).toBe("private, no-store");
  expect(body).toEqual({state:"available",interview:{recordedAt:"2025-01-01T00:00:00.000Z"},decision:{decision:"stop"}});
  expect(queries.customer_experiments.eq).toHaveBeenCalledWith("user_id",owner);expect(queries.customer_experiments.eq).toHaveBeenCalledWith("project_id",project);
  expect(queries.customer_experiments.limit).toHaveBeenCalledWith(21);expect(queries.experiment_events.eq).toHaveBeenCalledWith("user_id",owner);
  expect(queries.experiment_events.in).toHaveBeenCalledWith("experiment_id",[id]);expect(queries.experiment_events.limit).toHaveBeenCalledWith(1001);
  expect(JSON.stringify(body)).not.toContain("Private");expect(JSON.stringify(body)).not.toContain("Contact");
 });
 it("does not treat truncated or failed history as zero or success",async()=>{
  for(const patch of [{customer_experiments:{data:[row],count:21,error:null}},{experiment_events:{data:[event],count:2,error:null}},{experiment_events:{data:null,error:"failed"}},{customer_experiments:{data:[{...row,project_id:id}],count:1,error:null}}]){
    setup(patch);expect((await GET(request())).status).toBe(503);
  }
 });
});
