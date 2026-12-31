import { vi } from "vitest";
import crypto from "node:crypto";
export const USER="00000000-0000-4000-8000-000000000001";
export const OTHER="00000000-0000-4000-8000-000000000002";
export const REF="bm-00000000-0000-4000-8000-000000000010";
export const EMAIL="founder@example.invalid";
export const KEY="sk_live_synthetic_test_only";
export const SIGN="whsec_synthetic_signature";
export const NOW=new Date("2026-12-30T10:00:00Z").toISOString();
export const END=new Date("2027-01-29T10:00:00Z").toISOString();
type Row=Record<string,any>;
export const rows:Record<string,Row[]>={};
export const calls:Array<{path:string;method:string;body:any}>=[];
export const getUser=vi.fn(),rpc=vi.fn(),fetchMock=vi.fn(),admin=vi.fn(),getSnapshot=vi.fn(),persist=vi.fn(),cancel=vi.fn(),resume=vi.fn(),notify=vi.fn(),emailMock=vi.fn(),polarGet=vi.fn(),polarUpdate=vi.fn();
function query(table:string) {
  let filters:Array<(r:Row)=>boolean>=[],max=Infinity,changes:Row|null=null;
  const matching=()=> (rows[table]??[]).filter(r=>filters.every(f=>f(r))).slice(0,max);
  const result=()=>{const matches=matching();if(changes) for(const r of matches) Object.assign(r,changes);return{data:matches,error:null};};
  const q={
    select:()=>q,eq:(k:string,v:unknown)=>{filters.push(r=>r[k]===v);return q;},
    is:(k:string,v:unknown)=>{filters.push(r=>(r[k]??null)===v);return q;},order:()=>q,
    limit:(n:number)=>{max=n;return q;},update:(x:Row)=>{changes=x;return q;},
    upsert:()=>Promise.resolve({error:null}),maybeSingle:async()=>{let r=result();return{data:r.data[0]??null,error:null};},
    then:(resolve:(v:unknown)=>unknown,reject:(e:unknown)=>unknown)=>Promise.resolve(result()).then(resolve,reject),
  };return q;
}
export const response=(data:unknown,status=200)=>new Response(JSON.stringify({status:status===200,data}),{status,headers:{"content-type":"application/json"}});
export function currentCommitment(overrides:Row={}) {
  return {reference:REF,user_id:USER,mode:"live",email:EMAIL,plan_code:"PLN_fixture",amount_minor:44500,currency:"GHS",consumed_at:null,...overrides};
}
export function transaction(overrides:Row={}) {
  return {id:12345,domain:"live",reference:REF,status:"success",amount:44500,currency:"GHS",paid_at:NOW,
    customer:{customer_code:"CUS_fixture",email:EMAIL},plan_object:{plan_code:"PLN_fixture"},
    subscription_code:"SUB_fixture",metadata:{user_id:USER,plan:"builder",buildmind_commitment_reference:REF},...overrides};
}
export function subscription(overrides:Row={}) {
  return {domain:"live",subscription_code:"SUB_fixture",customer:{domain:"live",customer_code:"CUS_fixture",email:EMAIL},
    plan:{domain:"live",plan_code:"PLN_fixture",interval:"monthly",amount:44500,currency:"GHS"},amount:44500,status:"active",
    next_payment_date:END,updatedAt:NOW,email_token:"fictional-provider-token",invoices:[],...overrides};
}
export function receipt(overrides:Row={}) {
  return {mode:"live",reference:REF,transaction_id:"12345",user_id:USER,customer_code:"CUS_fixture",subscription_code:"SUB_fixture",
    plan_code:"PLN_fixture",amount_minor:44500,currency:"GHS",paid_at:NOW,period_start:NOW,period_end:END,...overrides};
}
export function binding(overrides:Row={}) {
  return {mode:"live",user_id:USER,subscription_code:"SUB_fixture",customer_code:"CUS_fixture",plan_code:"PLN_fixture",amount_minor:44500,
    commitment_reference:REF,current_reference:REF,period_start:NOW,period_end:END,...overrides};
}
export function seedCommitment(overrides:Row={}) { rows.paystack_checkout_commitments=[currentCommitment(overrides)]; }
export function seedPaid() { seedCommitment({consumed_at:NOW});rows.paystack_paid_receipts=[receipt()];rows.paystack_entitlement_bindings=[binding()]; }
export function signed(event:string,data:Row,headers:Record<string,string>={}) {
  const raw=JSON.stringify({event,data});return new Request("https://buildmind.live/api/billing/paystack/webhook",{method:"POST",body:raw,headers:{
    "x-paystack-signature":crypto.createHmac("sha512",KEY).update(raw).digest("hex"),...headers}});
}
export function modern(event:string,data:Row,seconds=Math.floor(Date.now()/1000),secret=SIGN) {
  const raw=JSON.stringify({event,data});
  return signed(event,data,{"paystack-signature":"t="+seconds+",v1=whk_fixture:"+crypto.createHmac("sha512",secret).update(seconds+".").update(raw).digest("hex")});
}
export function req(path:string,body:Row={},headers:Record<string,string>={}) {
  return new Request("https://buildmind.live"+path,{method:"POST",body:JSON.stringify(body),headers});
}
export function reset() {
  for(const k of Object.keys(rows)) delete rows[k];
  calls.length=0;vi.clearAllMocks();vi.stubEnv("PAYSTACK_PAYMENT_PAUSED","false");vi.stubEnv("PAYSTACK_PROVIDER_MODE","live");
  vi.stubEnv("PAYSTACK_SECRET_KEY",KEY);vi.stubEnv("PAYSTACK_WEBHOOK_SECRET",KEY);vi.stubEnv("PAYSTACK_WEBHOOK_SIGNING_SECRET",SIGN);
  vi.stubEnv("PAYSTACK_BUILDER_PLAN_CODE","PLN_fixture");vi.stubEnv("PAYSTACK_AMOUNT_BUILDER","44500");vi.stubEnv("APP_URL","https://buildmind.live");
  vi.stubEnv("BUILDMIND_TRUSTED_VERCEL_GEO","false");vi.stubEnv("VERCEL","0");vi.stubEnv("CRON_SECRET","fixture-cron");
  getUser.mockResolvedValue({data:{user:{id:USER,email:EMAIL,email_confirmed_at:NOW}},error:null});
  let scan=0;
  rpc.mockImplementation(async(name:string,args:Row)=>{
    if(name==="claim_paystack_reconcile_batch"){
      const pick=(table:string,limit:number,filter:(r:Row)=>boolean)=>{
        const selected=(rows[table]??[]).filter(r=>r.mode===args.p_mode&&filter(r))
          .sort((a,b)=>(a.last_reconcile_scan_at??-1)-(b.last_reconcile_scan_at??-1)||String(a.reference??a.user_id).localeCompare(String(b.reference??b.user_id))).slice(0,limit);
        for(const row of selected) row.last_reconcile_scan_at=++scan;
        return selected;
      };
      return {data:{commitments:pick("paystack_checkout_commitments",8,r=>!r.consumed_at),bindings:pick("paystack_entitlement_bindings",5,()=>true)},error:null};
    }
    if(name==="reserve_paystack_checkout"){
      const existing=(rows.paystack_checkout_commitments??[]).find(r=>r.user_id===args.p_user_id&&r.mode===args.p_mode&&!r.consumed_at);
      if(existing)return{data:"existing_attempt",error:null};
      (rows.paystack_checkout_commitments??=[]).push(currentCommitment({reference:args.p_reference,user_id:args.p_user_id,mode:args.p_mode,email:args.p_email,plan_code:args.p_plan_code,amount_minor:args.p_amount_minor}));
      return{data:"reserved",error:null};
    }
    return {data:"applied",error:null};
  });
  admin.mockImplementation(()=>({from:query,rpc,auth:{admin:{getUserById:async()=>({data:{user:{user_metadata:{billing_provider:"paystack",billing_subscription_token:"never-use"}}}})}}}));
  getSnapshot.mockResolvedValue({provider:"paystack",providerSubscriptionId:"SUB_fixture",providerCustomerId:"CUS_fixture",periodEnd:END,updatedAt:NOW,canceledAt:null,plan:"builder",status:"active"});
  persist.mockResolvedValue({plan:"builder"});cancel.mockResolvedValue({decision:{mode:"until_period_end",accessUntil:END},alreadyScheduled:false});resume.mockResolvedValue(true);
  notify.mockResolvedValue(true);emailMock.mockResolvedValue(true);
  fetchMock.mockImplementation(async(url:string,init?:RequestInit)=>{
    const path=new URL(url).pathname,method=init?.method??"GET",body=init?.body?JSON.parse(String(init.body)):null;
    calls.push({path,method,body});
    if(path==="/plan/PLN_fixture") return response({domain:"live",plan_code:"PLN_fixture",currency:"GHS",interval:"monthly",amount:44500});
    if(path==="/transaction/initialize") return response({authorization_url:"https://checkout.paystack.com/fixture",reference:body.reference});
    if(path==="/transaction/verify/"+REF||path==="/transaction/12345") return response(transaction());
    if(path==="/subscription/SUB_fixture") return response(subscription());
    throw Error("Unexpected synthetic provider call "+path);
  });
  vi.stubGlobal("fetch",fetchMock);
}
export function cleanup() { vi.unstubAllEnvs();vi.unstubAllGlobals(); }

/** Fictional canonical portable live fixture; no provider or DB network. */
export function portableJointEnv(){
 const env={BUILDMIND_POLAR_PRODUCTION_MODE:"1",POLAR_SERVER:"production",VERCEL_ENV:"",RENDER:"",BUILDMIND_POLAR_SANDBOX_MODE:"",
  APP_URL:"https://buildmind.live",NEXT_PUBLIC_APP_URL:"https://buildmind.live",BUILDMIND_POLAR_PRODUCTION_APP_ORIGIN:"https://buildmind.live",NEXT_PUBLIC_SUPABASE_URL:"https://dkzucweuzvutxmilpxbd.supabase.co",POLAR_PRODUCTION_SUPABASE_ORIGIN:"https://dkzucweuzvutxmilpxbd.supabase.co",POLAR_ACCESS_TOKEN:"fixture-no-live-token",POLAR_WEBHOOK_SECRET:"whsec_"+"a".repeat(40),POLAR_BUILDER_PRODUCT_ID:USER,BUILDMIND_POLAR_LIVE_WEBHOOK:"1",BUILDMIND_POLAR_REFUND_PROJECTION:"1",BUILDMIND_POLAR_LIVE_CHECKOUT:"1",BUILDMIND_POLAR_HOSTLESS_INGRESS_VERIFIED:"1",BUILDMIND_POLAR_LIFECYCLE_QUALIFIED:"1",PORT:"3000",POLAR_SANDBOX_ACCESS_TOKEN:"",POLAR_SANDBOX_WEBHOOK_SECRET:"",POLAR_SANDBOX_BUILDER_PRODUCT_ID:"",POLAR_SANDBOX_QA_USER_ID:"",
  PAYSTACK_PAYMENT_PAUSED:"false",PAYSTACK_PROVIDER_MODE:"live",PAYSTACK_TEST_QA_USER_ID:"",BUILDMIND_PAYSTACK_PRODUCTION_MODE:"1",BUILDMIND_PAYSTACK_PRODUCTION_APP_ORIGIN:"https://buildmind.live",PAYSTACK_PRODUCTION_SUPABASE_ORIGIN:"https://dkzucweuzvutxmilpxbd.supabase.co",BUILDMIND_PAYSTACK_LIVE_PROCESSING:"1",BUILDMIND_PAYSTACK_LIVE_CHECKOUT:"1",BUILDMIND_PAYSTACK_HOSTLESS_INGRESS_VERIFIED:"1",BUILDMIND_PAYSTACK_LIFECYCLE_QUALIFIED:"1"};
 for(const [k,v] of Object.entries(env))vi.stubEnv(k,v);
}
export function portableHostHeaders(browser=false){return {host:"buildmind.live","x-forwarded-host":"buildmind.live","x-forwarded-proto":"https",...(browser?{origin:"https://buildmind.live"}:{})};}

export const TEST_APP="https://protected-staging.invalid",TEST_DB="https://isolated-db.invalid";
export function isolatedPaystackTestEnv(){
 for(const [k,v] of Object.entries({BUILDMIND_PAYSTACK_TEST_MODE:"1",PAYSTACK_PROVIDER_MODE:"test",PAYSTACK_SECRET_KEY:"sk_test_synthetic_test_only",PAYSTACK_TEST_QA_USER_ID:USER,
  PAYSTACK_TEST_APP_ORIGIN:TEST_APP,APP_URL:TEST_APP,NEXT_PUBLIC_APP_URL:TEST_APP,PAYSTACK_TEST_SUPABASE_ORIGIN:TEST_DB,NEXT_PUBLIC_SUPABASE_URL:TEST_DB,
  BUILDMIND_PAYSTACK_PRODUCTION_MODE:"",BUILDMIND_PAYSTACK_TEST_INGRESS_VERIFIED:"1",PORT:"3000",POLAR_ACCESS_TOKEN:"",POLAR_WEBHOOK_SECRET:"",POLAR_SANDBOX_ACCESS_TOKEN:"",POLAR_SANDBOX_WEBHOOK_SECRET:"",BUILDMIND_POLAR_PRODUCTION_MODE:"",BUILDMIND_POLAR_SANDBOX_MODE:"",POLAR_SERVER:"production"}))vi.stubEnv(k,v);
}
export function testBrowserRequest(path:string,body:Row={},overrides:Record<string,string>={}){
 return new Request(TEST_APP+path,{method:"POST",headers:{host:new URL(TEST_APP).hostname,origin:TEST_APP,...overrides},body:JSON.stringify(body)});
}
