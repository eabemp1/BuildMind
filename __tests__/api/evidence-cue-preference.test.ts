import {describe,it,expect,vi} from "vitest";
import {NextRequest} from "next/server";
import {PATCH,GET} from "@/app/api/user/behavior-state/route";
import {cueStateKey,EVIDENCE_CUE_PREF} from "@/lib/evidenceCue";
const owner="11111111-1111-4111-8111-111111111111",project="22222222-2222-4222-8222-222222222222";
const mocks=vi.hoisted(()=>({auth:vi.fn(),from:vi.fn(),upsert:vi.fn()}));
vi.mock("@/lib/supabase/server",()=>({createClient:async()=>({auth:{getUser:mocks.auth}})}));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:()=>({from:mocks.from})}));
const request=(values:Record<string,unknown>)=>new NextRequest("https://example.invalid/api/user/behavior-state",{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({values})});
describe("separate cue opt-in preference",()=>{
 it("only exact boolean true opts in and the generic API cannot write durable scoped dismissal keys",async()=>{
  mocks.auth.mockResolvedValue({data:{user:{id:owner}},error:null});mocks.upsert.mockResolvedValue({error:null});mocks.from.mockReturnValue({upsert:mocks.upsert});
  for(const value of [true,false,"true",1,null]){
   const r=await PATCH(request({[EVIDENCE_CUE_PREF]:value,[cueStateKey(project)]:{dismissed:[]}}));expect(r.status).toBe(200);
   expect(mocks.upsert).toHaveBeenLastCalledWith([expect.objectContaining({user_id:owner,key:EVIDENCE_CUE_PREF,value:value===true})],{onConflict:"user_id,key"});
  }
 });
 it("durable cue state cannot be retrieved through the generic preference API",async()=>{
  mocks.auth.mockResolvedValue({data:{user:{id:owner}},error:null});mocks.from.mockClear();
  const r=await GET(new NextRequest("https://example.invalid/api/user/behavior-state?keys="+encodeURIComponent(cueStateKey(project))));
  expect(await r.json()).toEqual({ok:true,values:{}});expect(mocks.from).not.toHaveBeenCalled();
 });
});
