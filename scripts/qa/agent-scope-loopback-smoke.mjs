// Actual compiled API negative paths with two verified paid synthetic owners and one free owner.
import assert from "node:assert/strict";
import {setTimeout as wait} from "node:timers/promises";
import {createServerClient} from "@supabase/ssr";
const db="https://bm-agent-scope-fixture.supabase.co",app="https://fixture-agent-scope:38445";
const A="aaaaaaaa-0000-4000-8000-000000000000",B="bbbbbbbb-0000-4000-8000-000000000000",C="cccccccc-0000-4000-8000-000000000000";
const P="aaaaaaaa-1111-4111-8111-111111111111",Q="bbbbbbbb-1111-4111-8111-111111111111",M="mmmmmmmm-1111-4111-8111-111111111111",X="dddddddd-1111-4111-8111-111111111111",E="eeeeeeee-1111-4111-8111-111111111111";
let ready=false;
for(let i=0;i<60;i++){try{ready=(await fetch(app+"/ocr/worker.min.js",{signal:AbortSignal.timeout(4000)})).ok;if(ready)break;}catch{}await wait(800);}
assert.ok(ready);
async function client(email,expected){
 const cookies=new Map();const supabase=createServerClient(db,"fixture-public",{cookies:{getAll:()=>[...cookies].map(([name,value])=>({name,value})),setAll:items=>{for(const {name,value,options} of items){if(options?.maxAge===0||!value)cookies.delete(name);else cookies.set(name,value);}}}});
 const {data,error}=await supabase.auth.signInWithPassword({email,password:"fixture-password-only"});assert.equal(error,null);assert.equal(data.user.id,expected);
 assert.ok([...cookies.keys()].some(k=>k.includes("-auth-token")));return [...cookies].map(([k,v])=>k+"="+v).join("; ");
}
const a=await client("one@fixture.invalid",A),b=await client("two@fixture.invalid",B),c=await client("free@fixture.invalid",C);
async function post(cookie,projectId,expected,extra={}){
 const r=await fetch(app+"/api/agents/run",{method:"POST",headers:{"Content-Type":"application/json",Origin:app,...(cookie?{Cookie:cookie}:{})},
 body:JSON.stringify({agentType:"research",projectId,...extra}),redirect:"manual",signal:AbortSignal.timeout(45000)});
 const t=await r.text();assert.equal(r.status,expected,t.slice(0,400));assert.doesNotMatch(t,/PRIVATE_OWNER_B|PRIVATE_DB_ERROR|ACCOUNT_FALLBACK|fixture-service|fixture-password/);
 return JSON.parse(t);
}
await post(null,Q,401);await post(c,Q,403);await post(a,M,400);console.log("PASS actual unsigned, Free and malformed requests");
await post(a,Q,404,{idea:"A valid fallback idea that must not weaken scope"});await post(b,P,404);await post(a,X,404);console.log("PASS actual verified owners: reciprocal foreign and missing projects reject despite idea fallback");
await post(a,E,503);console.log("PASS underlying project read error is generic 503 before quota");
const r=await fetch(db+"/fixture/audit",{headers:{Authorization:"Bearer fixture-control-only"}}),audit=await r.json();assert.equal(r.status,200);
assert.equal(audit.password,3);assert.ok(audit.user>=5);assert.ok(audit.projectError>=1);
assert.equal(audit.contextFallback,0);assert.equal(audit.forbidden,0);assert.equal(audit.forbiddenRpc,0);assert.equal(audit.forbiddenMutation,0);
console.log("PASS no founder fallback, quota RPC, job/agent mutations or secret leakage on rejected requests",JSON.stringify(audit));
