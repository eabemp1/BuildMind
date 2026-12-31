import {describe,it,expect,vi,beforeEach,afterEach} from "vitest";
const F=vi.hoisted(()=>({getUser:vi.fn(),createPolar:vi.fn(),fetch:vi.fn(),admin:vi.fn()}));
vi.mock("@/lib/supabase/server",()=>({createClient:async()=>({auth:{getUser:F.getUser}})}));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:F.admin}));
vi.mock("@/lib/server/rateLimit",()=>({getClientIp:()=>"fixture",rateLimitAsync:async()=>({ok:true})}));
vi.mock("@/lib/billing/polar",()=>({createPolarCheckout:F.createPolar}));
import {POST} from "@/app/api/billing/checkout/route";
const USER="00000000-0000-4000-8000-000000000001";
function req(country:string|null,body:object={plan:"builder"}){return new Request("https://example.invalid/api/billing/checkout",{method:"POST",headers:{"Content-Type":"application/json",...(country?{"x-vercel-ip-country":country}:{})},body:JSON.stringify(body)});}
function preview(){vi.stubEnv("VERCEL_ENV","preview");vi.stubEnv("VERCEL_URL","example.invalid");vi.stubEnv("POLAR_SERVER","sandbox");vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL","https://staging.example.invalid");vi.stubEnv("POLAR_SANDBOX_SUPABASE_ORIGIN","https://staging.example.invalid");vi.stubEnv("POLAR_SANDBOX_QA_USER_ID",USER);}
beforeEach(()=>{vi.clearAllMocks();F.getUser.mockResolvedValue({data:{user:{id:USER,email:"fixture@example.invalid"}},error:null});F.createPolar.mockResolvedValue({url:"https://polar.sh/checkout/fixture"});vi.stubGlobal("fetch",F.fetch);vi.stubEnv("PAYSTACK_PAYMENT_PAUSED","true");vi.stubEnv("VERCEL_ENV","production");vi.stubEnv("POLAR_SERVER","production");vi.stubEnv("POLAR_LIVE_BILLING","1");});
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});
function noProvider(){expect(F.fetch).not.toHaveBeenCalled();expect(F.createPolar).not.toHaveBeenCalled();expect(F.admin).not.toHaveBeenCalled();}
describe("joint checkout retains qualified Preview only, live holds",()=>{
 it("anonymous never reaches either provider",async()=>{F.getUser.mockResolvedValue({data:{user:null},error:null});expect((await POST(req("GH"))).status).toBe(401);noProvider();});
 it.each(["US","NG",null])("live international stays held even if legacy enable flag is set: %s",async(country)=>{const r=await POST(req(country));expect(r.status).toBe(503);expect(r.headers.get("Cache-Control")).toBe("no-store");expect(await r.json()).toEqual({error:"International checkout is temporarily unavailable."});noProvider();});
 it("keeps both providers held on Hostless",async()=>{vi.stubEnv("VERCEL_ENV","");expect((await POST(req("GH"))).status).toBe(503);expect((await POST(req("US"))).status).toBe(503);noProvider();});
 it("cannot override non-Ghana proxy country with body during pause or untrusted geo",async()=>{expect((await POST(req("US",{country:"GH"}))).status).toBe(503);vi.stubEnv("PAYSTACK_PAYMENT_PAUSED","false");vi.stubEnv("VERCEL","0");vi.stubEnv("BUILDMIND_TRUSTED_VERCEL_GEO","false");expect((await POST(req("US",{country:"GH"}))).status).toBe(503);noProvider();});
 it("qualified Sandbox fixture from Ghana reaches only exact Preview, no Paystack, no founding discount",async()=>{preview();const r=await POST(req("GH",{founding_member:true}));expect(r.status).toBe(200);expect(await r.json()).toMatchObject({test:true,currency:"USD",tier:"standard"});expect(F.createPolar).toHaveBeenCalledWith(expect.objectContaining({userId:USER,email:"fixture@example.invalid",successUrl:"https://example.invalid/upgrade",isFoundingMember:false,priceTier:"standard"}));expect(F.fetch).not.toHaveBeenCalled();expect(F.admin).not.toHaveBeenCalled();});
 it.each([["POLAR_SANDBOX_QA_USER_ID","foreign"],["VERCEL_URL","other.example.invalid"],["NEXT_PUBLIC_SUPABASE_URL","https://production.example.invalid"],["POLAR_SERVER","production"]])("unqualified Preview %s denies either provider",async(key,value)=>{preview();vi.stubEnv(key,value);expect((await POST(req("GH"))).status).toBe(503);noProvider();});
 it("qualified Sandbox failure returns error, no fallback",async()=>{preview();F.createPolar.mockRejectedValueOnce(Error("fixture"));expect((await POST(req("US"))).status).toBe(502);expect(F.fetch).not.toHaveBeenCalled();});
});
