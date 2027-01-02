import { afterEach,beforeEach,describe,expect,it,vi } from "vitest";
const m=vi.hoisted(()=>({user:vi.fn(),project:vi.fn(),rpc:vi.fn(),list:vi.fn(),tick:vi.fn(),from:vi.fn()}));
vi.mock("@/lib/supabase/server",()=>({createClient:async()=>({auth:{getUser:m.user}})}));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:()=>({rpc:m.rpc,from:m.from})}));
vi.mock("@/lib/work/missions/runner",()=>({runMissionTick:m.tick}));
import { GET,POST } from "@/app/api/work/missions/route";
import { POST as Tick } from "@/app/api/cron/work-missions/route";
const U="aaaaaaaa-0000-4000-8000-000000000000",P="aaaaaaaa-1111-4111-8111-111111111111",O="aaaaaaaa-2222-4222-8222-222222222222",M="aaaaaaaa-3333-4333-8333-333333333333";
const request={goal:"first_customers",channel:"email",testOnly:true,maxSpendMicros:0,consent:true};
const valid={action:"start",projectId:P,operationId:O,request};
const post=(body:unknown,origin="https://buildmind.live")=>new Request("http://0.0.0.0:8000/api/work/missions",{method:"POST",headers:{origin,"content-type":"application/json"},body:JSON.stringify(body)});
const get=()=>new Request("https://buildmind.live/api/work/missions?projectId="+P);
const row={id:M,project_id:P,state:"queued",revision:0,request,attempts:0,artifact:null,reason:null,created_at:"x",updated_at:"x",expires_at:"x",lease_token:O};
beforeEach(()=>{
 vi.stubEnv("WORK_MISSIONS_TEST_ONLY","1");vi.stubEnv("WORK_MISSIONS_TEST_USERS",U);vi.stubEnv("APP_URL","https://buildmind.live");
 vi.stubEnv("WORK_MISSIONS_WORKER_TEST_ONLY","1");vi.stubEnv("CRON_SECRET","x".repeat(32));
 m.user.mockResolvedValue({data:{user:{id:U}},error:null});m.project.mockResolvedValue({data:{id:P,user_id:U},error:null});
 m.rpc.mockResolvedValue({data:{result:"created",mission:row},error:null});m.list.mockResolvedValue({data:[row],error:null});
 m.tick.mockResolvedValue("saved");
 m.from.mockImplementation((table:string)=>{const q:any={select:vi.fn(()=>q),eq:vi.fn(()=>q),maybeSingle:m.project,order:vi.fn(()=>q),limit:m.list};return q;});
});
afterEach(()=>{vi.unstubAllEnvs();vi.clearAllMocks();});
describe("mission API scope and admission",()=>{
 it("is dark by default without touching auth or DB",async()=>{vi.stubEnv("WORK_MISSIONS_TEST_ONLY","0");
 expect((await GET(get())).status).toBe(404);expect((await POST(post(valid))).status).toBe(404);
 expect(m.user).not.toHaveBeenCalled();expect(m.rpc).not.toHaveBeenCalled();});
 it("rejects external Origin, paid/unsupported tool input and foreign project before mutation",async()=>{
 expect((await POST(post(valid,"https://evil.invalid"))).status).toBe(403);
 expect((await POST(post({...valid,request:{...request,maxSpendMicros:1}}))).status).toBe(400);
 expect((await POST(post({...valid,request:{...request,goal:"prepare_launch"}}))).status).toBe(400);
 m.project.mockResolvedValue({data:null,error:null});expect((await POST(post(valid))).status).toBe(404);
 expect(m.rpc).not.toHaveBeenCalled();});
 it("fails closed on project/read error and GET cannot execute",async()=>{
 m.project.mockResolvedValue({data:null,error:{message:"unavailable"}});expect((await GET(get())).status).toBe(503);expect((await POST(post(valid))).status).toBe(503);
 m.project.mockResolvedValue({data:{id:P,user_id:U},error:null});const r=await GET(get());expect(r.status).toBe(200);
 expect((await r.json()).missions[0]).not.toHaveProperty("lease_token");expect(m.rpc).not.toHaveBeenCalled();});
 it("accepts one scoped test start and no lease token in response",async()=>{
 const r=await POST(post(valid));expect(r.status).toBe(201);
 expect(m.rpc).toHaveBeenCalledWith("start_work_mission",{p_user:U,p_project:P,p_operation:O,p_request:request});
 expect((await r.json()).mission).not.toHaveProperty("lease_token");});
 it("requires worker-specific flag and cron authorization; one tick, no user-supplied ID",async()=>{
 const r=(secret:string)=>new Request("https://fixture.invalid/api/cron/work-missions",{method:"POST",headers:{authorization:"Bearer "+secret},body:JSON.stringify({userId:"spoof"})});
 vi.stubEnv("WORK_MISSIONS_WORKER_TEST_ONLY","0");expect((await Tick(r("x".repeat(32)))).status).toBe(404);
 vi.stubEnv("WORK_MISSIONS_WORKER_TEST_ONLY","1");expect((await Tick(r("wrong"))).status).toBe(401);expect(m.tick).not.toHaveBeenCalled();
 expect((await Tick(r("x".repeat(32)))).status).toBe(200);expect(m.tick).toHaveBeenCalledTimes(1);expect(m.tick.mock.calls[0][1]).toEqual([U]);});
});
