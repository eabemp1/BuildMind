import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
const m=vi.hoisted(()=>({getUser:vi.fn(),admin:vi.fn()}));
vi.mock("@/lib/supabase/server",()=>({createClient:async()=>({auth:{getUser:m.getUser}})}));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:m.admin}));
import {GET} from "@/app/api/billing/availability/route";
const request=new Request("https://fixture.invalid/api/billing/availability");
beforeEach(()=>{vi.resetAllMocks();vi.stubEnv("BUILDMIND_POLAR_PRODUCTION_MODE","");vi.stubEnv("BUILDMIND_POLAR_SANDBOX_MODE","");vi.stubEnv("POLAR_SERVER","");vi.stubEnv("VERCEL_ENV","");vi.stubEnv("PAYSTACK_PAYMENT_PAUSED","true");
 m.getUser.mockResolvedValue({data:{user:{id:"00000000-0000-4000-8000-000000000001",email:"synthetic@fixture.invalid"}},error:null});
 m.admin.mockImplementation(()=>{throw Error("DB access forbidden");});vi.stubGlobal("fetch",vi.fn(()=>{throw Error("Provider access forbidden");}));});
afterEach(()=>{expect(m.admin).not.toHaveBeenCalled();expect(fetch).not.toHaveBeenCalled();vi.unstubAllEnvs();vi.unstubAllGlobals();});
describe("availability read entry point",()=>{
 it("requires authenticated session and is private no-store",async()=>{m.getUser.mockResolvedValue({data:{user:null},error:null});const r=await GET(request);expect(r.status).toBe(401);expect(r.headers.get("cache-control")).toBe("private, no-store");expect(await r.json()).toEqual({ok:false});});
 it("returns only closed decisions, no secret/user/tier/price",async()=>{const r=await GET(request);expect(r.status).toBe(200);expect(r.headers.get("cache-control")).toBe("private, no-store");expect(await r.json()).toEqual({ok:true,paystack:"paused",polar:"unavailable"});});
 it("auth exception leaves options unknown",async()=>{m.getUser.mockRejectedValue(new Error("private failure"));const r=await GET(request);expect(r.status).toBe(503);expect(await r.json()).toEqual({ok:false});});
});
