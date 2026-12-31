import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { portablePolarEnv, PORTABLE_SKU } from "./portablePolarFixture";

const USER = "00000000-0000-4000-8000-000000000001";
const FOREIGN = "00000000-0000-4000-8000-000000000002";
const POLAR_SUB = "00000000-0000-4000-8000-000000000003";
const POLAR_CUSTOMER = "00000000-0000-4000-8000-000000000004";
const PRODUCT = "00000000-0000-4000-8000-000000000005";
const future = new Date(Date.now()+86400000).toISOString();
const f = vi.hoisted(() => ({ user: null as Record<string,unknown>|null, row:null as Record<string,unknown>|null,
  bindingError:false, write:vi.fn(), fetch:vi.fn(), getPolar:vi.fn(), polarUpdate:vi.fn(), admin:vi.fn(), query:vi.fn() }));
vi.mock("@/lib/supabase/server",()=>({createClient:async()=>({auth:{getUser:async()=>({data:{user:f.user},error:null})}})}));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:()=>{f.admin();return {from:(table:string)=>{
  if(table==="paystack_entitlement_bindings"){const q={eq:()=>q,maybeSingle:async()=>({data:null,error:f.bindingError?{message:"fixture missing table"}:null})};return {select:()=>q};}
  expect(table).toBe("subscriptions");
  return {select:()=>({eq:(col:string,val:unknown)=>{expect(col).toBe("user_id");expect(val).toBe(USER);return {maybeSingle:async()=>{f.query();return {data:f.row,error:null};}};}}),
    update:(values:object)=>{
      f.write(values);
      const filters: Record<string,unknown>={};
      const chain={ eq:(key:string,value:unknown)=>{filters[key]=value;return chain;},is:(key:string,value:unknown)=>{filters[key]=value;return chain;},select:()=>({maybeSingle:async()=>{
        const row=f.row;if(!row||Object.entries(filters).some(([k,v])=>row[k]!==v))return {data:null,error:null};
        Object.assign(row,values);return {data:{user_id:row.user_id},error:null};
      }})};
      return chain;
    }};
}};}}));
vi.mock("@/lib/billing/polar",()=>({getPolarClient:()=>({subscriptions:{get:f.getPolar,update:f.polarUpdate}})}));

import { POST } from "@/app/api/billing/cancel/route";
function req(body: object={mode:"cancel"}) {return new Request("https://example.invalid/api/billing/cancel",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});}
function canonical(over:object={}):Record<string,unknown>{return {user_id:USER,plan:"builder",status:"active",provider:"paystack",
  provider_subscription_id:"SUB_owned",provider_customer_id:"CUS_owned",current_period_end:future,canceled_at:null,
  updated_at:"2026-12-30T01:00:00Z",...over};}
function polarRow(over:object={}){return canonical({provider:"polar",provider_subscription_id:POLAR_SUB,provider_customer_id:POLAR_CUSTOMER,...over});}
function psub(over:object={}){return {id:POLAR_SUB,customerId:POLAR_CUSTOMER,customer:{id:POLAR_CUSTOMER,externalId:USER},
  productId:PRODUCT,metadata:{user_id:USER},status:"active",currentPeriodEnd:new Date(future),cancelAtPeriodEnd:false,...over};}
function pstack(over:object={}){return {domain:"live",subscription_code:"SUB_owned",customer:{customer_code:"CUS_owned",domain:"live",email:"owner@example.invalid"},
  plan:{plan_code:"PLN_owned"},status:"active",email_token:"provider-owned-token",...over};}
const providerResponse=(data:object)=>new Response(JSON.stringify({status:true,data}),{status:200});
beforeEach(()=>{
  vi.clearAllMocks();f.bindingError=false;f.fetch.mockReset();f.getPolar.mockReset();f.polarUpdate.mockReset();
  f.user={id:USER,email:"owner@example.invalid",email_confirmed_at:"2026-01-01T00:00:00Z",user_metadata:{
    billing_provider:"polar",billing_subscription_id:FOREIGN,billing_subscription_token:"forged-token"}};
  f.row=canonical();
  vi.stubGlobal("fetch",f.fetch);
  vi.stubEnv("PAYSTACK_PAYMENT_PAUSED","true");vi.stubEnv("PAYSTACK_SECRET_KEY","sk_live_fixture");
  vi.stubEnv("PAYSTACK_PROVIDER_MODE","live");vi.stubEnv("POLAR_SERVER","production");
  vi.stubEnv("VERCEL_ENV","production");vi.stubEnv("POLAR_LIVE_BILLING","1");
  vi.stubEnv("POLAR_BUILDER_PRODUCT_ID",PRODUCT);vi.stubEnv("POLAR_AFRICA_PRODUCT_ID","");
});
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
function noMutation(){expect(f.write).not.toHaveBeenCalled();expect(f.polarUpdate).not.toHaveBeenCalled();expect(f.fetch.mock.calls.filter(c=>c[1]?.method==="POST")).toHaveLength(0);}
describe("emergency ownership guard - fixture provider calls only",()=>{
  it("unauthenticated has no admin/provider effects",async()=>{f.user=null;expect((await POST(req())).status).toBe(401);expect(f.admin).not.toHaveBeenCalled();expect(f.fetch).not.toHaveBeenCalled();noMutation();});
  it("forged metadata, even with request provider and ID, never selects a subscription",async()=>{
    f.row=null;expect((await POST(req({mode:"cancel",provider:"polar",subscriptionId:FOREIGN}))).status).toBe(503);
    expect(f.getPolar).not.toHaveBeenCalled();expect(f.fetch).not.toHaveBeenCalled();noMutation();
  });
  it.each([{user_id:FOREIGN},{provider:null},{provider:"stripe"},{provider_subscription_id:null},{provider_customer_id:null},{provider_subscription_id:"../../foreign"}])("holds incomplete or foreign canonical row: %j",async(over)=>{
    f.row=canonical(over);expect((await POST(req())).status).toBe(503);expect(f.fetch).not.toHaveBeenCalled();expect(f.getPolar).not.toHaveBeenCalled();noMutation();
  });
  it("never writes Builder or changes provider for pause",async()=>{
    f.row=polarRow();expect((await POST(req({mode:"pause"}))).status).toBe(409);expect(f.admin).not.toHaveBeenCalled();noMutation();
  });
  it("Paystack renewal remains paused",async()=>{expect((await POST(req({mode:"resume"}))).status).toBe(503);expect(f.fetch).not.toHaveBeenCalled();noMutation();});
  it.each([{customer:{customer_code:"CUS_other",email:"owner@example.invalid"}},{subscription_code:"SUB_foreign"},{domain:"test"},{customer:{customer_code:"CUS_owned",email:"other@example.invalid"}}])("Paystack provider mismatch cannot disable: %j",async(over)=>{
    f.fetch.mockResolvedValueOnce(providerResponse(pstack(over)));expect((await POST(req())).status).toBe(503);expect(f.fetch).toHaveBeenCalledTimes(1);noMutation();
  });
  it("valid Paystack cancel uses independently returned token even while paused, changes marker only",async()=>{
    f.fetch.mockResolvedValueOnce(providerResponse(pstack())).mockResolvedValueOnce(providerResponse({})).mockResolvedValueOnce(providerResponse(pstack({status:"non-renewing"})));
    expect((await POST(req())).status).toBe(200);
    expect(f.fetch.mock.calls[1][0]).toBe("https://api.paystack.co/subscription/disable");
    expect(JSON.parse(f.fetch.mock.calls[1][1].body)).toEqual({code:"SUB_owned",token:"provider-owned-token"});
    expect(f.write).toHaveBeenCalledTimes(1);expect(Object.keys(f.write.mock.calls[0][0])).toEqual(["canceled_at"]);
    expect(f.row).toMatchObject({plan:"builder",status:"active",provider:"paystack",current_period_end:future});
  });
  it("no provider confirmation -> no canonical write",async()=>{
    f.fetch.mockResolvedValueOnce(providerResponse(pstack())).mockResolvedValueOnce(providerResponse({})).mockResolvedValueOnce(providerResponse(pstack()));
    expect((await POST(req())).status).toBe(503);expect(f.write).not.toHaveBeenCalled();
  });
  it("missing receipt schema holds cancellation before provider read or mutation",async()=>{f.bindingError=true;expect((await POST(req())).status).toBe(503);expect(f.fetch).not.toHaveBeenCalled();noMutation();});
  it("legacy missing provider customer remains held; no paid fields rewritten",async()=>{
    f.row=canonical({provider_customer_id:null,current_period_end:null});expect((await POST(req())).status).toBe(503);noMutation();
    expect(f.row).toMatchObject({plan:"builder",status:"active",current_period_end:null});
  });
  it("confirmed cancellation with unknown paid end preserves legacy access",async()=>{
    f.row=canonical({current_period_end:null});f.fetch.mockResolvedValueOnce(providerResponse(pstack({status:"non-renewing"})));
    expect((await POST(req())).status).toBe(200);expect(f.row).toMatchObject({plan:"builder",status:"active",current_period_end:null});
    expect(Object.keys(f.write.mock.calls[0][0])).toEqual(["canceled_at"]);
  });
  it.each([{customer:{id:POLAR_CUSTOMER,externalId:FOREIGN}},{customerId:FOREIGN},{id:FOREIGN},{productId:FOREIGN},{metadata:{user_id:FOREIGN}}])("Polar provider ownership/proof mismatch: %j",async(over)=>{
    f.row=polarRow();f.getPolar.mockResolvedValueOnce(psub(over));expect((await POST(req())).status).toBe(503);noMutation();
  });
  it("valid Polar cancellation and exact readback report pending projection without local writes",async()=>{
    f.row=polarRow();f.getPolar.mockResolvedValueOnce(psub()).mockResolvedValueOnce(psub({cancelAtPeriodEnd:true}));
    const response=await POST(req());expect(response.status).toBe(202);expect(await response.json()).toMatchObject({ok:true,providerConfirmed:true,projectionPending:true});expect(f.polarUpdate).toHaveBeenCalledWith({id:POLAR_SUB,subscriptionUpdate:{cancelAtPeriodEnd:true}});
    expect(f.write).not.toHaveBeenCalled();expect(f.row).toMatchObject({plan:"builder",status:"active",provider:"polar",current_period_end:future});
  });
  it("verified active qualified Polar resume reports pending, never clears local flag",async()=>{
    f.row=polarRow({canceled_at:"2026-12-30T00:00:00Z"});f.getPolar.mockResolvedValueOnce(psub({cancelAtPeriodEnd:true})).mockResolvedValueOnce(psub());
    const response=await POST(req({mode:"resume"}));expect(response.status).toBe(202);expect(await response.json()).toMatchObject({ok:true,providerConfirmed:true,projectionPending:true});expect(f.polarUpdate).toHaveBeenCalledWith({id:POLAR_SUB,subscriptionUpdate:{cancelAtPeriodEnd:false}});
    expect(f.write).not.toHaveBeenCalled();expect(f.row?.canceled_at).toBe("2026-12-30T00:00:00Z");expect(f.row).toMatchObject({plan:"builder",status:"active",current_period_end:future});
  });
  it("already projected cancellation with exact provider readback is confirmed without another mutation",async()=>{
    f.row=polarRow({canceled_at:"2026-12-30T00:00:00Z"});f.getPolar.mockResolvedValueOnce(psub({cancelAtPeriodEnd:true}));
    const response=await POST(req());expect(response.status).toBe(200);expect(await response.json()).toMatchObject({providerConfirmed:true,projectionPending:false});noMutation();
  });
  it("terminal provider readback still needs authoritative local projection even if a nonrenewing marker already exists",async()=>{
    f.row=polarRow({canceled_at:"2026-12-30T00:00:00Z"});f.getPolar.mockResolvedValueOnce(psub({status:"canceled",cancelAtPeriodEnd:false}));
    const response=await POST(req());expect(response.status).toBe(202);expect(await response.json()).toMatchObject({providerConfirmed:true,projectionPending:true});noMutation();
    expect(f.row).toMatchObject({plan:"builder",status:"active",current_period_end:future});
  });
  it("no resume for expired/missing paid period",async()=>{
    f.row=polarRow({current_period_end:null,canceled_at:"2026-12-30T00:00:00Z"});f.getPolar.mockResolvedValueOnce(psub({cancelAtPeriodEnd:true}));
    expect((await POST(req({mode:"resume"}))).status).toBe(503);noMutation();
  });
  it("still allows a verified owner to cancel while Polar held, without rewriting entitlement",async()=>{
    vi.stubEnv("POLAR_LIVE_BILLING","0");f.row=polarRow();
    f.getPolar.mockResolvedValueOnce(psub()).mockResolvedValueOnce(psub({cancelAtPeriodEnd:true}));
    const response=await POST(req());expect(response.status).toBe(202);expect(await response.json()).toMatchObject({providerConfirmed:true,projectionPending:true});
    expect(f.polarUpdate).toHaveBeenCalledTimes(1);expect(f.write).not.toHaveBeenCalled();
    expect(f.row).toMatchObject({plan:"builder",status:"active",provider:"polar",current_period_end:future});
  });
  it.each(["","preview","development"])("Hostless or unqualified %s cannot resume recurring charges",async(mode)=>{
    vi.stubEnv("VERCEL_ENV",mode);f.row=polarRow({canceled_at:"2026-12-30T00:00:00Z"});
    expect((await POST(req({mode:"resume"}))).status).toBe(503);
    expect(f.getPolar).not.toHaveBeenCalled();noMutation();
  });
  it("holds live Polar resume when the live feature is off",async()=>{
    vi.stubEnv("POLAR_LIVE_BILLING","0");f.row=polarRow({canceled_at:"2026-12-30T00:00:00Z"});
    expect((await POST(req({mode:"resume"}))).status).toBe(503);
    expect(f.getPolar).not.toHaveBeenCalled();noMutation();
  });
  it("checks exact Sandbox origin, QA identity and isolated DB before provider contact",async()=>{
    vi.stubEnv("VERCEL_ENV","preview");vi.stubEnv("VERCEL_URL","example.invalid");vi.stubEnv("POLAR_SERVER","sandbox");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL","https://staging.example.invalid");
    vi.stubEnv("POLAR_SANDBOX_SUPABASE_ORIGIN","https://staging.example.invalid");
    vi.stubEnv("POLAR_SANDBOX_QA_USER_ID",USER);
    f.row=polarRow();f.getPolar.mockResolvedValueOnce(psub()).mockResolvedValueOnce(psub({cancelAtPeriodEnd:true}));
    const response=await POST(req());expect(response.status).toBe(202);expect(await response.json()).toMatchObject({providerConfirmed:true,projectionPending:true});
    expect(f.write).not.toHaveBeenCalled();
  });
  it.each([["VERCEL_URL","other.example.invalid"],["POLAR_SANDBOX_QA_USER_ID",FOREIGN],["NEXT_PUBLIC_SUPABASE_URL","https://prod.example.invalid"],["POLAR_SERVER","production"]])(
    "denies unqualified Sandbox %s before provider contact",async(name,value)=>{
      vi.stubEnv("VERCEL_ENV","preview");vi.stubEnv("VERCEL_URL","example.invalid");vi.stubEnv("POLAR_SERVER","sandbox");
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL","https://staging.example.invalid");
      vi.stubEnv("POLAR_SANDBOX_SUPABASE_ORIGIN","https://staging.example.invalid");
      vi.stubEnv("POLAR_SANDBOX_QA_USER_ID",USER);vi.stubEnv(name,value);
      f.row=polarRow();expect((await POST(req())).status).toBe(503);expect(f.getPolar).not.toHaveBeenCalled();noMutation();
  });
  it("never reaches the live Paystack merchant from preview cancellation",async()=>{
    vi.stubEnv("VERCEL_ENV","preview");expect((await POST(req())).status).toBe(503);expect(f.fetch).not.toHaveBeenCalled();noMutation();
  });
  it("concurrent canonical owner/provider change before provider mutation holds",async()=>{
    f.row=polarRow();f.getPolar.mockImplementationOnce(async()=>{f.row={...f.row,provider:"paystack",updated_at:"2026-12-30T02:00:00Z"};return psub();});
    expect((await POST(req())).status).toBe(503);noMutation();
  });
});

describe("portable Sandbox owner guard",()=>{
 it("a valid QA cancellation reaches only the isolated product, with no direct DB mutation",async()=>{
   portablePolarEnv();f.row=polarRow();
   f.getPolar.mockResolvedValueOnce(psub({productId:PORTABLE_SKU})).mockResolvedValueOnce(psub({productId:PORTABLE_SKU,cancelAtPeriodEnd:true}));
   const response=await POST(req());expect(response.status).toBe(202);expect(f.polarUpdate).toHaveBeenCalledOnce();
   expect(f.write).not.toHaveBeenCalled();expect(f.fetch).not.toHaveBeenCalled();
 });
 it("wrong QA configuration or leaked merchant credentials hold before any canonical data or provider call",async()=>{
   for(const pair of [["POLAR_SANDBOX_QA_USER_ID",FOREIGN],["POLAR_WEBHOOK_SECRET","live-fixture"]]){
     portablePolarEnv();vi.stubEnv(pair[0],pair[1]);f.row=polarRow();
     expect((await POST(req())).status).toBe(503);expect(f.admin).not.toHaveBeenCalled();
     expect(f.getPolar).not.toHaveBeenCalled();expect(f.fetch).not.toHaveBeenCalled();noMutation();
   }
 });
 it("does not contact Paystack for a canonical Paystack row on a valid portable Polar fixture",async()=>{
   portablePolarEnv();f.row=canonical();expect((await POST(req())).status).toBe(503);
   expect(f.fetch).not.toHaveBeenCalled();expect(f.getPolar).not.toHaveBeenCalled();noMutation();
 });
});
