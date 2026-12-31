import {describe,it,expect,vi,beforeEach,afterEach} from "vitest";
import { portablePolarEnv, renderPolarEnv, renderTestHeaders, RENDER_TEST_ORIGIN, PORTABLE_SKU } from "../billing/portablePolarFixture";
const F=vi.hoisted(()=>({getUser:vi.fn(),createPolar:vi.fn(),fetch:vi.fn(),admin:vi.fn(),rpc:vi.fn()}));
vi.mock("@/lib/supabase/server",()=>({createClient:async()=>({auth:{getUser:F.getUser}})}));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:F.admin}));
vi.mock("@/lib/server/rateLimit",()=>({getClientIp:()=>"fixture",rateLimitAsync:async()=>({ok:true})}));
vi.mock("@/lib/billing/polar",()=>({createPolarCheckout:F.createPolar}));
import {POST} from "@/app/api/billing/checkout/route";
const CHECKOUT="00000000-0000-4000-8000-000000000099";
const USER="00000000-0000-4000-8000-000000000001";
function req(country:string|null,body:object={plan:"builder"}){return new Request("https://example.invalid/api/billing/checkout",{method:"POST",headers:{"Content-Type":"application/json",...(country?{"x-vercel-ip-country":country}:{})},body:JSON.stringify(body)});}
function preview(){vi.stubEnv("VERCEL_ENV","preview");vi.stubEnv("VERCEL_URL","example.invalid");vi.stubEnv("POLAR_SERVER","sandbox");vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL","https://staging.example.invalid");vi.stubEnv("POLAR_SANDBOX_SUPABASE_ORIGIN","https://staging.example.invalid");vi.stubEnv("POLAR_SANDBOX_QA_USER_ID",USER);vi.stubEnv("POLAR_BUILDER_PRODUCT_ID",PORTABLE_SKU);}
beforeEach(()=>{vi.clearAllMocks();F.getUser.mockResolvedValue({data:{user:{id:USER,email:"fixture@example.invalid"}},error:null});F.rpc.mockReset();F.rpc.mockImplementation(async(name:string)=>({data:name==="reserve_polar_checkout"?"reserved":"bound",error:null}));F.admin.mockReturnValue({rpc:F.rpc});F.createPolar.mockReset();F.createPolar.mockImplementation(async(p)=>({id:CHECKOUT,url:"https://sandbox.polar.sh/checkout/fixture",productId:PORTABLE_SKU,externalCustomerId:p.userId,metadata:{buildmind_attempt_id:p.attemptId},amount:3900,currency:"usd",allowTrial:false,allowDiscountCodes:false,discountId:null,discountAmount:0,netAmount:3900,status:"open"}));vi.stubGlobal("fetch",F.fetch);vi.stubEnv("PAYSTACK_PAYMENT_PAUSED","true");vi.stubEnv("VERCEL_ENV","production");vi.stubEnv("POLAR_SERVER","production");vi.stubEnv("POLAR_LIVE_BILLING","1");});
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});
function noProvider(){expect(F.fetch).not.toHaveBeenCalled();expect(F.createPolar).not.toHaveBeenCalled();expect(F.admin).not.toHaveBeenCalled();}
describe("joint checkout retains qualified Preview only, live holds",()=>{
 it("anonymous never reaches either provider",async()=>{F.getUser.mockResolvedValue({data:{user:null},error:null});expect((await POST(req("GH"))).status).toBe(401);noProvider();});
 it.each(["US","NG",null])("live international stays held even if legacy enable flag is set: %s",async(country)=>{const r=await POST(req(country));expect(r.status).toBe(503);expect(r.headers.get("Cache-Control")).toBe("no-store");expect(await r.json()).toEqual({error:"International checkout is temporarily unavailable."});noProvider();});
 it("keeps both providers held on Hostless",async()=>{vi.stubEnv("VERCEL_ENV","");expect((await POST(req("GH"))).status).toBe(503);expect((await POST(req("US"))).status).toBe(503);noProvider();});
 it("cannot override non-Ghana proxy country with body during pause or untrusted geo",async()=>{expect((await POST(req("US",{country:"GH"}))).status).toBe(503);vi.stubEnv("PAYSTACK_PAYMENT_PAUSED","false");vi.stubEnv("VERCEL","0");vi.stubEnv("BUILDMIND_TRUSTED_VERCEL_GEO","false");expect((await POST(req("US",{country:"GH"}))).status).toBe(503);noProvider();});
 it("qualified Sandbox fixture from Ghana reaches only exact Preview, no Paystack, no founding discount",async()=>{preview();const r=await POST(req("GH",{founding_member:true}));expect(r.status).toBe(200);expect(await r.json()).toMatchObject({test:true,currency:"USD",tier:"standard"});expect(F.createPolar).toHaveBeenCalledWith(expect.objectContaining({userId:USER,email:"fixture@example.invalid",successUrl:"https://example.invalid/upgrade",isFoundingMember:false,priceTier:"standard"}));expect(F.fetch).not.toHaveBeenCalled();expect(F.rpc).toHaveBeenCalledTimes(2);});
 it.each([["POLAR_SANDBOX_QA_USER_ID","foreign"],["VERCEL_URL","other.example.invalid"],["NEXT_PUBLIC_SUPABASE_URL","https://production.example.invalid"],["POLAR_SERVER","production"]])("unqualified Preview %s denies either provider",async(key,value)=>{preview();vi.stubEnv(key,value);expect((await POST(req("GH"))).status).toBe(503);noProvider();});
 it("qualified Sandbox failure returns error, no fallback",async()=>{preview();F.createPolar.mockRejectedValueOnce(Error("fixture"));expect((await POST(req("US"))).status).toBe(503);expect(F.fetch).not.toHaveBeenCalled();});
});

describe("portable Polar-only sandbox checkout",()=>{
 it("uses the QA session and pinned URL without needing Vercel or trusting country",async()=>{
   portablePolarEnv();vi.stubEnv("PAYSTACK_PAYMENT_PAUSED","false");
   const r=await POST(req("GH",{country:"GH",founding_member:true,amount:1}));expect(r.status).toBe(200);
   expect(await r.json()).toMatchObject({test:true,currency:"USD",tier:"standard"});
   expect(F.createPolar).toHaveBeenCalledWith(expect.objectContaining({userId:USER,amountCents:3900,isFoundingMember:false,successUrl:"https://example.invalid/upgrade"}));
   expect(F.fetch).not.toHaveBeenCalled();expect(F.rpc).toHaveBeenCalledTimes(2);
 });
 it.each([
   ["BUILDMIND_POLAR_SANDBOX_MODE","typo"],["VERCEL_ENV","production"],["POLAR_SERVER","production"],
   ["POLAR_LIVE_BILLING","1"],["NEXT_PUBLIC_SUPABASE_URL","https://prod-db.example.invalid"],
   ["POLAR_PRODUCTION_SUPABASE_ORIGIN","https://stage-db.example.invalid"],
   ["POLAR_SANDBOX_QA_USER_ID","00000000-0000-4000-8000-000000000009"],
   ["BUILDMIND_POLAR_SANDBOX_ORIGIN","https://buildmind.live"],["APP_URL","https://evil.invalid"],
   ["POLAR_ACCESS_TOKEN","live-fixture-must-not-be-consumed"],["PAYSTACK_SECRET_KEY","sk_live_fictional"],
   ["POLAR_SANDBOX_BUILDER_PRODUCT_ID",""],["POLAR_SANDBOX_WEBHOOK_SECRET","legacy"],
 ])("bad portable config %s denies all checkout paths",async(key,value)=>{
   portablePolarEnv();vi.stubEnv("PAYSTACK_PAYMENT_PAUSED","false");vi.stubEnv(key,value);
   const r=await POST(req("GH",{country:"GH"}));expect(r.status).toBe(503);
   expect(r.headers.get("Cache-Control")).toBe("no-store");noProvider();
 });
 it("cannot route an origin-mismatched request into Paystack or Polar",async()=>{
   portablePolarEnv("https://other.example.invalid");vi.stubEnv("PAYSTACK_PAYMENT_PAUSED","false");
   expect((await POST(req("GH",{country:"GH"}))).status).toBe(503);noProvider();
 });
 it("rejects a foreign browser origin even with a valid QA session",async()=>{
   portablePolarEnv();const r=await POST(new Request("https://example.invalid/api/billing/checkout",{method:"POST",headers:{origin:"https://evil.invalid"},body:"{}"}));
   expect(r.status).toBe(503);noProvider();
 });
});

describe("Render deployed Sandbox checkout",()=>{
 it("passes the real proxy listener shape through the isolated checkout and retains the pinned HTTPS callback",async()=>{
   renderPolarEnv(USER);
   const r=await POST(new Request("http://0.0.0.0:10000/api/billing/checkout",{method:"POST",headers:renderTestHeaders(true),body:"{}"}));
   expect(r.status).toBe(200);
   expect(await r.json()).toMatchObject({test:true,currency:"USD"});
   expect(F.createPolar).toHaveBeenCalledWith(expect.objectContaining({userId:USER,amountCents:3900,successUrl:RENDER_TEST_ORIGIN+"/upgrade"}));
   expect(F.rpc).toHaveBeenCalledTimes(2);expect(F.fetch).not.toHaveBeenCalled();
 });
 it("does not treat the Render proxy as proof of a foreign browser origin",async()=>{
   renderPolarEnv(USER);
   const r=await POST(new Request("http://0.0.0.0:10000/api/billing/checkout",{method:"POST",headers:{...renderTestHeaders(true),origin:"https://wrong.onrender.com"},body:"{}"}));
   expect(r.status).toBe(503);noProvider();
 });
});

describe("durable Polar admission before payable URL",()=>{
 it("reserves before provider and binds the identical server attempt before returning URL",async()=>{
  portablePolarEnv();const r=await POST(req("US",{attemptId:"browser",amount:1}));expect(r.status).toBe(200);
  const [reserve,bind]=F.rpc.mock.calls;
  expect(reserve[0]).toBe("reserve_polar_checkout");expect(bind[0]).toBe("bind_polar_checkout");
  expect(reserve[1]).toMatchObject({p_user_id:USER,p_product_id:PORTABLE_SKU,p_mode:"test",p_amount_minor:3900});
  expect(reserve[1].p_attempt_id).not.toBe("browser");
  expect(bind[1]).toMatchObject({p_attempt_id:reserve[1].p_attempt_id,p_checkout_id:CHECKOUT});
  expect(F.rpc.mock.invocationCallOrder[0]).toBeLessThan(F.createPolar.mock.invocationCallOrder[0]);
  expect(F.createPolar.mock.invocationCallOrder[0]).toBeLessThan(F.rpc.mock.invocationCallOrder[1]);
 });
 it.each(["existing_attempt","existing_subscription","legacy_or_other_provider"])("denies %s before provider",async(data)=>{
  portablePolarEnv();F.rpc.mockResolvedValueOnce({data,error:null});expect((await POST(req("US"))).status).toBe(409);
  expect(F.createPolar).not.toHaveBeenCalled();
 });
 it("fails closed on missing schema before provider",async()=>{
  portablePolarEnv();F.rpc.mockResolvedValueOnce({data:null,error:{code:"PGRST202"}});expect((await POST(req("US"))).status).toBe(503);expect(F.createPolar).not.toHaveBeenCalled();
 });
 it("does not expose unbound checkout or retry a provider session",async()=>{
  portablePolarEnv();F.rpc.mockResolvedValueOnce({data:"reserved",error:null}).mockResolvedValueOnce({data:null,error:{code:"fixture"}});
  const r=await POST(req("US"));expect(r.status).toBe(503);expect(await r.json()).not.toHaveProperty("url");expect(F.createPolar).toHaveBeenCalledTimes(1);
 });
 it.each([{externalCustomerId:"other"},{amount:3901},{allowDiscountCodes:true},{status:"expired"},{url:"https://evil.invalid/checkout"},{url:"https://polar.sh/checkout/fixture"},{url:"https://sandbox.polar.sh/other/fixture"},{discountId:"unexpected"},{netAmount:3800},{metadata:{buildmind_attempt_id:"browser"}}])("holds inconsistent provider response %j",async(patch)=>{
  portablePolarEnv();const original=F.createPolar.getMockImplementation()!;F.createPolar.mockImplementationOnce(async(p)=>({...await original(p),...patch}));
  const r=await POST(req("US"));expect(r.status).toBe(503);expect(await r.json()).not.toHaveProperty("url");expect(F.rpc).toHaveBeenCalledTimes(1);
 });
});
