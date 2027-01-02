// Credential-free local native Auth, exact paused Next build and signed ping.
// No actual cloud tunnel is attached to this app; no merchant runner imported.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {spawnSync} from "node:child_process";
import {request} from "node:http";
import {randomBytes} from "node:crypto";
import {setTimeout as delay} from "node:timers/promises";
import path from "node:path";
import {createClient} from "@supabase/supabase-js";
import {createServerClient} from "@supabase/ssr";
import {validateLocalStack,createFreshOwner,buildEnvironment} from "./ghana-provider-fixture-binding.mjs";
import {FIXTURE_MARKER} from "./ghana-local-schema.mjs";
import {loopbackLifecycle} from "./ghana-runtime-lifecycle.mjs";
import {assertInfraJob,fixtureEnv,signedPing} from "./ghana-infra-preflight.mjs";
import {WEBHOOK} from "./ghana-provider-preflight.mjs";

const p=path.resolve(process.argv[2]??""),bin=process.argv[3],port=3017,origin="https://qa-local-build.trycloudflare.com";
let owner,phase="job-scope",success=false,cleanup=false;const milestones=[];
const app="http://127.0.0.1:"+port,lifecycle=loopbackLifecycle({port,ready:async()=>{try{return (await fetch(app+"/api/billing/status",{signal:AbortSignal.timeout(1000)})).status===200}catch{return false}}});
function step(n){phase=n;milestones.push(n)}
async function local(route,method="GET",body="",signature,auth=true){
 const host=new URL(origin).host,headers={host,"x-forwarded-host":host,"x-forwarded-proto":"https",origin,"content-type":"application/json","content-length":Buffer.byteLength(body)};
 if(signature)headers["paystack-signature"]=signature;
 if(auth)headers.cookie=owner.cookies().map(c=>c.name+"="+c.value).join("; ");
 return new Promise((resolve,reject)=>{const r=request({hostname:"127.0.0.1",port,path:route,method,headers,timeout:15000},res=>{let size=0;const pieces=[];res.on("data",b=>{size+=b.length;if(size>262144){r.destroy();return}pieces.push(b)});res.on("end",()=>{try{resolve({status:res.statusCode,body:JSON.parse(Buffer.concat(pieces).toString())})}catch{reject(Error("response-shape"))}});res.on("error",reject)});r.on("error",reject);r.on("timeout",()=>r.destroy());r.end(body)});
}
try{
 assertInfraJob(process.env);assert.ok(p.startsWith(process.env.RUNNER_TEMP+"/ghana-infra-"));assert.ok(bin.startsWith("/"));
 phase="native-stack";const config=JSON.parse(readFileSync(path.join(p,"start.json"),"utf8"));
 const sockets=spawnSync("ss",["-H","-ltn"],{encoding:"utf8"});assert.equal(sockets.status,0);
 const stack=validateLocalStack(config,sockets.stdout.split("\n").map(l=>l.trim().split(/\s+/)[3]).filter(Boolean));const db=new URL(config.env.DB_URL);
 const env=fixtureEnv(),bare={PATH:process.env.PATH,HOME:path.join(p,"home"),CI:"1",NODE_ENV:"production"};
 const pg={...bare,BM_QA_ALLOW_LOCAL_SCHEMA:FIXTURE_MARKER,BM_QA_PSQL:bin,PGHOST:"127.0.0.1",PGPORT:db.port,PGDATABASE:"postgres",PGUSER:"postgres",PGPASSWORD:decodeURIComponent(db.password)};
 step("native-stack");phase="native-schema";
 assert.equal(spawnSync(process.execPath,["scripts/qa/ghana-local-schema.mjs","--apply"],{env:pg,stdio:"ignore",timeout:180000}).status,0);
 step("native-schema");phase="native-rest";
 const admin=createClient(stack.api,stack.service,{auth:{persistSession:false,autoRefreshToken:false}});
 assert.equal(spawnSync(bin,["-X","--set=ON_ERROR_STOP=1","-q","-c","NOTIFY pgrst, 'reload schema';"],{env:pg,stdio:"ignore",timeout:10000}).status,0);
 let ready=false;for(let i=0;i<30;i++){const r=await admin.from("__buildmind_ghana_qa_fixture").select("fixture").eq("id",1).maybeSingle();if(!r.error&&r.data?.fixture===FIXTURE_MARKER){ready=true;break}if(!r.error&&r.data)throw Error("fixture-wrong-marker");await delay(1000)}
 assert.ok(ready);step("native-rest");phase="native-auth";
 owner=await createFreshOwner({stack,makeAdmin:(u,k)=>createClient(u,k,{auth:{persistSession:false,autoRefreshToken:false}}),makeOwner:(u,k,o)=>createServerClient(u,k,o)});
 step("native-auth");phase="build";
 const b=buildEnvironment({env,stack,origin,port,home:bare.HOME,path:bare.PATH});
 assert.equal(b.PAYSTACK_PAYMENT_PAUSED,"true");assert.ok(!b.PAYSTACK_SECRET_KEY&&!b.POLAR_ACCESS_TOKEN);
 assert.equal(spawnSync(process.execPath,["node_modules/next/dist/bin/next","build"],{env:b,stdio:"ignore",timeout:420000}).status,0);
 step("build");phase="paused-runtime";
 const runtime={...b,PAYSTACK_WEBHOOK_SIGNING_SECRET:env.PAYSTACK_WEBHOOK_SIGNING_SECRET};
 // Strict local-only runtime egress; no Paystack/Polar transport even with fake values.
 await lifecycle.start(process.execPath,["--require","./scripts/qa/ghana-infra-egress.cjs","node_modules/next/dist/bin/next","start","-H","127.0.0.1","-p",String(port)],runtime);
 step("paused-runtime");phase="authenticated-status";
 const r=await local("/api/billing/status");assert.equal(r.status,200);assert.equal(r.body.authenticated,true);assert.equal(r.body.plan,"free");assert.equal(r.body.basePlan,"free");
 step("authenticated-status");phase="local-signed-ping";
 const ping=signedPing(randomBytes(24).toString("hex"),env.PAYSTACK_WEBHOOK_SIGNING_SECRET);
 const invalid=await local(WEBHOOK,"POST",ping.body,undefined,false);assert.equal(invalid.status,401);
 const valid=await local(WEBHOOK,"POST",ping.body,ping.signature,false);assert.equal(valid.status,200);assert.equal(valid.body.ignored,"ping");
 step("local-signed-ping");phase="empty-ledgers";
 for(const table of ["paystack_checkout_commitments","paystack_paid_receipts","paystack_momo_commitments","paystack_momo_receipts","paystack_momo_adjustments"]){const q=await admin.from(table).select("*",{count:"exact",head:true});assert.ok(!q.error&&q.count===0)}
 step("empty-ledgers");success=true;
}catch{/* closed vocabulary: no identities/secrets/URLs/logs */}
finally{try{await lifecycle.stop();if(owner)await owner.cleanup();cleanup=true}catch{cleanup=false}}
console.log(JSON.stringify({success:success&&cleanup,phase:success?"complete":phase,milestones,cleanup}));
if(!success||!cleanup)process.exitCode=1;
