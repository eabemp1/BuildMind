import {beforeEach,describe,it,expect,vi} from "vitest";
import {getProjectSummaries} from "@/lib/data/projects";
const mocks=vi.hoisted(()=>({user:vi.fn(),from:vi.fn()}));
vi.mock("@/lib/supabase/client",()=>({createClient:()=>({auth:{getUser:mocks.user},from:mocks.from})}));
type Row=Record<string,unknown>;
type Result={data:Row[]|null,error:unknown,count:number|null};
const owner="owner",project="project",milestone="milestone";
const p={id:project,user_id:owner,name:"Café",description:"A booking app",startup_stage:"Idea",created_at:"2027-01-01"};
const m={id:milestone,project_id:project,user_id:owner,title:"Validate",stage:"Validation",status:"open",order_index:1};
const t={id:"task",milestone_id:milestone,user_id:owner,title:"Interview",is_completed:false,created_at:"2027-01-01"};
const ok=(rows:Row[]):Result=>({data:rows,error:null,count:rows.length});
function setup(patch:Record<string,Result>={}){
 const results:Record<string,Result>={projects:ok([p]),milestones:ok([m]),tasks:ok([t]),...patch};
 const queries:Record<string,any>={};
 mocks.from.mockImplementation(table=>{
   const q:any={select:vi.fn(),eq:vi.fn(),in:vi.fn(),order:vi.fn(),then:(resolve:any,reject:any)=>Promise.resolve(results[table]).then(resolve,reject)};
   for(const k of ["select","eq","in","order"])q[k].mockReturnValue(q);
   queries[table]=q;return q;
 });
 return queries;
}
beforeEach(()=>{vi.resetAllMocks();mocks.user.mockResolvedValue({data:{user:{id:owner}},error:null});});
describe("complete owner-bound project summaries",()=>{
 it("requires verified account before any project read",async()=>{
   setup();await expect(getProjectSummaries("other",true)).rejects.toThrow("Project owner changed");
   expect(mocks.from).not.toHaveBeenCalled();
 });
 it("confirmed empty means exactly zero rows",async()=>{
   setup({projects:ok([])});await expect(getProjectSummaries(owner,true)).resolves.toEqual([]);
 });
 it.each([
  {projects:{data:null,error:"unavailable",count:null}},
  {projects:{data:[],error:null,count:2}},
  {projects:ok([{...p,user_id:"peer"}])},
  {milestones:{data:[],error:"timeout",count:null}},
  {milestones:{data:[],error:null,count:1}},
  {milestones:ok([{...m,project_id:"other"}])},
  {tasks:{data:[],error:"timeout",count:null}},
  {tasks:{data:[],error:null,count:1}},
  {tasks:ok([{...t,milestone_id:"other"}])},
 ])("fails closed on unavailable, truncated, or out-of-scope data %j",async patch=>{
   setup(patch);await expect(getProjectSummaries(owner,true)).rejects.toBeTruthy();
 });
 it("normal exact rows retain existing summary semantics and query ownership",async()=>{
   const q=setup();const data=await getProjectSummaries(owner,true);
   expect(data[0]).toMatchObject({id:project,tasksTotal:1,tasksCompleted:0});
   for(const table of ["projects","milestones","tasks"]){expect(q[table].eq).toHaveBeenCalledWith("user_id",owner);}
   expect(q.projects.select).toHaveBeenCalledWith("*",{count:"exact"});
 });
 it("existing loose consumers keep their current partial-data behavior",async()=>{
   setup({milestones:{data:[],error:"timeout",count:null}});
   const data=await getProjectSummaries(owner);
   expect(data[0]).toMatchObject({id:project,tasksTotal:0});
 });
});
