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

describe("pinned portable live admission stays separately gated",()=>{
 function liveEnv(){
   const env={BUILDMIND_POLAR_PRODUCTION_MODE:"1",POLAR_SERVER:"production",VERCEL_ENV:"",RENDER:"",BUILDMIND_POLAR_SANDBOX_MODE:"",
     APP_URL:"https://buildmind.live",NEXT_PUBLIC_APP_URL:"https://buildmind.live",BUILDMIND_POLAR_PRODUCTION_APP_ORIGIN:"https://buildmind.live",NEXT_PUBLIC_SUPABASE_URL:"https://dkzucweuzvutxmilpxbd.supabase.co",POLAR_PRODUCTION_SUPABASE_ORIGIN:"https://dkzucweuzvutxmilpxbd.supabase.co",POLAR_ACCESS_TOKEN:"fictional-live-token",POLAR_WEBHOOK_SECRET:"whsec_"+"a".repeat(40),POLAR_BUILDER_PRODUCT_ID:PORTABLE_SKU,BUILDMIND_POLAR_LIVE_WEBHOOK:"1",BUILDMIND_POLAR_REFUND_PROJECTION:"1",BUILDMIND_POLAR_LIVE_CHECKOUT:"1",BUILDMIND_POLAR_HOSTLESS_INGRESS_VERIFIED:"1",BUILDMIND_POLAR_LIFECYCLE_QUALIFIED:"1",PORT:"3000",PAYSTACK_PAYMENT_PAUSED:"true",POLAR_SANDBOX_ACCESS_TOKEN:"",POLAR_SANDBOX_WEBHOOK_SECRET:"",POLAR_SANDBOX_BUILDER_PRODUCT_ID:"",POLAR_SANDBOX_QA_USER_ID:""};
   for(const [k,v] of Object.entries(env))vi.stubEnv(k,v);
   F.getUser.mockResolvedValue({data:{user:{id:USER,email:"fixture@example.invalid",email_confirmed_at:"2026-12-30T00:00:00Z"}},error:null});
   const original=F.createPolar.getMockImplementation()!;
   F.createPolar.mockImplementation(async(p)=>({...await original(p),url:"https://polar.sh/checkout/fixture"}));
 }
 const liveReq=(body:object={},origin="https://buildmind.live",host="buildmind.live",url="https://buildmind.live/api/billing/checkout",proto="https")=>new Request(url,{method:"POST",headers:{origin,host,"x-forwarded-host":host,"x-forwarded-proto":proto,"Content-Type":"application/json"},body:JSON.stringify(body)});
 it.each(["BUILDMIND_POLAR_REFUND_PROJECTION","BUILDMIND_POLAR_LIVE_WEBHOOK","BUILDMIND_POLAR_LIVE_CHECKOUT","BUILDMIND_POLAR_HOSTLESS_INGRESS_VERIFIED","BUILDMIND_POLAR_LIFECYCLE_QUALIFIED"])("denies missing %s before provider or DB",async key=>{liveEnv();vi.stubEnv(key,"0");expect((await POST(liveReq())).status).toBe(503);noProvider()});
 it.each([["NEXT_PUBLIC_SUPABASE_URL","https://staging.example.invalid"],["POLAR_SERVER","sandbox"],["BUILDMIND_POLAR_SANDBOX_MODE","1"],["POLAR_SANDBOX_ACCESS_TOKEN","synthetic"],["BUILDMIND_POLAR_PRODUCTION_MODE","typo"]])("denies mixed configuration %s",async(k,v)=>{liveEnv();vi.stubEnv(k,v);expect((await POST(liveReq())).status).toBe(503);noProvider()});
 it("denies spoofed Origin, Host and unqualified private listener",async()=>{liveEnv();for(const x of [liveReq({},"https://evil.invalid"),liveReq({},"https://buildmind.live","evil.invalid"),liveReq({},"https://buildmind.live","buildmind.live","http://127.0.0.1:9999/api/billing/checkout")])expect((await POST(x)).status).toBe(503);noProvider()});
 it("keeps Ghana checkout held; client price never determines fixed USD",async()=>{liveEnv();expect((await POST(liveReq({country:"GH"}))).status).toBe(503);noProvider();const r=await POST(liveReq({country:"NG",amount:1,founding_member:true}));expect(r.status).toBe(200);expect(await r.json()).toMatchObject({amount_minor:3900,currency:"USD"});expect(F.rpc).toHaveBeenCalledWith("reserve_polar_checkout",expect.objectContaining({p_mode:"live",p_amount_minor:3900}));expect(F.fetch).not.toHaveBeenCalled()});
 it("accepts only verified pinned private listener shape",async()=>{liveEnv();expect((await POST(liveReq({},"https://buildmind.live","buildmind.live","http://0.0.0.0:3000/api/billing/checkout"))).status).toBe(200);expect(F.rpc).toHaveBeenCalledWith("bind_polar_checkout",expect.objectContaining({p_mode:"live"}))});
 it("admits verified Hostless HTTPS loopback but denies a foreign browser origin first",async()=>{
  liveEnv();const url="https://localhost:3000/api/billing/checkout";
  expect((await POST(liveReq({},"https://evil.invalid","buildmind.live",url))).status).toBe(503);noProvider();
  expect((await POST(liveReq({},"https://buildmind.live","buildmind.live",url))).status).toBe(200);
  expect(F.rpc).toHaveBeenCalledWith("bind_polar_checkout",expect.objectContaining({p_mode:"live"}));
 });
 function jointEnv(){
   liveEnv();
   for(const [k,v] of Object.entries({PAYSTACK_PAYMENT_PAUSED:"false",PAYSTACK_PROVIDER_MODE:"live",PAYSTACK_SECRET_KEY:"sk_live_synthetic_fixture",PAYSTACK_TEST_QA_USER_ID:"",
       BUILDMIND_PAYSTACK_PRODUCTION_MODE:"1",BUILDMIND_PAYSTACK_PRODUCTION_APP_ORIGIN:"https://buildmind.live",PAYSTACK_PRODUCTION_SUPABASE_ORIGIN:"https://dkzucweuzvutxmilpxbd.supabase.co",BUILDMIND_PAYSTACK_LIVE_PROCESSING:"1",BUILDMIND_PAYSTACK_LIVE_CHECKOUT:"1",BUILDMIND_PAYSTACK_HOSTLESS_INGRESS_VERIFIED:"1",BUILDMIND_PAYSTACK_LIFECYCLE_QUALIFIED:"1",
       PAYSTACK_BUILDER_PLAN_CODE:"PLN_fixture",PAYSTACK_AMOUNT_BUILDER:"44300",PAYSTACK_AFRICA_PLAN_CODE:"PLN_discount",PAYSTACK_AMOUNT_AFRICA:"15000",
       BUILDMIND_TRUSTED_VERCEL_GEO:"true"}))vi.stubEnv(k,v);
   F.admin.mockReturnValue({rpc:F.rpc,from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:{is_founding_member:false},error:null})})})})});
   F.rpc.mockImplementation(async(name:string)=>({data:name.startsWith("reserve_")?"reserved":"bound",error:null}));
   F.fetch.mockImplementation(async(input,init)=>{
     if(String(input).endsWith("/plan/PLN_fixture"))return Response.json({status:true,data:{domain:"live",plan_code:"PLN_fixture",currency:"GHS",interval:"monthly",amount:44300}});
     if(String(input).endsWith("/transaction/initialize")){const args=JSON.parse(String(init?.body));return Response.json({status:true,data:{reference:args.reference,authorization_url:"https://checkout.paystack.com/fixture"}});}
     throw Error("Unexpected fixture provider request");
   });
 }
 it.each(["PAYSTACK_PAYMENT_PAUSED","BUILDMIND_PAYSTACK_PRODUCTION_MODE","BUILDMIND_PAYSTACK_LIVE_PROCESSING","BUILDMIND_PAYSTACK_LIVE_CHECKOUT","BUILDMIND_PAYSTACK_HOSTLESS_INGRESS_VERIFIED","BUILDMIND_PAYSTACK_LIFECYCLE_QUALIFIED","PAYSTACK_PROVIDER_MODE","PAYSTACK_SECRET_KEY"])("holds Ghana when %s is not qualified, but keeps Polar available",async(key)=>{
   jointEnv();vi.stubEnv(key,"");expect((await POST(liveReq({country:"GH"}))).status).toBe(503);noProvider();
   expect((await POST(liveReq())).status).toBe(200);expect(F.fetch).not.toHaveBeenCalled();
 });
 it("admits only standard GHS catalog without trusting forwarded country or amount, and reserves before initialize",async()=>{
   jointEnv();const request=liveReq({country:"GH",amount:1,founding_member:true,priceTier:"africa"});request.headers.set("x-vercel-ip-country","GH");const r=await POST(request);
   expect(r.status).toBe(200);expect(await r.json()).toMatchObject({currency:"GHS",amount_minor:44300,tier:"standard",recurring:true});
   expect(F.createPolar).not.toHaveBeenCalled();expect(F.rpc).toHaveBeenCalledWith("reserve_paystack_checkout",expect.objectContaining({p_mode:"live",p_plan_code:"PLN_fixture",p_amount_minor:44300,p_currency:"GHS"}));
   expect(F.fetch).toHaveBeenCalledTimes(2);
   expect(F.rpc.mock.invocationCallOrder[0]).toBeLessThan(F.fetch.mock.invocationCallOrder[1]);
 });
 it("an existing Polar attempt holds Ghana before transaction initialize",async()=>{
   jointEnv();F.rpc.mockResolvedValueOnce({data:"legacy_or_other_provider",error:null});
   const r=await POST(liveReq({country:"GH"}));expect(r.status).toBe(409);expect(await r.json()).toMatchObject({hold:true});
   expect(F.fetch).toHaveBeenCalledTimes(1);expect(F.createPolar).not.toHaveBeenCalled();
 });
 it("requires exact verified origin and confirmed email before Ghana catalog lookup",async()=>{
   jointEnv();expect((await POST(liveReq({country:"GH"},"https://evil.invalid"))).status).toBe(503);noProvider();
   F.getUser.mockResolvedValue({data:{user:{id:USER,email:"fixture@example.invalid"}},error:null});
   expect((await POST(liveReq({country:"GH"}))).status).toBe(503);noProvider();
 });
 it("does not reroute or discount international checkout on a concurrent Ghana configuration",async()=>{
   jointEnv();const r=await POST(liveReq({country:"NG",amount:1,priceTier:"africa"}));expect(r.status).toBe(200);
   expect(await r.json()).toMatchObject({currency:"USD",amount_minor:3900,tier:"standard"});expect(F.fetch).not.toHaveBeenCalled();
 });
 it.each(["POLAR_ACCESS_TOKEN","BUILDMIND_POLAR_PRODUCTION_MODE","BUILDMIND_POLAR_HOSTLESS_INGRESS_VERIFIED"])("Ghana checkout does not depend on %s after independent qualification",async(key)=>{
   jointEnv();vi.stubEnv(key,"");const r=await POST(liveReq({country:"GH"},"https://buildmind.live","buildmind.live","https://localhost:3000/api/billing/checkout"));expect(r.status).toBe(200);
   expect(await r.json()).toMatchObject({currency:"GHS",amount_minor:44300});expect(F.createPolar).not.toHaveBeenCalled();
 });
 it.each(["","https://other.example.invalid","https://buildmind.live"])("does not fall back to the legacy Paystack route if both production mode flags disappear (APP_URL %s)",async(origin)=>{
   jointEnv();vi.stubEnv("BUILDMIND_PAYSTACK_PRODUCTION_MODE","");vi.stubEnv("BUILDMIND_POLAR_PRODUCTION_MODE","");vi.stubEnv("APP_URL",origin);
   expect((await POST(liveReq({country:"GH"}))).status).toBe(503);noProvider();
 });
 it("does not return Sandbox URL on live mode",async()=>{liveEnv();const original=F.createPolar.getMockImplementation()!;F.createPolar.mockImplementationOnce(async(p)=>({...await original(p),url:"https://sandbox.polar.sh/checkout/fixture"}));const r=await POST(liveReq());expect(r.status).toBe(503);expect(await r.json()).not.toHaveProperty("url");expect(F.rpc).toHaveBeenCalledTimes(1)});
});
