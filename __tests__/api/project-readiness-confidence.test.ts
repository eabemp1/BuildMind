import { describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ admin: vi.fn(), browser: vi.fn() }));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:mocks.admin}));
vi.mock("@/lib/supabase/server",()=>({createClient:mocks.browser}));
import { getProjectReadiness } from "@/lib/server/projectReadiness";
import { POST } from "@/app/api/project/level-up/route";

const U="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", P="11111111-1111-4111-8111-111111111111", OTHER="22222222-2222-4222-8222-222222222222";

function dbFixture(scored:boolean) {
  const now=new Date().toISOString();
  const reflection=(project_id:string|null,confidence:number|null,outcome="completed")=>({user_id:U,project_id,confidence,outcome,created_at:now});
  const tables:Record<string,Record<string,any>[]> = {
    projects:[{id:P,user_id:U,startup_stage:"Idea",current_mrr:0,updated_at:now,execution_score:0}],
    milestones:[{id:"m",user_id:U,project_id:P,title:"Learn",status:"completed",stage:"Idea"}],
    tasks:[{id:"t",user_id:U,milestone_id:"m",is_completed:true,milestones:{project_id:P}}],
    project_stage_evidence:[{user_id:U,project_id:P,from_stage:"Idea",to_stage:"Validation",evidence_type:"artifact"},{user_id:U,project_id:P,from_stage:"Idea",to_stage:"Validation",evidence_type:"founder_judgment"}],
    reflections:[reflection(P,5),reflection(P,5),reflection(null,null),...(scored?[reflection(P,4)]:[]),reflection(OTHER,5),reflection(OTHER,5),reflection(OTHER,5),reflection(OTHER,1,"blocked"),reflection(OTHER,1,"blocked")],
    founder_context:[{user_id:U,last_checkin_date:now,days_inactive:0}],
  };
  const queries:Array<{table:string;filter:string;value:unknown}>=[];
  const from=(table:string)=>{
    let rows=[...(tables[table]??[])], head=false, limit=Infinity;
    const get=(r:Record<string,any>,k:string)=>k.split(".").reduce((o,key)=>o?.[key],r);
    const res=()=>({data:head?null:rows.slice(0,limit),count:rows.length,error:null});
    const q:any={
      select:(_:string,opts?:{head?:boolean})=>{head=!!opts?.head;return q;},
      eq:(k:string,v:unknown)=>{queries.push({table,filter:k,value:v});rows=rows.filter(r=>get(r,k)===v);return q;},
      or:(filter:string)=>{queries.push({table,filter:"or",value:filter});expect(filter).toBe(`project_id.eq.${P},project_id.is.null`);rows=rows.filter(r=>r.project_id===P||r.project_id===null);return q;},
      gte:(k:string,v:string)=>{rows=rows.filter(r=>get(r,k)>=v);return q;},
      in:(k:string,v:unknown[])=>{rows=rows.filter(r=>v.includes(get(r,k)));return q;},
      order:()=>q,limit:(n:number)=>{limit=n;return q;},
      maybeSingle:async()=>({data:rows[0]??null,error:null}),
      then:(resolve:any,reject:any)=>Promise.resolve(res()).then(resolve,reject),
    };
    return q;
  };
  return {db:{from},queries};
}
describe("native readiness consumers",()=>{
  for(const scored of [false,true]) it(scored?"allow three actually scored project reflections":"deny stage-ready status when the third score is missing",async()=>{
    const {db,queries}=dbFixture(scored);
    mocks.admin.mockReturnValue(db);
    mocks.browser.mockResolvedValue({auth:{getUser:async()=>({data:{user:{id:U}},error:null})}});
    const standing=await getProjectReadiness(U,P);
    const response=await POST(new Request("https://fixture.invalid/api/project/level-up",{method:"POST",body:JSON.stringify({project_id:P})}));
    expect(response.status).toBe(200);
    const body=await response.json();
    for(const readiness of [standing!.readiness,body.readiness]) {
      expect(readiness.tier).toBe(scored?"ready":"checklist_only");
      expect(readiness.reflection).toMatchObject({count:scored?4:3,confidenceCount:scored?3:2,avgConfidence:scored?4.7:5,overrides:0,meetsBar:scored});
    }
    expect(queries.filter(q=>q.table==="reflections"&&q.filter==="or")).toHaveLength(4);
    expect(queries.filter(q=>q.table==="tasks"&&q.filter==="user_id").length).toBeGreaterThanOrEqual(2);
  });
});
