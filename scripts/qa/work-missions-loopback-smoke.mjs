// QA ONLY. Real compiled API handlers + real Supabase SSR cookie creation over
// synthetic signed Auth, strict adapter and actual disposable PostgreSQL.
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {setTimeout as wait} from "node:timers/promises";
import {createServerClient} from "@supabase/ssr";
const app="https://fixture-mission:38445",db="https://bm-mission-auth-20270101.supabase.co";
const U="aaaaaaaa-0000-4000-8000-000000000000",V="bbbbbbbb-0000-4000-8000-000000000000",P="aaaaaaaa-1111-4111-8111-111111111111",Q="bbbbbbbb-1111-4111-8111-111111111111",R="aaaaaaaa-2222-4222-8222-222222222222";
const cron=process.env.FIXTURE_CRON;
assert.ok(cron?.length>=32);
let ready=false;
for(let n=0;n<60;n++){
 try{ready=(await fetch(app+"/ocr/worker.min.js",{signal:AbortSignal.timeout(4000)})).ok;if(ready)break;}catch{}
 await wait(800);
}
assert.ok(ready,"compiled app not ready");
const control=async(path,body)=>{
 const r=await fetch(db+"/fixture/"+path,{method:body?"POST":"GET",headers:{Authorization:"Bearer fixture-control-only","Content-Type":"application/json"},...(body?{body:JSON.stringify(body)}:{})});
 assert.equal(r.status,200,path);return r.json();
};
const before=await control("audit");
const client=async(email,expected)=>{
 const cookies=new Map();
 const supabase=createServerClient(db,"fixture-public",{cookies:{
  getAll:()=>[...cookies].map(([name,value])=>({name,value})),
  setAll:items=>{for(const {name,value,options} of items){if(options?.maxAge===0||!value)cookies.delete(name);else cookies.set(name,value);}}
 }});
 const {data,error}=await supabase.auth.signInWithPassword({email,password:"synthetic-password-only"});
 assert.equal(error,null,"synthetic password grant");assert.equal(data.user.id,expected);
 assert.ok([...cookies.keys()].some(k=>k.includes("-auth-token")),"real SSR SDK cookie not set");
 return [...cookies].map(([name,value])=>name+"="+value).join("; ");
};
const ca=await client("a@fixture.invalid",U),cb=await client("b@fixture.invalid",V);
const responses=[];
async function request(path,method,cookie,data,expected,origin=app){
 const r=await fetch(app+path,{method,headers:{"Content-Type":"application/json",Origin:origin,...(cookie?{Cookie:cookie}:{})},
   ...(data?{body:JSON.stringify(data)}:{}),redirect:"manual",signal:AbortSignal.timeout(30000)});
 const t=await r.text();assert.equal(r.status,expected,path+" "+method+" "+t.slice(0,500));
 if(expected!==405)assert.equal(r.headers.get("cache-control"),"private, no-store");
 if(t.startsWith("{")||t.startsWith("[")){responses.push(t);return JSON.parse(t);}return null;
}
const route="/api/work/missions",worker="/api/cron/work-missions";
const rq={goal:"first_customers",channel:"linkedin",testOnly:true,maxSpendMicros:0,consent:true};
const start=(cookie,project,op=randomUUID(),expected=201,requestBody=rq)=>request(route,"POST",cookie,{action:"start",projectId:project,operationId:op,request:requestBody},expected);
const status=async(cookie,project,id,expected=200)=>{
 const r=await request(route+"?projectId="+project+"&missionId="+id,"GET",cookie,undefined,expected);
 return expected===200?r.missions[0]:null;
};
const action=(cookie,project,mission,action,operationId=randomUUID(),expected=200)=>request(route,"POST",cookie,{action,projectId:project,missionId:mission.id,operationId,revision:mission.revision},expected);
async function tick(expected=200){
 const r=await fetch(app+worker,{method:"POST",headers:{Authorization:"Bearer "+cron,"Content-Type":"application/json"},body:"{}",redirect:"manual",signal:AbortSignal.timeout(40000)});
 const t=await r.text();assert.equal(r.status,expected,t.slice(0,500));assert.equal(r.headers.get("cache-control"),"private, no-store");
 responses.push(t);return JSON.parse(t);
}
await request(route+"?projectId="+P,"GET",null,undefined,404);
await start(ca,Q,randomUUID(),404);
await start(cb,P,randomUUID(),404);
await request(route,"POST",ca,{action:"start",projectId:P,operationId:randomUUID(),request:rq},403,"https://foreign.invalid");
await start(ca,P,randomUUID(),400,{...rq,maxSpendMicros:1});
await start(ca,P,randomUUID(),400,{...rq,goal:"prepare_raise"});
const unauth=await fetch(app+worker,{method:"POST",headers:{Authorization:"Bearer bad"},body:"{}"});assert.equal(unauth.status,401);
console.log("PASS actual verified synthetic auth, unauthorized/mismatched principal, origin, budget and capability refusals");
const op=randomUUID();
const [a,b]=await Promise.all([start(ca,P,op),start(cb,Q)]);
assert.notEqual(a.mission.id,b.mission.id);
assert.equal((await start(ca,P,op,200)).result,"replayed");
await start(ca,R,randomUUID(),409);
await status(cb,Q,a.mission.id,404);
await status(ca,P,b.mission.id,404);
assert.equal((await status(ca,P,a.mission.id)).state,"queued");
assert.equal((await status(cb,Q,b.mission.id)).state,"queued");
console.log("PASS actual owner-scoped start/status, same operation replay, conflict, no cross-owner mission reads");
assert.equal((await tick()).result,"saved");
assert.equal((await tick()).result,"saved");
assert.equal((await tick()).result,"idle");
const ar=await status(ca,P,a.mission.id),br=await status(cb,Q,b.mission.id);
assert.equal(ar.state,"ready_for_review");assert.equal(br.state,"ready_for_review");
assert.equal(ar.artifact.goal,"first_customers");assert.equal(ar.artifact.testOnly,true);assert.equal(ar.artifact.maxSpendMicros,0);
assert.deepEqual(ar.artifact.candidates.map(x=>x.name).sort(),["ALPHA_ONLY_BUSINESS","ALPHA_ONLY_CONTACT"]);
assert.deepEqual(br.artifact.candidates.map(x=>x.name),["BETA_ONLY_CONTACT"]);
assert.equal(ar.artifact.candidates.find(x=>x.name==="ALPHA_ONLY_CONTACT").sourceUrl,"https://alpha.invalid/person");
assert.ok(!JSON.stringify(ar).includes("BETA_ONLY_CONTACT"));assert.ok(!JSON.stringify(br).includes("ALPHA_ONLY"));
assert.equal((await action(ca,P,ar,"review")).mission.state,"reviewed");
assert.equal((await action(cb,Q,br,"review")).mission.state,"reviewed");
console.log("PASS enabled compiled worker produces one native packet each, exact sourced owner/project content, no synthetic evidence inflation");
const c=(await start(ca,P)).mission;
await control("fail-source",{enabled:true});
assert.equal((await tick(503)).result,"unavailable");
await control("fail-source",{enabled:false});
const c1=await status(ca,P,c.id);assert.equal(c1.state,"running");assert.equal(c1.attempts,1);assert.equal(c1.artifact,null);
assert.equal((await control("expire-lease",{id:c.id,userId:U})).changed,1);
assert.equal((await tick()).result,"saved");
const c2=await status(ca,P,c.id);assert.equal(c2.state,"ready_for_review");assert.equal(c2.attempts,2);assert.ok(c2.revision>c1.revision);assert.equal(c2.artifact.candidates.length,2);
assert.equal((await action(ca,P,c2,"review")).mission.state,"reviewed");
console.log("PASS actual compiled worker interrupted source read, later fenced reclaim, one prepared packet (no duplicate mission)");
const d=(await start(cb,Q)).mission;
await control("fail-source",{enabled:true});assert.equal((await tick(503)).result,"unavailable");await control("fail-source",{enabled:false});
const d1=await status(cb,Q,d.id);assert.equal(d1.state,"running");
const cancelOp=randomUUID(),cancelled=await action(cb,Q,d1,"cancel",cancelOp);
assert.equal(cancelled.mission.state,"canceled");assert.equal(cancelled.mission.artifact,null);assert.equal((await action(cb,Q,d1,"cancel",cancelOp)).result,"replayed");
assert.equal((await control("expire-lease",{id:d.id,userId:V})).changed,0);
assert.equal((await tick()).result,"idle");
assert.equal((await status(cb,Q,d.id)).state,"canceled");
console.log("PASS actual owner cancel and replay revoke interrupted lease, no packet or later worker result");
const after=await control("audit");
assert.deepEqual(after.hash,before.hash,"source tracker/lead rows unchanged");
assert.equal(after.counts.password,2);assert.ok(after.counts.user>0);
assert.equal(after.counts.forbidden,0,"unapproved data/provider route");
assert.ok(after.counts.sourceFailure>=2);
assert.deepEqual(after.rows.map(x=>x.state).sort(),["canceled","reviewed","reviewed","reviewed"]);
assert.equal(after.rows.filter(x=>x.has_packet).length,3);
assert.equal(after.counts.rpc.finish_work_mission,3);
for(const s of responses)assert.doesNotMatch(s,/lease_token|finished_lease|operation_id|project_snapshot|fixture-service|fixture-control-only|synthetic-password-only|REMOVE_ALPHA_QUERY|ALPHA_SNIPPET_UNVERIFIED|FOREIGN_ROW_CONTACT|UNRELATED_PROJECT_CONTACT|UNASSIGNED_CONTACT|ALREADY_SENT_CONTACT/);
console.log("PASS exact native row and prepared packet counts, no source modifications, unapproved transport or secrets in response");
console.log("Synthetic counts",JSON.stringify(after.counts));
