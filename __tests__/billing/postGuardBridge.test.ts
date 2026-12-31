/**
 * TEST-ONLY. Real local PostgreSQL, real route handlers, synthetic Auth/SDK,
 * fixture signing secrets. Never run on hosted DB or with real credentials.
 * No production authorization: candidate remains a separate held artifact.
 */
import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { LIVE_ORIGIN, LIVE_PRODUCT, LIVE_SIGNING, liveIngress } from "./polarIngressFixture";

const ENABLED=process.env.BM_NATIVE_BRIDGE_FIXTURE==="1";
function checkDatabase() {
  if(!ENABLED || process.env.PGHOST!=="127.0.0.1" || process.env.PGPORT!=="5432"
    || process.env.PGDATABASE!=="buildmind_bridge_fixture" || process.env.PGUSER!=="fixture"
    || process.env.PGPASSWORD!=="fixture_only") throw new Error("Disposable bridge fixture only");
}
const U_POLAR="00000000-0000-4000-8000-000000000301";
const U_PAY="00000000-0000-4000-8000-000000000302";
const U_FOREIGN="00000000-0000-4000-8000-000000000303";
const SUB="00000000-0000-4000-8000-000000000304";
const CUSTOMER="00000000-0000-4000-8000-000000000305";
const start="2030-01-01T00:00:00.000Z", end="2030-02-01T00:00:00.000Z", canceled="2030-01-20T00:00:00.000Z";
function sql(q:string,service=false):string {
  checkDatabase();
  return execFileSync("psql",["-XqAt","-v","ON_ERROR_STOP=1","-v","VERBOSITY=verbose","-c",
    (service?"SET ROLE service_role; ":"")+q],{encoding:"utf8",timeout:5000}).trim();
}
function lit(v:unknown):string {
  if(v===null) return "NULL";
  if(typeof v==="boolean") return v?"TRUE":"FALSE";
  if(typeof v==="number"&&Number.isSafeInteger(v)) return String(v);
  if(typeof v==="string"&&!v.includes("\\")&&!v.includes("\0")) return "'"+v.replace(/'/g,"''")+"'";
  throw new Error("Unexpected literal in disposable adapter");
}
const f=vi.hoisted(()=>({
  owner:"", providerGet:vi.fn(), providerUpdate:vi.fn(), fetch:vi.fn(), rpc:vi.fn(), direct:vi.fn(), auth:vi.fn(), rate:vi.fn()
}));
type Obj=Record<string,unknown>;
function adapter(table:string){
  if(!["subscriptions","paystack_entitlement_bindings"].includes(table)) throw new Error("Unexpected fixture table");
  let update:Obj|null=null;
  const filters:Obj={};
  const chain={
    select:()=>chain,
    eq:(k:string,v:unknown)=>{filters[k]=v;return chain;},
    is:(k:string,v:unknown)=>{filters[k]=v;return chain;},
    update:(v:Obj)=>{f.direct(v);update=v;return chain;},
    maybeSingle:async()=>{
      try {
        const allowed=["user_id","mode","provider","provider_subscription_id","provider_customer_id","updated_at","canceled_at"];
        const clauses=Object.entries(filters).map(([k,v])=>{
          if(!allowed.includes(k)) throw new Error("Unexpected fixture filter");
          return k+(v===null?" IS NULL":"="+lit(v));
        }).join(" AND ");
        if(!clauses) throw new Error("Unscoped fixture query");
        const q=update
          ? ("WITH changed AS (UPDATE public."+table+" SET "+Object.entries(update).map(([k,v])=>{
              if(k!=="canceled_at")throw new Error("Unexpected fixture update");
              return k+"="+lit(v);
            }).join(",")+" WHERE "+clauses+" RETURNING *) SELECT row_to_json(changed)::text FROM changed")
          : "SELECT row_to_json(t)::text FROM public."+table+" t WHERE "+clauses;
        const raw=sql(q,true);
        return {data:raw?JSON.parse(raw):null,error:null};
      } catch(e) {return {data:null,error:{message:String(e)}};}
    },
  };
  return chain;
}
function nativeRpc(name:string,values:Obj) {
  f.rpc(name,values);
  try{
    if(!["apply_paystack_lifecycle","apply_polar_entitlement"].includes(name)) throw new Error("Unexpected fixture RPC");
    const args=Object.entries(values).map(([k,v])=>{
      if(!/^p_[a-z_]+$/.test(k))throw new Error("Unexpected fixture RPC argument");
      return k+"=>"+lit(v);
    }).join(",");
    return Promise.resolve({data:sql("SELECT public."+name+"("+args+")",true),error:null});
  }catch(e){return Promise.resolve({data:null,error:{message:String(e)}});}
}
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:()=>({from:adapter,rpc:nativeRpc})}));
vi.mock("@/lib/supabase/server",()=>({createClient:async()=>({
  auth:{getUser:async()=>{f.auth();return {data:{user:f.owner?{id:f.owner,email:f.owner+"@example.invalid",email_confirmed_at:"2026-01-01T00:00:00Z"}:null},error:null};}}
})}));
vi.mock("@/lib/billing/polar",()=>({getPolarClient:()=>({subscriptions:{get:f.providerGet,update:f.providerUpdate}}),
  createPolarCheckout:()=>{throw new Error("No checkout expected on bridge");}}));
vi.mock("@/lib/server/rateLimit",()=>({getClientIp:()=>"fixture",rateLimitAsync:async()=>{f.rate();return {ok:true};}}));
vi.mock("@/lib/server/logger",()=>({logError:vi.fn()}));
import {POST as cancelRoute} from "@/app/api/billing/cancel/route";
import {POST as checkoutRoute} from "@/app/api/billing/checkout/route";
import {POST as verifyRoute} from "@/app/api/billing/paystack/verify/route";
import {POST as polarWebhook} from "@/app/api/billing/polar/webhook/route";
import {POST as payWebhook} from "@/app/api/billing/paystack/webhook/route";
import {POST as reconcileRoute} from "@/app/api/billing/reconcile/route";

function snapshot(user:string):Obj{
  return JSON.parse(sql("SELECT row_to_json(s)::text FROM public.subscriptions s WHERE user_id="+lit(user)));
}
function count(table:string,user:string):number{
  if(!["polar_entitlement_receipts","paystack_paid_receipts","paystack_lifecycle_receipts","paystack_payment_notice_outbox"].includes(table))throw new Error("Unexpected fixture count");
  return Number(sql("SELECT count(*) FROM public."+table+" WHERE user_id="+lit(user)));
}
function request(path:string,body:object,headers:Record<string,string>={}) {
  return new NextRequest(LIVE_ORIGIN+path,{method:"POST",body:JSON.stringify(body),
    headers:{"content-type":"application/json",origin:LIVE_ORIGIN,host:"buildmind.live",...headers}});
}
const common={created_at:start,modified_at:null};
const customer={...common,id:CUSTOMER,metadata:{},external_id:U_POLAR,email:U_POLAR+"@example.invalid",email_verified:true,type:"individual",
  name:null,billing_address:null,tax_id:null,organization_id:"fixture-org",deleted_at:null,avatar_url:"https://example.invalid/avatar"};
const product={...common,id:LIVE_PRODUCT,name:"Fixture Builder",description:null,visibility:"public",trial_interval:null,
  trial_interval_count:null,recurring_interval:"month",recurring_interval_count:1,is_recurring:true,is_archived:false,
  organization_id:"fixture-org",metadata:{},prices:[],benefits:[],medias:[],attached_custom_fields:[]};
const sub={...common,id:SUB,amount:3900,currency:"usd",recurring_interval:"month",recurring_interval_count:1,status:"active",
  current_period_start:start,current_period_end:end,trial_start:null,trial_end:null,cancel_at_period_end:true,canceled_at:canceled,
  started_at:null,ends_at:null,ended_at:null,customer_id:CUSTOMER,product_id:LIVE_PRODUCT,discount_id:null,checkout_id:"fixture-checkout",
  customer_cancellation_reason:null,customer_cancellation_comment:null,metadata:{user_id:U_POLAR},customer,product,discount:null,prices:[],meters:[],pending_update:null};
function signedPolar(eventId="bridge-canceled",payload:object=sub,key=LIVE_SIGNING) {
  const body=JSON.stringify({type:"subscription.canceled",timestamp:canceled,data:payload});
  const stamp=Math.floor(Date.now()/1000).toString();
  const signature=createHmac("sha256",Buffer.from(key.slice(6),"base64")).update([eventId,stamp,body].join(".")).digest("base64");
  return new NextRequest(LIVE_ORIGIN+"/api/billing/polar/webhook",{method:"POST",body,
    headers:{host:"buildmind.live","content-type":"application/json","webhook-id":eventId,"webhook-timestamp":stamp,"webhook-signature":"v1,"+signature}});
}
function providerSub(stopped:boolean,owner=U_POLAR){return {id:SUB,customerId:CUSTOMER,customer:{id:CUSTOMER,externalId:owner},
  productId:LIVE_PRODUCT,metadata:{user_id:owner},status:"active",currentPeriodEnd:new Date(end),cancelAtPeriodEnd:stopped};}

describe.skipIf(!ENABLED)("post-guard recovery bridge against native receipt stores",()=>{
  beforeAll(()=>{
    checkDatabase();
    expect(sql("SELECT current_database()")).toBe("buildmind_bridge_fixture");
    expect(sql("SELECT count(*) FROM public.subscriptions")).toBe("0");
    sql("INSERT INTO auth.users VALUES "+[U_POLAR,U_PAY,U_FOREIGN].map(u=>"("+lit(u)+","+lit(u+"@example.invalid")+")").join(","));
    expect(sql("SELECT public.apply_polar_entitlement('bridge-initial','bridge-order','order.paid','subscription_create',"+lit(start)+","+lit(U_POLAR)+","+lit(SUB)+","+lit(CUSTOMER)+","+lit(LIVE_PRODUCT)+","+lit(start)+","+lit(end)+",3900,'USD',false)",true)).toBe("applied");
    expect(sql("SELECT public.reserve_paystack_checkout("+lit(U_PAY)+",'bm-00000000-0000-4000-8000-000000000302',"+lit(U_PAY+"@example.invalid")+",'live','PLN_fixture',44500,'GHS')",true)).toBe("reserved");
    expect(sql("SELECT public.apply_paystack_paid('live','bm-00000000-0000-4000-8000-000000000302','302','CUS_fixture',"+lit(U_PAY+"@example.invalid")+",'SUB_fixture','PLN_fixture',44500,'GHS',now(),now(),now()+interval '30 days',"+lit(U_PAY)+",NULL)",true)).toBe("applied");
  });
  beforeEach(()=>{
    vi.clearAllMocks();f.fetch.mockReset();f.providerGet.mockReset();f.providerUpdate.mockReset();f.owner=U_POLAR;
    liveIngress({enabled:false});
    vi.stubEnv("PAYSTACK_PAYMENT_PAUSED","true");
    vi.stubEnv("PAYSTACK_PROVIDER_MODE","live");vi.stubEnv("PAYSTACK_SECRET_KEY","sk_live_fixture_not_real");
    vi.stubEnv("PAYSTACK_WEBHOOK_SECRET","");vi.stubEnv("PAYSTACK_WEBHOOK_SIGNING_SECRET","");
    vi.stubEnv("CRON_SECRET","fixture-only-secret");
    vi.stubGlobal("fetch",f.fetch.mockRejectedValue(new Error("Network forbidden in native fixture")));
  });
  afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});
  it("old direct Polar marker is blocked but current cancellation route returns provider-confirmed pending with exact row untouched",async()=>{
    const before=snapshot(U_POLAR);
    expect(()=>sql("UPDATE public.subscriptions SET canceled_at=now() WHERE user_id="+lit(U_POLAR),true)).toThrow(/42501|canonical projector/);
    f.providerGet.mockResolvedValueOnce(providerSub(false)).mockResolvedValueOnce(providerSub(true));
    const result=await cancelRoute(request("/api/billing/cancel",{mode:"cancel"}));
    expect(result.status).toBe(202);
    expect(await result.json()).toMatchObject({ok:true,providerConfirmed:true,projectionPending:true,accessUntil:before.current_period_end});
    expect(f.providerUpdate).toHaveBeenCalledTimes(1);
    expect(f.direct).not.toHaveBeenCalled();expect(f.rpc).not.toHaveBeenCalled();expect(f.fetch).not.toHaveBeenCalled();
    expect(snapshot(U_POLAR)).toEqual(before);expect(count("polar_entitlement_receipts",U_POLAR)).toBe(1);
    expect((await cancelRoute(request("/api/billing/cancel",{mode:"resume"}))).status).toBe(503);
    expect(f.providerUpdate).toHaveBeenCalledTimes(1);
  });
  it("dark recovery candidate keeps both checkout paths, verification and callbacks held with no new receipts or entitlement",async()=>{
    const previous=[snapshot(U_POLAR),snapshot(U_PAY)];
    for(const country of ["GH","US"]) expect((await checkoutRoute(request("/api/billing/checkout",{country}))).status).toBe(503);
    expect((await verifyRoute(request("/api/billing/paystack/verify",{reference:"bm-00000000-0000-4000-8000-000000000302"}))).status).toBe(503);
    expect((await polarWebhook(signedPolar())).status).toBe(503);
    const body=JSON.stringify({event:"charge.success",data:{reference:"bm-00000000-0000-4000-8000-000000000302",domain:"live"}});
    const hmac=createHmac("sha512","sk_live_fixture_not_real").update(body).digest("hex");
    expect((await payWebhook(new NextRequest(LIVE_ORIGIN+"/api/billing/paystack/webhook",{method:"POST",body,headers:{"x-paystack-signature":hmac}}))).status).toBe(503);
    expect((await reconcileRoute(request("/api/billing/reconcile",{},{"x-cron-secret":"fixture-only-secret"}))).status).toBe(503);
    expect(f.rpc).not.toHaveBeenCalled();expect(f.direct).not.toHaveBeenCalled();expect(f.fetch).not.toHaveBeenCalled();expect(f.providerGet).not.toHaveBeenCalled();
    expect([snapshot(U_POLAR),snapshot(U_PAY)]).toEqual(previous);
    expect(count("polar_entitlement_receipts",U_POLAR)).toBe(1);
    expect(count("paystack_paid_receipts",U_PAY)).toBe(1);
  });
  it("actual signed handler recovers held lifecycle after synthetic re-enable; replay preserves recorded paid period",async()=>{
    // Fixture-only memory flags. All database calls still go to disposable PostgreSQL.
    liveIngress({enabled:true});
    const before=snapshot(U_POLAR);
    expect((await polarWebhook(signedPolar("wrong-signature",sub,"whsec_"+Buffer.alloc(32,33).toString("base64")))).status).toBe(403);
    expect(f.rpc).not.toHaveBeenCalled();
    expect((await polarWebhook(signedPolar())).status).toBe(200);
    const after=snapshot(U_POLAR);
    expect(after).toMatchObject({plan:"builder",status:"active",provider:"polar",current_period_end:before.current_period_end,
      current_period_start:before.current_period_start,amount_minor:3900});
    expect(after.canceled_at).not.toBeNull();
    expect(count("polar_entitlement_receipts",U_POLAR)).toBe(2);
    expect((await polarWebhook(signedPolar())).status).toBe(200);
    expect(snapshot(U_POLAR)).toEqual(after);expect(count("polar_entitlement_receipts",U_POLAR)).toBe(2);
    liveIngress({enabled:false});f.providerGet.mockResolvedValueOnce(providerSub(true));
    const result=await cancelRoute(request("/api/billing/cancel",{mode:"cancel"}));
    expect(result.status).toBe(200);expect(await result.json()).toMatchObject({providerConfirmed:true,projectionPending:false});
    expect(f.providerUpdate).not.toHaveBeenCalled();expect(f.direct).not.toHaveBeenCalled();expect(f.fetch).not.toHaveBeenCalled();
  });
  it("bound Paystack owner may stop renewal while held through actual native lifecycle RPC, not a direct write or paid grant",async()=>{
    f.owner=U_PAY;const before=snapshot(U_PAY);
    const p={domain:"live",subscription_code:"SUB_fixture",customer:{customer_code:"CUS_fixture",domain:"live",email:U_PAY+"@example.invalid"},
      plan:{plan_code:"PLN_fixture"},status:"active",email_token:"fixture-provider-token",updated_at:new Date(Date.now()+2000).toISOString()};
    const response=(data:object)=>new Response(JSON.stringify({status:true,data}),{status:200});
    f.fetch.mockResolvedValueOnce(response(p)).mockResolvedValueOnce(response({})).mockResolvedValueOnce(response({...p,status:"non-renewing"}));
    const result=await cancelRoute(request("/api/billing/cancel",{mode:"cancel"}));
    expect(result.status).toBe(200);expect(await result.json()).toMatchObject({ok:true,mode:"cancel",accessUntil:before.current_period_end});
    expect(f.fetch).toHaveBeenCalledTimes(3);
    expect(f.fetch.mock.calls[1][0]).toBe("https://api.paystack.co/subscription/disable");
    expect(f.rpc).toHaveBeenCalledTimes(1);expect(f.rpc.mock.calls[0][0]).toBe("apply_paystack_lifecycle");
    expect(f.direct).not.toHaveBeenCalled();
    const after=snapshot(U_PAY);
    expect(after).toMatchObject({provider:"paystack",plan:"builder",status:"active",current_period_end:before.current_period_end,
      current_period_start:before.current_period_start,amount_minor:44500});
    expect(after.canceled_at).not.toBeNull();
    expect(count("paystack_paid_receipts",U_PAY)).toBe(1);expect(count("paystack_lifecycle_receipts",U_PAY)).toBe(1);
    expect(count("paystack_payment_notice_outbox",U_PAY)).toBe(2);
  });
  it("foreign canonical owner and unverified identity cannot route an attempted cancellation or mutate receipts",async()=>{
    const before=[snapshot(U_POLAR),snapshot(U_PAY)];f.owner=U_FOREIGN;
    expect((await cancelRoute(request("/api/billing/cancel",{mode:"cancel",subscriptionId:SUB}))).status).toBe(503);
    expect(f.fetch).not.toHaveBeenCalled();expect(f.providerGet).not.toHaveBeenCalled();expect(f.rpc).not.toHaveBeenCalled();
    f.owner=U_POLAR;f.providerGet.mockResolvedValueOnce(providerSub(true,U_FOREIGN));
    expect((await cancelRoute(request("/api/billing/cancel",{mode:"cancel"}))).status).toBe(503);
    expect(f.providerUpdate).not.toHaveBeenCalled();expect(f.direct).not.toHaveBeenCalled();expect([snapshot(U_POLAR),snapshot(U_PAY)]).toEqual(before);
  });
});
