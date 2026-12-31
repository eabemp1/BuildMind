// Real local Supabase Auth and actual app routes; no merchant calls.
import assert from "node:assert/strict";
import { randomBytes,randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import { FIXTURE_MARKER } from "./ghana-local-schema.mjs";

function requireLoopback(raw,label){
 const u=new URL(raw??"");
 if(u.protocol!=="http:"||u.hostname!=="127.0.0.1"||!u.port||
     u.username||u.password||u.pathname!=="/"||u.search||u.hash)throw Error(label+" must be exact 127.0.0.1 http origin");
 return u.origin;
}
const check=(condition,label)=>{if(!condition)throw Error("QA check: "+label);};
const success=(r,label)=>{check(!r.error,label+" failed");return r.data;};
function assertNoMerchantEnv(e){
 for(const k of Object.keys(e)){
  if(/(?:PAYSTACK|POLAR|GROQ|OPENAI|OPENROUTER|RESEND|ANTHROPIC|CEREBRAS|TAVILY).*(?:KEY|TOKEN|SECRET|PRODUCTION_MODE|LIVE_CHECKOUT|MOMO_CHECKOUT)/i.test(k)&&e[k])
   throw Error("Non-fixture provider environment rejected");
 }
}
async function run(){
 check(process.env.BM_QA_ALLOW_LOCAL_AUTH===FIXTURE_MARKER,"Explicit disposable Auth smoke acknowledgement required");
 assertNoMerchantEnv(process.env);
 const db=requireLoopback(process.env.BM_QA_SUPABASE_URL,"Supabase");
 const app=requireLoopback(process.env.BM_QA_APP_URL,"App");
 check(db!==app,"App and Auth endpoints must differ");
 const anon=process.env.BM_QA_LOCAL_ANON_KEY,service=process.env.BM_QA_LOCAL_SERVICE_ROLE_KEY;
 check(anon&&service&&anon!==service,"Separate actual local anon and service role material required");
 const admin=createClient(db,service,{auth:{persistSession:false,autoRefreshToken:false}});
 const marker=success(await admin.from("__buildmind_ghana_qa_fixture").select("fixture").eq("id",1).single(),"Fresh fixture marker");
 check(marker?.fixture===FIXTURE_MARKER,"Wrong database fixture marker");
 const actual=success(await admin.auth.admin.listUsers({page:1,perPage:2}),"Local Auth inventory");
 check(actual?.users?.length===0,"Auth database is not a fresh synthetic fixture");
 const ledgers=["paystack_checkout_commitments","paystack_paid_receipts","paystack_momo_commitments","paystack_momo_receipts","paystack_momo_adjustments"];
 async function emptyLedger(){
  for(const name of ledgers){
   const r=await admin.from(name).select("*",{count:"exact",head:true});
   check(!r.error&&r.count===0,name+" must remain empty");
  }
 }
 await emptyLedger();
 async function request(path,method="GET",body,jar){
  const headers={"content-type":"application/json",origin:app};
  if(jar)headers.cookie=[...jar].map(([name,value])=>name+"="+value).join("; ");
  const r=await fetch(app+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),redirect:"manual",signal:AbortSignal.timeout(15000)});
  return r;
 }
 // Missing signing secret is an actual application-route preflight. If any
 // payment config is present, refuse before creating or using an Auth user.
 const missing=await request("/api/billing/paystack/webhook","POST",{});
 check(missing.status===500&&/signing is not configured/i.test((await missing.json()).error??""),"Merchant signing configuration must be absent");
 const paused=await request("/api/billing/paystack/verify","POST",{reference:"fixture"});
 check(paused.status===503&&/paused/i.test((await paused.json()).error??""),"Actual app verification must be paused");
 const unauth=await request("/api/billing/status");
 check((await unauth.json()).authenticated===false,"Anonymous route must remain unauthenticated");

 let id;
 try{
  const email="bm-qa-"+randomUUID()+"@example.invalid";
  const password=randomBytes(32).toString("base64url")+"Aa1!";
  const made=success(await admin.auth.admin.createUser({email,password,email_confirm:true}),"Disposable real Auth account");
  id=made?.user?.id;check(id&&made.user.email_confirmed_at,"Local QA account must be confirmed");
  // The only canonical row is explicitly free; spent trial cannot mask a
  // shadow receipt as Builder access. No provider identifiers or real records.
  success(await admin.from("founder_context").insert({user_id:id,trial_started_at:"2000-01-01T00:00:00Z",trial_ends_at:"2000-01-01T00:00:00Z",trial_expired:true}),"Disposable spent trial fixture");
  success(await admin.from("subscriptions").insert({user_id:id,plan:"free",status:"free"}),"Disposable free subscription fixture");
  const jar=new Map();
  const owner=createServerClient(db,anon,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:(xs)=>{for(const {name,value,options} of xs){if(options?.maxAge===0)jar.delete(name);else jar.set(name,value);}}}});
  const signed=success(await owner.auth.signInWithPassword({email,password}),"Real local Auth sign-in");
  check(signed?.user?.id===id&&jar.size>0,"Real SSR session cookies required");
  const user=success(await owner.auth.getUser(),"Actual local Auth user lookup");
  check(user?.user?.id===id,"SSR Auth identity mismatch");
  const own=success(await owner.from("subscriptions").select("user_id,plan,status").eq("user_id",id).single(),"Authenticated REST own row");
  check(own?.user_id===id&&own.plan==="free"&&own.status==="free","Free owner row mismatch");
  const deny=await owner.from("paystack_momo_receipts").select("reference");
  check(Boolean(deny.error),"Private receipt table exposed to client");
  const blockedRpc=await owner.rpc("rate_limit_check_and_increment",{p_key:"qa-unauthorized:"+randomUUID(),p_window_sec:60,p_limit:2});
  check(Boolean(blockedRpc.error),"Authenticated limiter RPC unexpectedly callable");
  const limiterKey="qa-local-smoke:"+randomUUID();
  for(const expected of [1,2,-1]){
   const r=success(await admin.rpc("rate_limit_check_and_increment",{p_key:limiterKey,p_window_sec:3600,p_limit:2}),"Actual REST service limiter");
   check(r===expected,"Persistent limiter result mismatch");
  }
  console.log("PASS real local Auth SSR session, REST RLS and service-only limiter");
  const status=await request("/api/billing/status","GET",undefined,jar),data=await status.json();
  check(status.status===200&&data.authenticated===true&&data.basePlan==="free"&&data.plan==="free"&&data.trial?.expired===true&&data.billingProvider===null&&data.paymentOptions?.mobileMoney===false,"Authenticated app plan/fixture state failed");
  const upgrade=await request("/upgrade","GET",undefined,jar);
  check(upgrade.status===200&&/text\/html/.test(upgrade.headers.get("content-type")??""),"Actual authenticated upgrade route not available");
  for(const body of [{country:"GH",plan:"builder"},{country:"GH",plan:"builder",payment_method:"mobile_money"}]){
   const response=await request("/api/billing/checkout","POST",body,jar),data=await response.json();
   check(response.status===503&&!data.url,"Paused Ghana checkout must return no payable URL");
  }
  const after=await request("/api/billing/paystack/verify","POST",{reference:"fixture"},jar);
  check(after.status===503,"Authenticated callback remains held");
  await emptyLedger();
  console.log("PASS actual authenticated /upgrade + status/card/MoMo/verify default-off; no provider ledger rows");
 }finally{
  if(id){success(await admin.auth.admin.deleteUser(id),"Delete only created synthetic QA owner");}
 }
 const remaining=success(await admin.auth.admin.listUsers({page:1,perPage:2}),"Local Auth cleanup");
 check(remaining?.users?.length===0,"Synthetic Auth cleanup not confirmed");
 await emptyLedger();
 console.log("PASS synthetic Auth owner removed; no real provider or payment evidence claimed");
}
run().catch(e=>{console.error(e.message?.startsWith("QA check: ")?e.message:"Local Auth smoke failed; not qualified (inspect only sanitized local status/fixture evidence)");process.exitCode=1;});
