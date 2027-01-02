import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {checkoutAvailability} from "@/lib/billing/checkoutAvailabilityServer";
import {parseCheckoutAvailability,canCheckCheckout} from "@/lib/billing/checkoutAvailability";
import {portablePolarEnv,renderPolarEnv,renderTestHeaders,PORTABLE_QA,RENDER_TEST_ORIGIN} from "./portablePolarFixture";
const U=PORTABLE_QA,V="00000000-0000-4000-8000-000000000099";
const user={id:U,email:"synthetic@fixture.invalid",email_confirmed_at:"2027-01-01T00:00:00Z"};
const request=(url="https://fixture.invalid/api/billing/availability",headers:Record<string,string>={})=>new Request(url,{headers});
const vars=["BUILDMIND_POLAR_PRODUCTION_MODE","BUILDMIND_POLAR_SANDBOX_MODE","POLAR_SERVER","VERCEL_ENV","VERCEL","RENDER","RENDER_SERVICE_TYPE","RENDER_EXTERNAL_URL","RENDER_EXTERNAL_HOSTNAME","PORT","POLAR_LIVE_BILLING","PAYSTACK_PAYMENT_PAUSED","PAYSTACK_SECRET_KEY","PAYSTACK_PROVIDER_MODE","PAYSTACK_TEST_QA_USER_ID","PAYSTACK_BUILDER_PLAN_CODE","PAYSTACK_FOUNDING_PLAN_CODE","PAYSTACK_AFRICA_PLAN_CODE","PAYSTACK_AFRICA_FOUNDING_PLAN_CODE","PAYSTACK_AMOUNT_BUILDER","PAYSTACK_AMOUNT_FOUNDING","PAYSTACK_AMOUNT_AFRICA","PAYSTACK_AMOUNT_AFRICA_FOUNDING","POLAR_ACCESS_TOKEN","POLAR_WEBHOOK_SECRET","POLAR_BUILDER_PRODUCT_ID","POLAR_SANDBOX_ACCESS_TOKEN","POLAR_SANDBOX_WEBHOOK_SECRET","POLAR_SANDBOX_BUILDER_PRODUCT_ID","POLAR_SANDBOX_QA_USER_ID","POLAR_AFRICA_PRODUCT_ID","BUILDMIND_POLAR_LIVE_WEBHOOK","BUILDMIND_POLAR_REFUND_PROJECTION","BUILDMIND_POLAR_LIVE_CHECKOUT","BUILDMIND_POLAR_HOSTLESS_INGRESS_VERIFIED","BUILDMIND_POLAR_LIFECYCLE_QUALIFIED","BUILDMIND_TRUSTED_VERCEL_GEO","APP_URL","NEXT_PUBLIC_APP_URL","NEXT_PUBLIC_SUPABASE_URL","BUILDMIND_POLAR_PRODUCTION_APP_ORIGIN","POLAR_PRODUCTION_SUPABASE_ORIGIN","PAYSTACK_WEBHOOK_SECRET","PAYSTACK_WEBHOOK_SIGNING_SECRET","BUILDMIND_PAYSTACK_PRODUCTION_MODE","BUILDMIND_PAYSTACK_PRODUCTION_APP_ORIGIN","PAYSTACK_PRODUCTION_SUPABASE_ORIGIN","BUILDMIND_PAYSTACK_LIVE_PROCESSING","BUILDMIND_PAYSTACK_LIVE_CHECKOUT","BUILDMIND_PAYSTACK_HOSTLESS_INGRESS_VERIFIED","BUILDMIND_PAYSTACK_LIFECYCLE_QUALIFIED","BUILDMIND_PAYSTACK_TEST_MODE","PAYSTACK_TEST_APP_ORIGIN","PAYSTACK_TEST_SUPABASE_ORIGIN","BUILDMIND_PAYSTACK_TEST_INGRESS_VERIFIED","BUILDMIND_PAYSTACK_MOMO_TEST","BUILDMIND_PAYSTACK_MOMO_PROCESSING","BUILDMIND_PAYSTACK_MOMO_CHECKOUT","BUILDMIND_PAYSTACK_MOMO_LIFECYCLE_QUALIFIED"];
beforeEach(()=>{for(const k of vars)vi.stubEnv(k,"");vi.stubGlobal("fetch",vi.fn(()=>{throw Error("provider forbidden");}));});
afterEach(()=>{expect(fetch).not.toHaveBeenCalled();vi.unstubAllEnvs();vi.unstubAllGlobals();});
function set(o:Record<string,string>){for(const [k,v] of Object.entries(o))vi.stubEnv(k,v);}
function live(){
 set({BUILDMIND_POLAR_PRODUCTION_MODE:"1",POLAR_SERVER:"production",APP_URL:"https://buildmind.live",NEXT_PUBLIC_APP_URL:"https://buildmind.live",
 BUILDMIND_POLAR_PRODUCTION_APP_ORIGIN:"https://buildmind.live",NEXT_PUBLIC_SUPABASE_URL:"https://dkzucweuzvutxmilpxbd.supabase.co",POLAR_PRODUCTION_SUPABASE_ORIGIN:"https://dkzucweuzvutxmilpxbd.supabase.co",
 POLAR_ACCESS_TOKEN:"synthetic-live-token-not-real",POLAR_WEBHOOK_SECRET:"whsec_synthetic_fixture_not_real_123456789",POLAR_BUILDER_PRODUCT_ID:"00000000-0000-4000-8000-000000000002",
 BUILDMIND_POLAR_LIVE_WEBHOOK:"1",BUILDMIND_POLAR_REFUND_PROJECTION:"1",BUILDMIND_POLAR_LIVE_CHECKOUT:"1",BUILDMIND_POLAR_HOSTLESS_INGRESS_VERIFIED:"1",BUILDMIND_POLAR_LIFECYCLE_QUALIFIED:"1",PORT:"8000"});
}
const liveReq=()=>request("https://0.0.0.0:8000/api/billing/availability",{host:"buildmind.live","x-forwarded-host":"buildmind.live","x-forwarded-proto":"https"});
function local(mode:"test"|"live"="live"){
 set({APP_URL:"https://fixture.invalid",NEXT_PUBLIC_APP_URL:"https://fixture.invalid",PAYSTACK_PAYMENT_PAUSED:"false",PAYSTACK_PROVIDER_MODE:mode,PAYSTACK_SECRET_KEY:"sk_"+mode+"_synthetic_not_real",PAYSTACK_TEST_QA_USER_ID:U,PAYSTACK_BUILDER_PLAN_CODE:"PLN_fixture123",PAYSTACK_AMOUNT_BUILDER:"44500"});
}
describe("read-only presentation of existing checkout deployment gates",()=>{
 it("defaults held, never invents availability from a browser header",()=>{
  expect(checkoutAvailability(request("https://fixture.invalid",{host:"buildmind.live","x-forwarded-proto":"https","x-vercel-ip-country":"GH"}),user)).toEqual({paystack:"paused",polar:"unavailable"});
  expect(checkoutAvailability(request(),{...user,email:null})).toEqual({paystack:"unavailable",polar:"unavailable"});
 });
 it("eligible verified Polar keeps $39 checkout check while Ghana is held, even with Paystack false",()=>{
  live();vi.stubEnv("PAYSTACK_PAYMENT_PAUSED","false");
  expect(checkoutAvailability(liveReq(),user)).toEqual({paystack:"paused",polar:"check"});
  expect(checkoutAvailability(request("https://buildmind.live/api/billing/availability",{host:"buildmind.live"}),user)).toEqual({paystack:"paused",polar:"check"});
  expect(checkoutAvailability(liveReq(),{...user,email_confirmed_at:null}).polar).toBe("unavailable");
  expect(checkoutAvailability(request("https://0.0.0.0:8000",{host:"foreign.invalid","x-forwarded-host":"buildmind.live","x-forwarded-proto":"https"}),user).polar).toBe("unavailable");
 });
 it.each(["BUILDMIND_POLAR_LIVE_WEBHOOK","BUILDMIND_POLAR_REFUND_PROJECTION","BUILDMIND_POLAR_LIVE_CHECKOUT","BUILDMIND_POLAR_HOSTLESS_INGRESS_VERIFIED","BUILDMIND_POLAR_LIFECYCLE_QUALIFIED"])("fails closed when authoritative %s is absent",k=>{
  live();vi.stubEnv(k,"");expect(checkoutAvailability(liveReq(),user)).toEqual({paystack:"paused",polar:"unavailable"});
 });
 it("does not accept mixed live/sandbox or malformed production mode",()=>{
  live();vi.stubEnv("BUILDMIND_POLAR_SANDBOX_MODE","1");expect(checkoutAvailability(liveReq(),user)).toEqual({paystack:"paused",polar:"unavailable"});
  vi.stubEnv("BUILDMIND_POLAR_PRODUCTION_MODE","wrong");expect(checkoutAvailability(liveReq(),user)).toEqual({paystack:"paused",polar:"unavailable"});
 });
 it("shows synthetic sandbox only to exact QA owner and admissible ingress",()=>{
  portablePolarEnv();expect(checkoutAvailability(request("https://example.invalid/api/billing/availability"),user)).toEqual({paystack:"paused",polar:"test"});
  expect(checkoutAvailability(request("https://example.invalid/api/billing/availability"),{...user,id:V})).toEqual({paystack:"paused",polar:"unavailable"});
  renderPolarEnv();
  expect(checkoutAvailability(request("http://0.0.0.0:10000/api/billing/availability",renderTestHeaders()),user).polar).toBe("test");
  expect(checkoutAvailability(request("http://0.0.0.0:10000/api/billing/availability",{...renderTestHeaders(),origin:"https://foreign.invalid"}),user).polar).toBe("unavailable");
 });
 it("local configured eligible checkout requires explicit release, valid mode, catalog and geo",()=>{
  local();expect(checkoutAvailability(request(),user)).toEqual({paystack:"check",polar:"unavailable"});
  expect(checkoutAvailability(request("https://fixture.invalid",{"x-vercel-ip-country":"US"}),user).paystack).toBe("unavailable");
  vi.stubEnv("PAYSTACK_AMOUNT_BUILDER","invalid");expect(checkoutAvailability(request(),user).paystack).toBe("unavailable");
  vi.stubEnv("PAYSTACK_PAYMENT_PAUSED","true");expect(checkoutAvailability(request(),user).paystack).toBe("paused");
 });
 it("test Ghana is never offered to a different owner",()=>{
  local("test");set({BUILDMIND_PAYSTACK_TEST_MODE:"1",PAYSTACK_TEST_APP_ORIGIN:"https://fixture.invalid",NEXT_PUBLIC_SUPABASE_URL:"http://127.0.0.1:54321",PAYSTACK_TEST_SUPABASE_ORIGIN:"http://127.0.0.1:54321"});
  const req=request("https://fixture.invalid/api/billing/availability",{host:"fixture.invalid"});
  expect(checkoutAvailability(req,user)).toEqual({paystack:"test",polar:"unavailable",paystackCard:"test",paystackMomo:"unavailable"});
  expect(checkoutAvailability(req,{...user,id:V}).paystack).toBe("unavailable");
  set({BUILDMIND_PAYSTACK_MOMO_TEST:"1",BUILDMIND_PAYSTACK_MOMO_PROCESSING:"1",BUILDMIND_PAYSTACK_MOMO_CHECKOUT:"1"});
  expect(checkoutAvailability(req,user).paystackMomo).toBe("test");
  expect(checkoutAvailability(request("https://fixture.invalid",{host:"other.invalid"}),user).paystack).toBe("unavailable");
 });
 it("independently presents canonical live MoMo versus card and keeps Polar eligible",()=>{
  live();set({BUILDMIND_PAYSTACK_PRODUCTION_MODE:"1",BUILDMIND_PAYSTACK_PRODUCTION_APP_ORIGIN:"https://buildmind.live",PAYSTACK_PRODUCTION_SUPABASE_ORIGIN:"https://dkzucweuzvutxmilpxbd.supabase.co",PAYSTACK_PAYMENT_PAUSED:"false",PAYSTACK_PROVIDER_MODE:"live",PAYSTACK_SECRET_KEY:"sk_live_synthetic_not_real",PAYSTACK_BUILDER_PLAN_CODE:"PLN_fixture123",PAYSTACK_AMOUNT_BUILDER:"44500",BUILDMIND_PAYSTACK_LIVE_PROCESSING:"1",BUILDMIND_PAYSTACK_HOSTLESS_INGRESS_VERIFIED:"1",BUILDMIND_PAYSTACK_LIFECYCLE_QUALIFIED:"1",BUILDMIND_PAYSTACK_MOMO_LIFECYCLE_QUALIFIED:"1",BUILDMIND_PAYSTACK_MOMO_PROCESSING:"1",BUILDMIND_PAYSTACK_MOMO_CHECKOUT:"1"});
  expect(checkoutAvailability(liveReq(),user)).toEqual({paystack:"check",polar:"check",paystackCard:"unavailable",paystackMomo:"check"});
  vi.stubEnv("BUILDMIND_PAYSTACK_LIVE_CHECKOUT","1");expect(checkoutAvailability(liveReq(),user).paystackCard).toBe("check");
  vi.stubEnv("PAYSTACK_PAYMENT_PAUSED","true");expect(checkoutAvailability(liveReq(),user)).toEqual({paystack:"paused",polar:"check"});
 });
 it("client parses only closed server states, no optimistic defaults",()=>{
  expect(parseCheckoutAvailability({ok:true,paystack:"paused",polar:"check"})).toEqual({paystack:"paused",polar:"check"});
  expect(parseCheckoutAvailability({ok:true,paystack:"available",polar:"check"})).toBeNull();
  expect(parseCheckoutAvailability({ok:false,paystack:"check",polar:"check"})).toBeNull();
  expect(parseCheckoutAvailability({ok:true,paystack:"check",polar:"check",paystackCard:"unavailable",paystackMomo:"test"})).toBeNull();
  expect(canCheckCheckout(undefined)).toBe(false);expect(canCheckCheckout("paused")).toBe(false);expect(canCheckCheckout("test")).toBe(true);
 });
});
