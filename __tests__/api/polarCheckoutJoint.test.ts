import {describe,it,expect,vi,beforeEach,afterEach} from "vitest";
import {LIVE_ORIGIN,STAGE_ORIGIN,LIVE_DB,QA_USER,STAGE_PRODUCT,sandboxIngress,liveIngress} from "../billing/polarIngressFixture";
const F=vi.hoisted(()=>({getUser:vi.fn(),createPolar:vi.fn(),fetch:vi.fn(),admin:vi.fn(),limit:vi.fn()}));
vi.mock("@/lib/supabase/server",()=>({createClient:async()=>({auth:{getUser:F.getUser}})}));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:F.admin}));
vi.mock("@/lib/server/rateLimit",()=>({getClientIp:()=>"fixture",rateLimitAsync:F.limit}));
vi.mock("@/lib/billing/polar",()=>({createPolarCheckout:F.createPolar}));
import {POST} from "@/app/api/billing/checkout/route";
const USER=QA_USER,PATH="/api/billing/checkout";
function req(country:string|null,body:object={plan:"builder"},opts:{url?:string;headers?:Record<string,string|null>}={}){
 const origin=process.env.POLAR_SANDBOX_ENABLED==="1"?STAGE_ORIGIN:LIVE_ORIGIN;
 const headers=new Headers({"Content-Type":"application/json",host:new URL(origin).host,origin,...(country?{"x-vercel-ip-country":country}:{})});
 for(const [name,value] of Object.entries(opts.headers??{})) if(value===null) headers.delete(name); else headers.set(name,value);
 return new Request(opts.url??origin+PATH,{method:"POST",headers,body:JSON.stringify(body)});
}
beforeEach(()=>{vi.clearAllMocks();F.getUser.mockResolvedValue({data:{user:{id:USER,email:"fixture@example.invalid"}},error:null});F.createPolar.mockResolvedValue({url:"https://sandbox.polar.sh/checkout/fixture"});F.limit.mockResolvedValue({ok:true});vi.stubGlobal("fetch",F.fetch);vi.stubEnv("PAYSTACK_PAYMENT_PAUSED","true");liveIngress();});
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});
function noProvider(){expect(F.fetch).not.toHaveBeenCalled();expect(F.createPolar).not.toHaveBeenCalled();expect(F.admin).not.toHaveBeenCalled();}
describe("joint checkout admits only explicitly isolated portable Sandbox; live holds",()=>{
 it("anonymous never reaches either provider",async()=>{F.getUser.mockResolvedValue({data:{user:null},error:null});expect((await POST(req("GH"))).status).toBe(401);noProvider();});
 it.each(["US","NG",null])("live international stays held even if both live gates are set: %s",async(country)=>{const r=await POST(req(country));expect(r.status).toBe(503);expect(r.headers.get("Cache-Control")).toBe("no-store");expect(await r.json()).toEqual({error:"International checkout is temporarily unavailable."});noProvider();});
 it("keeps both providers held on Hostless",async()=>{vi.stubEnv("VERCEL_ENV","");expect((await POST(req("GH"))).status).toBe(503);expect((await POST(req("US"))).status).toBe(503);noProvider();});
 it("does not treat a spoofable geo header as trusted during pause or untrusted geo",async()=>{expect((await POST(req("US",{country:"GH"}))).status).toBe(503);vi.stubEnv("PAYSTACK_PAYMENT_PAUSED","false");vi.stubEnv("VERCEL","0");vi.stubEnv("BUILDMIND_TRUSTED_VERCEL_GEO","false");expect((await POST(req("US",{country:"GH"}))).status).toBe(503);noProvider();});
 it("qualified Sandbox uses pinned Hostless-independent origin, exact QA, no founding discount",async()=>{
   sandboxIngress();expect(process.env.VERCEL_ENV).toBe("");
   const r=await POST(req("GH",{founding_member:true,plan:"free",user_id:"foreign"}));
   expect(r.status).toBe(200);expect(await r.json()).toMatchObject({test:true,currency:"USD",tier:"standard"});
   expect(F.createPolar).toHaveBeenCalledWith(expect.objectContaining({userId:USER,email:"fixture@example.invalid",successUrl:STAGE_ORIGIN+"/upgrade",isFoundingMember:false,plan:"builder",priceTier:"standard"}));
   expect(F.fetch).not.toHaveBeenCalled();expect(F.admin).not.toHaveBeenCalled();
 });
 it.each([
   ["POLAR_SANDBOX_QA_USER_ID","foreign"],["POLAR_SANDBOX_ENABLED","0"],["POLAR_SANDBOX_APP_ORIGIN","https://other.invalid"],
   ["NEXT_PUBLIC_SUPABASE_URL",LIVE_DB],["POLAR_SERVER","production"],["POLAR_SANDBOX_BUILDER_PRODUCT_ID",""],
 ])("unqualified Sandbox %s denies both providers before Auth or limiter",async(key,value)=>{
   sandboxIngress();vi.stubEnv(key,value);expect((await POST(req("GH"))).status).toBe(503);noProvider();
   expect(F.getUser).not.toHaveBeenCalled();expect(F.limit).not.toHaveBeenCalled();
 });
 it("does not allow old Preview marker to activate or fall through to live Paystack",async()=>{
   vi.stubEnv("VERCEL_ENV","preview");vi.stubEnv("VERCEL_URL","buildmind.live");vi.stubEnv("PAYSTACK_PAYMENT_PAUSED","false");
   expect((await POST(req("GH",{country:"GH"}))).status).toBe(503);noProvider();expect(F.getUser).not.toHaveBeenCalled();
 });
 it.each([
   {url:"https://wrong.invalid/api/billing/checkout",headers:{"x-forwarded-host":"protected-stage.invalid"}},
   {url:"http://protected-stage.invalid/api/billing/checkout",headers:{"x-forwarded-proto":"https"}},
   {headers:{host:"wrong.invalid","x-forwarded-host":"protected-stage.invalid"}},
   {headers:{origin:null}},{headers:{origin:"https://wrong.invalid"}},
   {headers:{"x-forwarded-host":"wrong.invalid"}},{headers:{"x-forwarded-proto":"http"}},
   {url:STAGE_ORIGIN+"/api/billing/checkout?spoof=1"},
 ])("rejects wrong transport/origin before database access %j",async(opts)=>{
   sandboxIngress();const r=await POST(req("GH",{country:"GH"},opts as Parameters<typeof req>[2]));expect(r.status).toBe(503);noProvider();expect(F.getUser).not.toHaveBeenCalled();expect(F.limit).not.toHaveBeenCalled();
 });
 it("rejects authenticated non-QA owner before either provider",async()=>{
   sandboxIngress();F.getUser.mockResolvedValue({data:{user:{id:"00000000-0000-4000-8000-000000000003",email:"other@example.invalid"}},error:null});
   expect((await POST(req("GH"))).status).toBe(503);noProvider();
 });
 it("qualified Sandbox failure returns error, no fallback",async()=>{sandboxIngress();F.createPolar.mockRejectedValueOnce(Error("fixture"));expect((await POST(req("US"))).status).toBe(502);expect(F.fetch).not.toHaveBeenCalled();});
 it.each(["https://polar.sh/checkout/live","https://sandbox.polar.sh.evil.invalid/checkout/x"])("SDK result is held unless exact Sandbox checkout URL %s",async(url)=>{
   sandboxIngress();F.createPolar.mockResolvedValueOnce({url});expect((await POST(req("US"))).status).toBe(502);expect(F.fetch).not.toHaveBeenCalled();
 });
});
