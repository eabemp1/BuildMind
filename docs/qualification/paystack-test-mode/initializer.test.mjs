const PAYSTACK_STAGE = "https://staging.paystack-qa.invalid";
const PAYSTACK_QA_PLAN = "FIXTURE_PLAN";
const PAYSTACK_QA_AMOUNT = 200;
const PAYSTACK_QA_INTERVAL = "hourly";
const API = "https://provider.paystack-qa.invalid";
const BASE = "/fixture/internal/";
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const isQaRef=r=>r.startsWith("bm-qa-paystack-")&&uuid.test(r.slice(15));
const reply = (status,body={ok:false})=>Response.json(body,{status,headers:{"Cache-Control":"no-store"}});
function makePaystackQa(env,deps) {
  const host=env.VERCEL_URL,origin="https://"+host,key=env.FIXTURE_TEST_MARKER,
        userId=env.PAYSTACK_QA_USER_ID,email=env.PAYSTACK_QA_EMAIL?.trim().toLowerCase();
  const edgeInit=env.PAYSTACK_QA_EDGE_INIT==='1'&&origin===PAYSTACK_STAGE;
  const enabled=env.VERCEL_ENV==="preview"&&env.PAYSTACK_QA_ENABLED==="1"&&
    env.NEXT_PUBLIC_SUPABASE_URL===PAYSTACK_STAGE&&edgeInit&&
    env.PAYSTACK_QA_ORIGIN===origin&&!env.FIXTURE_UNSCOPED_MARKER&&!env.FIXTURE_WEBHOOK_MARKER&&
    key==="fixture-test-marker"&&uuid.test(userId??"")&&
    Boolean(email&&/^[^\s@]+@[^\s@]+$/.test(email));
  async function provider(path,body) {
    if (deps.fetch === globalThis.fetch) throw new Error('test doubles only');
    const res=await deps.fetch(API+path,{method:body?"POST":"GET",redirect:"error",signal:AbortSignal.timeout(7000),
      headers:{...(body?{"Content-Type":"application/json"}:{})},...(body?{body:JSON.stringify(body)}:{})});
    if(!res.ok)throw new Error("provider_request_failed");
    const json=await res.json();
    if(json.status!==true||!json.data)throw new Error("provider_payload_failed");
    return json.data;
  }
  function goodPlan(p,requireDomain) {
    return p?.plan_code===PAYSTACK_QA_PLAN&&p.currency==="GHS"&&p.amount===PAYSTACK_QA_AMOUNT&&p.interval===PAYSTACK_QA_INTERVAL&&
      (requireDomain?p.domain==="test":p.domain==null||p.domain==="test")&&
      (!edgeInit||!requireDomain||(p.invoice_limit===3&&(p.status==null||p.status==="active")));
  }
  return async request=>{
    if(!enabled||!Number.isFinite(Date.parse(env.PAYSTACK_QA_EXPIRES_AT??""))||Date.parse(env.PAYSTACK_QA_EXPIRES_AT)<=deps.now()||Date.parse(env.PAYSTACK_QA_EXPIRES_AT)>deps.now()+24*60*60_000)return reply(503);
    const url=new URL(request.url);
    if(url.origin!==origin||url.hash||url.username||url.password)return reply(404);
    if(url.pathname!==BASE+"checkout")return reply(404);
    if(request.method!=="POST")return reply(405);
    if(url.search)return reply(400);
    try {
      if(!goodPlan(await provider("/fixture/plan/"+PAYSTACK_QA_PLAN),true))return reply(422);
      const ref=deps.mintRef();
      if(!isQaRef(ref))return reply(503);
      if(edgeInit&&(await deps.reserve(userId,ref))!==true)return reply(503);
      const metadata={user_id:userId,paystack_qa_plan:PAYSTACK_QA_PLAN};
      const out=await provider("/fixture/provider-initialize",{email,amount:edgeInit?String(PAYSTACK_QA_AMOUNT):PAYSTACK_QA_AMOUNT,currency:"GHS",plan:PAYSTACK_QA_PLAN,
         reference:ref,callback_url:edgeInit?PAYSTACK_STAGE+"/fixture/return":origin+"/fixture/return",
         metadata:edgeInit?JSON.stringify(metadata):metadata,
         ...(edgeInit?{invoice_limit:3,channels:["card"]}:{})});
      let checkout;try{checkout=new URL(out.authorization_url);}catch{return reply(502);}
      if(out.reference!==ref||checkout.origin!=="https://checkout.paystack-qa.invalid"||checkout.username||checkout.password)return reply(502);
      return reply(200,{ok:true,url:checkout.toString()});
    }catch{return reply(503);}
  };
}
const STAGE_INIT_PATH="/fixture/initialize";
const STAGE_RETURN_PATH="/fixture/return";
const admittedUser="00000000-0000-4000-8000-000000000011";
function makePaystackStageInitializer(env,deps) {
  const ref=env.PAYSTACK_QA_CHECKOUT_REFERENCE??"";
  const cfg=Object.freeze({...env,
    VERCEL_ENV:"preview", VERCEL_URL:new URL(PAYSTACK_STAGE).hostname,
    NEXT_PUBLIC_SUPABASE_URL:env.SUPABASE_URL,
    PAYSTACK_QA_EDGE_INIT:"1",PAYSTACK_QA_ORIGIN:PAYSTACK_STAGE,
    PAYSTACK_QA_ENABLED:env.PAYSTACK_QA_INITIALIZER_ENABLED,
  });
  const run=makePaystackQa(cfg,{
    fetch:deps.fetch, mintRef:()=>ref, now:deps.now, reserve:deps.reserve,
  });
  return async req=>{
    const u=new URL(req.url),expires=Date.parse(env.PAYSTACK_QA_EXPIRES_AT??"");
    if(env.SUPABASE_URL!==PAYSTACK_STAGE||env.PAYSTACK_QA_USER_ID!==admittedUser||
       env.PAYSTACK_QA_INITIALIZER_ENABLED!=="1"||
       env.FIXTURE_TEST_MARKER!=="fixture-test-marker"||
       env.FIXTURE_UNSCOPED_MARKER||env.FIXTURE_WEBHOOK_MARKER||
       !isQaRef(ref)||!Number.isFinite(expires)||expires<=deps.now()||expires>deps.now()+3*60*60_000)
      return reply(503);
    if(u.origin!==PAYSTACK_STAGE||u.pathname!==STAGE_INIT_PATH||u.search||u.hash||u.username||u.password)return reply(404);
    if(req.method!=="POST")return reply(405);
    if(req.body)return reply(400);
    const bearer=/^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec(req.headers.get("Authorization")??"");
    if(!bearer||bearer[1].length>8192)return reply(401);
    try{
      const actor=await deps.actor(bearer[1]);
      if(actor?.id!==admittedUser||actor.email?.trim().toLowerCase()!==env.PAYSTACK_QA_EMAIL?.trim().toLowerCase())return reply(401);
      if(!(await deps.preflight(admittedUser)))return reply(503);
      return run(new Request(PAYSTACK_STAGE+BASE+"checkout",{method:"POST"}));
    }catch{return reply(503);}
  };
}
async function stagePaystackReturn(req,nativeUrl) {
  const u=new URL(req.url);
  if(nativeUrl!==PAYSTACK_STAGE||u.origin!==PAYSTACK_STAGE||u.pathname!==STAGE_RETURN_PATH)return new Response(null,{status:404});
  if(req.method!=="GET")return new Response(null,{status:405});
  return new Response("Returned from Paystack test checkout. This page does not confirm payment. Check the isolated staging receipt.",{status:200,
    headers:{"Content-Type":"text/plain; charset=utf-8","Cache-Control":"no-store","Referrer-Policy":"no-referrer",
      "Content-Security-Policy":"default-src 'none'; frame-ancestors 'none'","X-Content-Type-Options":"nosniff"}});
}

const assert=(await import("node:assert/strict")).default; const {test}=await import("node:test");
const stage="https://staging.paystack-qa.invalid",url=stage+"/fixture/initialize",id="00000000-0000-4000-8000-000000000011",email="paystack-fixture@example.invalid",ref="bm-qa-paystack-00000000-0000-4000-8000-000000000012",plan="FIXTURE_PLAN",now=Date.parse("2026-12-19T13:00:00.000Z"),token="fixture.token.mock",secret="fixture-test-marker";
const env={SUPABASE_URL:stage,PAYSTACK_QA_INITIALIZER_ENABLED:"1",FIXTURE_TEST_MARKER:secret,PAYSTACK_QA_USER_ID:id,PAYSTACK_QA_EMAIL:email,PAYSTACK_QA_CHECKOUT_REFERENCE:ref,PAYSTACK_QA_EXPIRES_AT:"2026-12-19T16:00:00.000Z"};
const providerPlan={domain:"test",plan_code:plan,status:"active",amount:200,currency:"GHS",interval:"hourly",invoice_limit:3};
function setup(o={}){
 const calls=[];const h=makePaystackStageInitializer({...env,...o.env},{
    now:()=>now, actor:async supplied=>{calls.push("auth");assert.equal(supplied,token);return o.actor??{id,email};},
    reserve:async (uid,pinnedRef)=>uid===id&&pinnedRef===ref,
    preflight:async (uid)=>{calls.push("db");assert.equal(uid,id);return o.db??true;}, 
    fetch:async (href, options)=>{const p=new URL(href); calls.push(options.method+" "+p.pathname); assert.equal(p.origin,"https://provider.paystack-qa.invalid");assert.equal(options.redirect,"error");assert.equal(options.headers.Authorization,undefined);
      if(p.pathname==="/fixture/plan/"+plan)return Response.json({status:true,data:{...providerPlan,...o.plan}});
      const b=JSON.parse(options.body);assert.equal(b.plan,plan);assert.equal(b.currency,"GHS");assert.equal(b.invoice_limit,3);assert.equal(b.reference,ref);assert.equal(b.amount,"200");assert.equal(b.email,email);
      assert.equal(b.callback_url,stage+"/fixture/return");assert.equal(b.channels.join(","),"card");
      assert.deepEqual(JSON.parse(b.metadata),{user_id:id,paystack_qa_plan:plan});
      return Response.json({status:true,data:{reference:o.ref??ref,authorization_url:o.checkout??"https://checkout.paystack-qa.invalid/synthetic-ref"}});
    }
 });
 return {h,calls};
}
const req=(u=url,method="POST",auth="Bearer "+token,body)=>new Request(u,{method,headers:auth?{Authorization:auth}:{},body});
test("exact authenticated staging fixture initializes one capped GHS checkout",async()=>{const x=setup();const r=await x.h(req());assert.equal(r.status,200);assert.equal((await r.json()).url,"https://checkout.paystack-qa.invalid/synthetic-ref");assert.deepEqual(x.calls,["auth","db","GET /fixture/plan/"+plan,"POST /fixture/provider-initialize"]);});
for(const [name,options,request,expected,count] of [
 ["disabled",{env:{PAYSTACK_QA_INITIALIZER_ENABLED:"0"}},req(),503,0],
 ["non-test fixture marker",{env:{FIXTURE_TEST_MARKER:"fixture-live-marker"}},req(),503,0],
 ["unscoped fixture marker",{env:{FIXTURE_UNSCOPED_MARKER:"unused"}},req(),503,0],
 ["wrong stage",{env:{SUPABASE_URL:"https://production.invalid"}},req(),503,0],
 ["expired",{env:{PAYSTACK_QA_EXPIRES_AT:"2026-12-19T12:00:00Z"}},req(),503,0],
 ["caller reference bypass",{},req(url+"?reference=external"),404,0],
 ["request body edit bypass",{},req(url,"POST",undefined,"{}"),400,0],
 ["public GET",{},req(url,"GET"),405,0],
 ["anonymous",{},req(url,"POST",""),401,0],
 ["wrong authenticated account",{actor:{id:"other",email}},req(),401,1],
 ["wrong authenticated email",{actor:{id,email:"other@test.invalid"}},req(),401,1],
 ["DB not ready",{db:false},req(),503,2],
 ["live provider plan",{plan:{domain:"live"}},req(),422,3],
 ["unbounded invoices",{plan:{invoice_limit:0}},req(),422,3],
 ["different currency",{plan:{currency:"USD"}},req(),422,3],
 ["different cadence",{plan:{interval:"daily"}},req(),422,3],
 ["provider mismatched reference",{ref:"wrong"},req(),502,4],
 ["untrusted redirect",{checkout:"https://untrusted.invalid/fake"},req(),502,4],
])test(name+" rejects without sending unauthorized checkout output",async()=>{const x=setup(options);assert.equal((await x.h(request)).status,expected);assert.equal(x.calls.length,count);});
test("static callback doesn't reflect query, set cookies, redirect, or access credentials",async()=>{
 const r=await stagePaystackReturn(new Request(stage+"/fixture/return?reference=PRIVATE-REFERENCE&trxref=PRIVATE-REFERENCE"),stage);
 assert.equal(r.status,200);assert.equal(r.headers.get("set-cookie"),null);assert.equal(r.headers.get("location"),null);assert.equal(r.headers.get("cache-control"),"no-store");assert.equal((await r.text()).includes("PRIVATE-REFERENCE"),false);
 assert.equal((await stagePaystackReturn(new Request(stage+"/fixture/return"),"https://wrong.invalid")).status,404);
});

{

const {test}=await import("node:test"); const assert=(await import("node:assert/strict")).default;
const stage="https://staging.paystack-qa.invalid", user="00000000-0000-4000-8000-000000000011", ref="bm-qa-paystack-00000000-0000-4000-8000-000000000012", email="fixture@example.invalid",now=Date.parse("2026-12-21T08:00:00Z");
function setup({claim, initResponse, planGood=true}={}) {
 let posts=0,claims=0,held=false,checks=0;const cfg={SUPABASE_URL:stage,PAYSTACK_QA_USER_ID:user,PAYSTACK_QA_EMAIL:email,PAYSTACK_QA_CHECKOUT_REFERENCE:ref,PAYSTACK_QA_INITIALIZER_ENABLED:"1",FIXTURE_TEST_MARKER:"fixture-test-marker",PAYSTACK_QA_EXPIRES_AT:"2026-12-21T10:00:00Z"};
 const build=()=>makePaystackStageInitializer(cfg,{now:()=>now,actor:async()=>({id:user,email}), preflight:async()=>{checks++;return true;},reserve:async(u,r)=>{assert.equal(u,user);assert.equal(r,ref);claims++;return claim?claim():held?false:(held=true);},fetch:async path=>{if(path.includes("/fixture/plan/"))return Response.json({status:true,data:{domain:planGood?"test":"live",plan_code:"FIXTURE_PLAN",currency:"GHS",amount:200,interval:"hourly",invoice_limit:3}}); posts++; if(initResponse==="error")throw Error("timeout");return Response.json({status:true,data:{reference:ref,authorization_url:"https://checkout.paystack-qa.invalid/fixture"}});}});
 const request=()=>new Request(stage+"/fixture/initialize",{method:"POST",headers:{Authorization:"Bearer aaa.bbb.ccc"}});
 return {build,request,get posts(){return posts;},get claims(){return claims;},get checks(){return checks;}};
}
test("two independent invocations share one durable claim and send only one POST",async()=>{const x=setup();const rr=await Promise.all([x.build()(x.request()),x.build()(x.request())]);assert.deepEqual(rr.map(r=>r.status).sort(),[200,503]);assert.equal(x.posts,1);assert.equal(x.claims,2);});
test("a timed-out initialization never automatically replays the POST",async()=>{const x=setup({initResponse:"error"});assert.equal((await x.build()(x.request())).status,503);assert.equal((await x.build()(x.request())).status,503);assert.equal(x.posts,1);});
test("false or missing reservation blocks the provider write",async()=>{const x=setup({claim:()=>null});assert.equal((await x.build()(x.request())).status,503);assert.equal(x.posts,0);});
test("a failed reservation is not treated as available",async()=>{const x=setup({claim:()=>{throw Error("fixture");}});assert.equal((await x.build()(x.request())).status,503);assert.equal(x.posts,0);});
test("invalid plan never consumes one attempt",async()=>{const x=setup({planGood:false});assert.equal((await x.build()(x.request())).status,422);assert.equal(x.posts,0);assert.equal(x.claims,0);});

}