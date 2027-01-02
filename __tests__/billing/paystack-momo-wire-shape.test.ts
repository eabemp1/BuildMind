/** Offline-only actual checkout route wire-contract/409 matrix.
 * Synthetic provider and DB; never imports actual merchant workflow or credentials.
 */
import { beforeEach,afterEach,describe,it,expect,vi } from "vitest";
import * as F from "./paystackFixture";
vi.mock("@/lib/supabase/server",async()=>({createClient:async()=>({auth:{getUser:(await import("./paystackFixture")).getUser}})}));
vi.mock("@/lib/supabase/admin",async()=>({createAdminClient:(await import("./paystackFixture")).admin}));
vi.mock("@/lib/server/rateLimit",()=>({getClientIp:()=>"fixture",rateLimitAsync:async()=>({ok:true})}));
vi.mock("@/lib/server/logger",()=>({logError:vi.fn()}));
vi.mock("@/lib/billing/polar",()=>({createPolarCheckout:vi.fn()}));
import {POST as checkout} from "@/app/api/billing/checkout/route";
const email="bm-qa-00000000-0000-4000-8000-000000000031@example.invalid";
const pattern=/^bm-momo-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const req=()=>F.testBrowserRequest("/api/billing/checkout",{country:"GH",plan:"builder",payment_method:"mobile_money"});
type Outcome="success"|"rejected"|"transport"|"wrong-reference"|"wrong-url"|"bind-error"|"plan-mismatch"|"conflict";
let outcome:Outcome="success";
const paths=()=>F.fetchMock.mock.calls.map(c=>new URL(String(c[0])).pathname);
const postCount=()=>paths().filter(x=>x==="/transaction/initialize").length;
const reserved=()=>F.rows.paystack_momo_commitments??[];
beforeEach(()=>{
 F.reset();F.isolatedPaystackTestEnv();
 vi.stubEnv("PAYSTACK_AMOUNT_BUILDER","200");
 for(const k of ["BUILDMIND_PAYSTACK_MOMO_PROCESSING","BUILDMIND_PAYSTACK_MOMO_CHECKOUT","BUILDMIND_PAYSTACK_MOMO_TEST"])vi.stubEnv(k,"1");
 F.getUser.mockResolvedValue({data:{user:{id:F.USER,email,email_confirmed_at:F.NOW}},error:null});
 outcome="success";
 F.rows.paystack_momo_commitments=[];
 F.rpc.mockImplementation(async(name:string,args:Record<string,unknown>)=>{
  if(name==="reserve_paystack_momo"){
   if(outcome==="conflict")return{data:"existing_attempt",error:null};
   expect(args.p_mode).toBe("test");
   reserved().push({reference:args.p_reference,user_id:args.p_user_id,mode:args.p_mode,email:args.p_email,amount_minor:args.p_amount_minor,currency:args.p_currency,hosted_url:null,consumed_at:null});
   return{data:"reserved",error:null};
  }
  if(name==="bind_paystack_momo_checkout"){
   if(outcome==="bind-error")return{data:null,error:{message:"fixture bind failure"}};
   expect(reserved()).toHaveLength(1);
   expect(args.p_reference).toBe(reserved()[0].reference);
   reserved()[0].hosted_url=args.p_hosted_url;
   return{data:"bound",error:null};
  }
  throw Error("Unexpected mocked RPC");
 });
 F.fetchMock.mockImplementation(async(input:string,init:RequestInit)=>{
  const path=new URL(input).pathname;
  if(path==="/plan/PLN_fixture")return F.response({domain:"test",plan_code:"PLN_fixture",currency:"GHS",interval:"monthly",amount:outcome==="plan-mismatch"?201:200});
  if(path!=="/transaction/initialize")throw Error("Unexpected provider call");
  // Actual outgoing JSON wire (not merely source string or an alternate serializer).
  expect(init?.method).toBe("POST");expect(init?.redirect).toBe("error");
  expect(new Headers(init?.headers).get("content-type")).toBe("application/json");
  const b=JSON.parse(String(init?.body));
  expect(b).toEqual({email,amount:200,currency:"GHS",channels:["mobile_money"],reference:expect.stringMatching(pattern),
    callback_url:F.TEST_APP+"/upgrade",metadata:{user_id:F.USER,plan:"builder",payment_kind:"builder_calendar_month_momo",buildmind_commitment_reference:b.reference}});
  expect(reserved()).toHaveLength(1);
  expect(reserved()[0]).toMatchObject({reference:b.reference,user_id:F.USER,mode:"test",email,amount_minor:200,currency:"GHS",hosted_url:null});
  if(outcome==="transport")throw Error("synthetic transport");
  if(outcome==="rejected")return new Response(JSON.stringify({status:false,message:"synthetic email/metadata/other rejection"}),{status:400});
  return F.response({reference:outcome==="wrong-reference"?"other-reference":b.reference,authorization_url:outcome==="wrong-url"?"https://foreign.invalid/checkout":"https://checkout.paystack.com/fixtureonly"});
 });
});
afterEach(F.cleanup);
describe("exact Ghana Test MoMo wire and hold boundaries (provider network mocked)",()=>{
 it("emits current documented integer amount/JSON metadata, reserves first, binds URL before disclosure",async()=>{
  const r=await checkout(req()),b=await r.json();expect(r.status).toBe(200);
  expect(b).toMatchObject({test:true,currency:"GHS",amount_minor:200,recurring:false,payment_method:"mobile_money",period:"calendar_month_utc"});
  expect(b.reference).toMatch(pattern);expect(b.url).toBe("https://checkout.paystack.com/fixtureonly");
  expect(paths()).toEqual(["/plan/PLN_fixture","/transaction/initialize"]);
  expect(F.rpc.mock.calls.map(x=>x[0])).toEqual(["reserve_paystack_momo","bind_paystack_momo_checkout"]);
  expect(F.rpc.mock.invocationCallOrder[0]).toBeLessThan(F.fetchMock.mock.invocationCallOrder[1]);
  expect(reserved()[0].hosted_url).toBe(b.url);
  const again=await checkout(req());expect(again.status).toBe(200);
  expect(await again.json()).toMatchObject({existing:true,reference:b.reference,url:b.url});
  expect(postCount()).toBe(1);
 });
 it.each(["rejected","transport","wrong-reference","wrong-url","bind-error"] as const)("409 %s retains one owned unbound reference, never exposes or retries",async(caseName)=>{
  outcome=caseName;
  const r=await checkout(req()),body=await r.json();expect(r.status).toBe(409);
  expect(body).toMatchObject({hold:true,reference:expect.stringMatching(pattern)});
  expect(body).not.toHaveProperty("url");
  expect(reserved()).toHaveLength(1);expect(reserved()[0]).toMatchObject({reference:body.reference,hosted_url:null});
  expect(postCount()).toBe(1);
  const bindCalls=F.rpc.mock.calls.filter(x=>x[0]==="bind_paystack_momo_checkout");
  expect(bindCalls).toHaveLength(caseName==="bind-error"?1:0);
  const again=await checkout(req());expect(again.status).toBe(409);
  expect(await again.json()).toMatchObject({hold:true,reference:body.reference});
  expect(postCount()).toBe(1);
 });
 it("pre-reservation conflict is also 409 but has no owned reference or MoMo row",async()=>{
  outcome="conflict";const r=await checkout(req()),body=await r.json();expect(r.status).toBe(409);expect(body.hold).toBe(true);
  expect(body).not.toHaveProperty("reference");expect(body).not.toHaveProperty("url");
  expect(reserved()).toEqual([]);expect(paths()).toEqual(["/plan/PLN_fixture"]);expect(postCount()).toBe(0);
 });
 it("catalog mismatch is 503 before reserve or initialize, unlike observed actual 409",async()=>{
  outcome="plan-mismatch";const r=await checkout(req());expect(r.status).toBe(503);
  expect(F.rpc).not.toHaveBeenCalled();expect(paths()).toEqual(["/plan/PLN_fixture"]);
 });
 it("prior unbound exact own row returns 409 before even catalog fetch",async()=>{
  reserved().push({reference:"bm-momo-00000000-0000-4000-8000-000000000032",user_id:F.USER,mode:"test",email,amount_minor:200,currency:"GHS",hosted_url:null,consumed_at:null});
  const r=await checkout(req());expect(r.status).toBe(409);
  expect(await r.json()).toMatchObject({hold:true,reference:reserved()[0].reference});expect(F.fetchMock).not.toHaveBeenCalled();expect(F.rpc).not.toHaveBeenCalled();
 });
});
