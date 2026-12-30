import {beforeEach,afterEach,describe,it,expect,vi} from "vitest";
const h=vi.hoisted(()=>({user:"aaaaaaaa-0000-4000-8000-000000000000",plan:"free",items:new Map<string,any>(),writes:[] as any[],pending:new Map<string,string>(),owned:[] as string[],count:0,projectError:false,readError:false,gate:vi.fn(),model:vi.fn()}));
vi.mock("@/app/api/ai/_planCheck",()=>({getRouteUser:async()=>({userId:h.user,plan:h.plan})}));
vi.mock("@/app/api/ai/_utils",()=>({hasAdminEnv:()=>true}));
vi.mock("@/app/api/ai/_usageGate",()=>({gateAIUsage:h.gate}));
vi.mock("@/lib/work/engine",()=>({generateWork:h.model}));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:()=>({rpc:async(name:string,a:any)=>{
 if(name==="reserve_work_document"){
   if(h.items.has(a.p_item))return {data:"existing",error:null};
   if(h.pending.has(a.p_item))return {data:"busy",error:null};
   if(!a.p_builder&&h.count+h.pending.size>=2)return {data:"limit",error:null};
   h.pending.set(a.p_item,a.p_token);return {data:"reserved",error:null};
 }
 if(name==="finish_work_document"){
   if(h.pending.get(a.p_item)!==a.p_token)return {data:{status:"expired"},error:null};
   const row={id:a.p_item,user_id:a.p_user,project_id:a.p_project,kind:a.p_kind,title:a.p_title,inputs:a.p_inputs,payload:a.p_payload,status:"draft"};
   h.items.set(a.p_item,row);h.writes.push(row);h.pending.delete(a.p_item);h.count++;return {data:{status:"saved",item:row},error:null};
 }
 if(name==="release_work_document"){for(const [id,t] of h.pending)if(t===a.p_token)h.pending.delete(id);return {data:true,error:null};}
 throw Error("unexpected RPC");
 },from(table:string){
  const filters:any={};let inserted:any;
  const q:any={select:()=>q,eq:(k:string,v:unknown)=>{filters[k]=v;return q;},in:()=>q,gte:async()=>({count:h.count,error:null}),
    maybeSingle:async()=>table==="projects"?{data:h.owned.includes(filters.id)&&filters.user_id===h.user?{id:filters.id}:null,error:h.projectError?{message:"unavailable"}:null}:{
      data:Array.from(h.items.values()).find(row=>Object.entries(filters).every(([k,v])=>row[k]===v))??null,error:h.readError?{message:"unavailable"}:null},
    insert:(row:any)=>{inserted=row;return q;},single:async()=>{
      if(h.items.has(inserted.id))return {data:null,error:{code:"23505"}};
      const row={...inserted,updated_at:"2026-12-30T10:00:00Z"};h.items.set(inserted.id,row);h.writes.push(row);h.count++;return {data:row,error:null};
    }};return q;}})}));
const P="aaaaaaaa-1111-4111-8111-111111111111",Q="bbbbbbbb-1111-4111-8111-111111111111";
const base={projectId:P,audience:"Founders",learn:"Workflow"};
const post=async(body:unknown)=>(await import("@/app/api/work/interview-starter/route")).POST(new Request("https://fixture.invalid/api/work/interview-starter",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)}));
describe("explicit saved interview guide only",()=>{
 beforeEach(()=>{vi.stubEnv("WORK_INTERVIEW_STARTER_SAVE","1");h.plan="free";h.items.clear();h.pending.clear();h.writes=[];h.owned=[P];h.count=0;h.readError=false;h.projectError=false;h.gate.mockClear();h.model.mockClear();});
 afterEach(()=>vi.unstubAllEnvs());
 it("default-off save does not touch storage or provider",async()=>{vi.stubEnv("WORK_INTERVIEW_STARTER_SAVE","0");expect((await post(base)).status).toBe(404);expect(h.writes).toHaveLength(0);expect(h.gate).not.toHaveBeenCalled();expect(h.model).not.toHaveBeenCalled();});
 it("rejects foreign project, unverified reads and raw participant data without writes, quota or model",async()=>{
  expect((await post({...base,projectId:Q})).status).toBe(404);
  expect((await post({...base,answers:["RAW PRIVATE"]})).status).toBe(400);
  h.projectError=true;expect((await post(base)).status).toBe(503);h.projectError=false;h.readError=true;expect((await post(base)).status).toBe(503);
  expect(h.writes).toHaveLength(0);expect(h.gate).not.toHaveBeenCalled();expect(h.model).not.toHaveBeenCalled();
 });
 it("simultaneous same normalized brief and retry create exactly one standard saved survey",async()=>{
  h.count=1;
  const responses=await Promise.all([post(base),post({...base,audience:" Founders "})]);expect(responses.map(r=>r.status).sort()).toEqual([201,409]);
  const a=await responses.find(r=>r.status===201)!.json(),b=await (await post(base)).json();expect(a.item.id).toBe(b.item.id);expect(h.writes).toHaveLength(1);expect(h.count).toBe(2);expect(a.item.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(a.item).toMatchObject({project_id:P,user_id:h.user,kind:"survey",inputs:{audience:"Founders",learn:"Workflow"},status:"draft"});
  expect(Object.keys(a.item.inputs).sort()).toEqual(["audience","learn"]);expect(h.gate).not.toHaveBeenCalled();expect(h.model).not.toHaveBeenCalled();
  expect((await post(base)).status).toBe(200);expect(h.writes).toHaveLength(1);expect((await post({...base,learn:"Different guide"})).status).toBe(402);
 });
 it("honors existing document allowance on a fresh save, without consuming AI quota",async()=>{
  h.count=2;expect((await post(base)).status).toBe(402);expect(h.writes).toHaveLength(0);expect(h.gate).not.toHaveBeenCalled();
 });
 it("never overwrites a changed saved guide, and separate owned project has separate id",async()=>{
  const r=await post(base),data=await r.json();h.items.get(data.item.id).payload={title:"Owner-edited guide"};expect((await post(base)).status).toBe(409);expect(h.items.get(data.item.id).payload.title).toBe("Owner-edited guide");
  h.owned.push(Q);const fresh=await (await post({...base,projectId:Q})).json();expect(fresh.item.id).not.toBe(data.item.id);expect(h.writes).toHaveLength(2);
 });
});
