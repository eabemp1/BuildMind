// Disposable test-only fixture for the exact functional+portable candidate.
// Runs only in a Docker internal network. No real credentials, domains, providers or writes.
// Actual Next middleware and route handlers see a signed synthetic Supabase cookie,
// a TLS mock Auth/JWKS and PostgREST server. This is not a real hosted database.
import assert from "node:assert/strict";
import { createServer, request as httpsRequest } from "node:https";
import { request as httpRequest } from "node:http";
import { readFileSync } from "node:fs";
import { generateKeyPairSync, sign, verify, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

const dbUrl="https://fixture-supabase:38443";
const origin="https://fixture-supabase:38445";
const tls={key:readFileSync("/tls/key.pem"),cert:readFileSync("/tls/cert.pem")};
const expectedSelects=new Set(["projects","work_items","prepared_work","founder_context","subscriptions","customer_experiments","experiment_events","experiment_evidence","experiment_offers","milestones","demand_runs","user_behavior_state","reflections","today_loops","profiles","users","action_logs"]);
const scopes=new Map();
const rows=Object.fromEntries([...expectedSelects].map(n=>[n,[]]));
const at=new Date().toISOString();
for(const label of ["A","B"]){
  const userId=randomUUID(), projectId=randomUUID(), itemId=randomUUID(), experimentId=randomUUID(), demandId=randomUUID(), milestoneId=randomUUID();
  const action="Fixture "+label+" interviews independent café owners";
  const reflectionId=randomUUID(),loopId=randomUUID(),futureLoopId=randomUUID(),dayKey=at.slice(0,10);
  const replayKey="fixture-receipt-"+label;
  const user={id:userId,aud:"authenticated",role:"authenticated",email:label.toLowerCase()+"@fixture.invalid",app_metadata:{provider:"email"},user_metadata:{onboarding_completed:true,plan:"free"},created_at:at,updated_at:at,is_anonymous:false,identities:[]};
  const item={id:itemId,user_id:userId,project_id:projectId,kind:"survey",title:"Fixture "+label+" survey",status:"draft",updated_at:at,payload:{questions:["What did you learn?"]}};
  scopes.set(label,{userId,projectId,itemId,experimentId,demandId,milestoneId,action,user,reflectionId,loopId,futureLoopId,dayKey,replayKey});
  rows.reflections.push({id:reflectionId,user_id:userId,project_id:projectId,day_key:dayKey,
    idempotency_key:`${projectId}:-:${dayKey}:${replayKey}`,outcome:label==="A"?"partial":"blocked",
    today_action:action,what_tried:"Original fixture "+label+" report",what_happened:"Original fixture "+label+" result",
    what_learned:"Original fixture "+label+" observation",blocker:label==="B"?"Owner unavailable":null,
    confidence:3,created_at:at,task_id:null,note:"Original receipt"});
  rows.today_loops.push(
    {id:loopId,user_id:userId,project_id:projectId,task_text:action,measure:"Who replies",due_at:new Date(Date.now()-3600000).toISOString(),status:"open",snooze_count:0,created_at:at},
    {id:futureLoopId,user_id:userId,project_id:projectId,task_text:action,measure:"What changes",due_at:new Date(Date.now()+86400000).toISOString(),status:"open",snooze_count:0,created_at:at});
  rows.projects.push({id:projectId,user_id:userId,name:"Fixture "+label+" project",title:"Fixture "+label+" project",description:"Synthetic isolated project",problem:"Confirm a customer need",target_users:"Independent café owners",startup_stage:"Validation",created_at:at,updated_at:at});
  rows.work_items.push(item);
  rows.prepared_work.push({id:randomUUID(),user_id:userId,project_id:projectId,kind:"outreach",task_text:"Fixture "+label+" draft",status:"prepared",outcome:null,updated_at:at,title:"Fixture "+label+" draft"});
  rows.customer_experiments.push({id:experimentId,user_id:userId,project_id:projectId,milestone_id:milestoneId,status:"running",stage:"Validation",goal:"Fixture "+label+" experiment",created_at:at,updated_at:at});
  rows.experiment_events.push({id:randomUUID(),experiment_id:experimentId,user_id:userId,who:"Fixture "+label+" interviewee",kind:"sent",detail:"Synthetic signed-in fixture",created_at:at,synthetic:false,corrects_id:null});
  rows.milestones.push({id:milestoneId,user_id:userId,project_id:projectId,title:"Fixture "+label+" milestone",stage:"Validation",status:"in_progress",is_completed:false,order_index:1});
  rows.demand_runs.push({id:demandId,user_id:userId,project_id:projectId,status:"done",created_at:at,input:{country:"Ghana",city:"Accra",customer:"Independent café owners",problem:"Learn existing process"},result:{headline:"Fixture "+label+" demand",signals:[]},error:null});
  rows.user_behavior_state.push({user_id:userId,key:"active_project_id",value:projectId,updated_at:at},{user_id:userId,key:"today_action_cache",value:{projectId,date:at.slice(0,10),data:{action}},updated_at:at});
}
const users=[...scopes.values()];
const byId=new Map(users.map(u=>[u.userId,u.user]));
const {privateKey,publicKey}=generateKeyPairSync("ec",{namedCurve:"P-256"});
const kid="fixture-es256";
const jwk={...publicKey.export({format:"jwk"}),kid,alg:"ES256",use:"sig"};
const b64=o=>Buffer.from(JSON.stringify(o)).toString("base64url");
const secrets=new Set();
const tokens=new Map();
for(const [label,u] of scopes){
  const now=Math.floor(Date.now()/1000);
  const unsigned=b64({alg:"ES256",kid,typ:"JWT"})+"."+b64({iss:dbUrl+"/auth/v1",sub:u.userId,aud:"authenticated",role:"authenticated",session_id:randomUUID(),iat:now,exp:now+3600,is_anonymous:false});
  const token=unsigned+"."+sign("sha256",Buffer.from(unsigned),{key:privateKey,dsaEncoding:"ieee-p1363"}).toString("base64url");
  tokens.set(label,token);secrets.add(token);
}
const cookie=(label,tamper=false)=>{
  const raw=tokens.get(label);
  const [h,p,s]=raw.split(".");
  const signature=Buffer.from(s,"base64url");
  if(tamper)signature[0]^=1;
  const access_token=tamper?h+"."+p+"."+signature.toString("base64url"):raw;
  const now=Math.floor(Date.now()/1000);
  const value="sb-fixture-supabase-auth-token=base64-"+b64({access_token,refresh_token:"fixture-never-refreshed",expires_at:now+3600,expires_in:3600,token_type:"bearer",user:scopes.get(label).user});
  secrets.add(value);return value;
};
const cookies={A:cookie("A"),B:cookie("B"),tampered:cookie("A",true)};
let authSuccess=0,authRejected=0,jwksReads=0,writes=0;
const unexpected=[],reads={};
function subject(req){
  const bearer=req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
  if(!bearer)return null;
  try{
    const [h,p,s]=bearer.split(".");
    const header=JSON.parse(Buffer.from(h,"base64url")),payload=JSON.parse(Buffer.from(p,"base64url"));
    if(header.alg!=="ES256"||header.kid!==kid||payload.iss!==dbUrl+"/auth/v1"||payload.aud!=="authenticated"||payload.exp<=Date.now()/1000||!byId.has(payload.sub))return null;
    return verify("sha256",Buffer.from(h+"."+p),{key:publicKey,dsaEncoding:"ieee-p1363"},Buffer.from(s,"base64url"))?payload.sub:null;
  }catch{return null;}
}
function send(res,status,data,headers={}){
  res.writeHead(status,{"content-type":"application/json",...headers});
  res.end(JSON.stringify(data));
}
function filter(table,params,userId){
  let data=rows[table].filter(r=>!userId||r.user_id===userId);
  for(const [field,expr] of params){
    if(["select","order","limit","offset"].includes(field))continue;
    if(expr.startsWith("eq."))data=data.filter(r=>String(r[field])===expr.slice(3));
    else if(expr.startsWith("neq."))data=data.filter(r=>String(r[field])!==expr.slice(4));
    else if(expr==="not.is.null")data=data.filter(r=>r[field]!=null);
    else if(expr.startsWith("gte."))data=data.filter(r=>String(r[field]??"")>=expr.slice(4));
    else if(expr.startsWith("in.(")&&expr.endsWith(")")){
      const values=expr.slice(4,-1).split(",").map(v=>v.replace(/^"|"$/g,""));
      data=data.filter(r=>values.includes(String(r[field])));
    } else throw Error("Unsupported fixture query");
  }
  const total=data.length,limit=Number(params.get("limit")||total);
  return {total,data:data.slice(0,limit)};
}
const db=createServer(tls,(req,res)=>{
  const u=new URL(req.url,dbUrl);
  if(!["GET","HEAD"].includes(req.method)){writes++;return send(res,405,{message:"Read-only fixture"});}
  if(u.pathname==="/auth/v1/.well-known/jwks.json"){jwksReads++;return send(res,200,{keys:[jwk]});}
  if(u.pathname==="/auth/v1/user"){
    const id=subject(req);
    if(!id){authRejected++;return send(res,401,{message:"Invalid fixture session",code:"bad_jwt"});}
    authSuccess++;return send(res,200,byId.get(id));
  }
  if(u.pathname==="/auth/v1/admin/users" && req.headers.authorization==="Bearer fixture-service"){reads.public_stats_auth_list=(reads.public_stats_auth_list||0)+1;return send(res,200,{users:users.map(f=>f.user),aud:"authenticated"});}
  if(!u.pathname.startsWith("/rest/v1/")){unexpected.push(u.pathname);return send(res,404,{message:"Unknown fixture endpoint"});}
  const table=u.pathname.split("/").at(-1);
  if(!expectedSelects.has(table)){unexpected.push(table);return send(res,404,{message:"Unknown fixture table"});}
  const service=req.headers.authorization==="Bearer fixture-service";
  const id=service?null:subject(req);
  if(!service&&!id)return send(res,403,{message:"Fixture auth denied"});
  reads[table]=(reads[table]||0)+1;
  try{
    const {total,data}=filter(table,u.searchParams,id);
    const range=total?("0-"+(data.length-1)+"/"+total):"*/0";
    if(req.method==="HEAD"){res.writeHead(200,{"content-range":range,"range-unit":"items"});return res.end();}
    if((req.headers.accept||"").includes("application/vnd.pgrst.object+json")){
      if(data.length===1)return send(res,200,data[0],{"content-range":range});
      return send(res,406,{code:"PGRST116",message:"Expected single row",details:"The result contains "+data.length+" rows"});
    }
    return send(res,200,data,{"content-range":range,"range-unit":"items"});
  }catch{unexpected.push("unsupported-filter:"+table);return send(res,400,{message:"Unimplemented read fixture filter"});}
});
const proxy=createServer(tls,(req,res)=>{
  const headers=Object.fromEntries(Object.entries(req.headers).filter(([k])=>!k.startsWith("x-forwarded-")&&k!=="forwarded"));
  const up=httpRequest({host:"bm-functional-app",port:38444,path:req.url,method:req.method,headers:{...headers,"x-forwarded-proto":"https"}},out=>{res.writeHead(out.statusCode,out.headers);out.pipe(res);});
  up.on("error",()=>{if(!res.headersSent)res.writeHead(503);res.end();});req.pipe(up);
});
const listen=(s,p)=>new Promise((resolve,reject)=>{s.once("error",reject);s.listen(p,"0.0.0.0",resolve);});
const close=s=>new Promise(resolve=>{s.closeAllConnections?.();s.close(resolve);});
const samples=[];
function call(path,cookieHeader,label,timeout=30000,payload){
  assert.ok(path.startsWith("/")&&!path.startsWith("//"));
  return new Promise((resolve,reject)=>{
    const t=performance.now();
    const data=payload===undefined?null:JSON.stringify(payload);
    const headers={...(cookieHeader?{cookie:cookieHeader}:{}),...(data?{"content-type":"application/json","content-length":Buffer.byteLength(data),origin}:{})};
    const request=httpsRequest(new URL(path,origin),{ca:tls.cert,method:data?"POST":"GET",headers,timeout},res=>{
      const chunks=[];res.on("data",d=>chunks.push(d));res.on("end",()=>{const body=Buffer.concat(chunks).toString(),ms=performance.now()-t;samples.push({label,status:res.statusCode,ms:Math.round(ms)});resolve({status:res.statusCode,headers:res.headers,body,json:()=>JSON.parse(body)});});
      res.on("error",reject);
    });
    request.on("timeout",()=>request.destroy(Error("fixture timeout: "+label)));request.on("error",reject);request.end(data??undefined);
  });
}
function ok(res,label){assert.equal(res.status,200,label);return res.json();}
function noForeign(data,label){const other=scopes.get(label==="A"?"B":"A");const serialized=JSON.stringify(data);for(const v of [other.userId,other.projectId,other.itemId,other.experimentId,other.demandId,other.reflectionId,other.loopId,other.futureLoopId])assert.ok(!serialized.includes(v),"Foreign fixture data in "+label);}
async function work(label){
  const u=scopes.get(label),response=ok(await call("/api/work/items?projectId="+u.projectId,cookies[label],label+" work"),"work list");
  assert.equal(response.ok,true);assert.ok(response.items.some(x=>x.id===u.itemId));assert.equal(response.project.name,"Fixture "+label+" project");noForeign(response,label);
}
async function experiment(label){
  const u=scopes.get(label),response=ok(await call("/api/experiments?projectId="+u.projectId,cookies[label],label+" experiment"),"experiment list");
  assert.equal(response.ok,true);assert.equal(response.experiments.length,1);assert.equal(response.experiments[0].id,u.experimentId);assert.equal(response.experiments[0].events[0].kind,"sent");noForeign(response,label);
}
async function demand(label){
  const u=scopes.get(label),response=ok(await call("/api/demand?projectId="+u.projectId,cookies[label],label+" demand"),"demand result");
  assert.equal(response.ok,true);assert.equal(response.run.id,u.demandId);noForeign(response,label);
}
async function saved(label){
  const u=scopes.get(label),response=ok(await call("/api/user/behavior-state?keys=active_project_id,today_action_cache",cookies[label],label+" saved Today"),"saved action");
  assert.equal(response.ok,true);assert.equal(response.values.active_project_id,u.projectId);assert.equal(response.values.today_action_cache.data.action,u.action);noForeign(response,label);
}
async function reflection(label){
  const u=scopes.get(label);
  const path="/api/reflections/saved?"+new URLSearchParams({projectId:u.projectId,dayKey:u.dayKey,reflectionId:u.reflectionId});
  const response=ok(await call(path,cookies[label],label+" saved Reflection"),"reflection receipt");
  assert.equal(response.success,true);
  assert.equal(response.reflection.id,u.reflectionId);
  assert.equal(response.reflection.what_tried,"Original fixture "+label+" report");
  noForeign(response,label);
}
async function replay(label){
  const u=scopes.get(label);
  const data={projectId:u.projectId,dayKey:u.dayKey,idempotencyKey:u.replayKey,outcome:"completed",what_tried:"Edited draft, not stored",what_happened:"Unverified changed result",confidence:5,todayAction:u.action};
  const response=ok(await call("/api/ai/reflect-action",cookies[label],label+" receipt replay",30000,data),"reflection replay");
  assert.equal(response.success,true);assert.equal(response.data.reflectionId,u.reflectionId);
  assert.equal(response.data.replayed,true);
  assert.equal(response.data.receipt.id,u.reflectionId);
  assert.equal(response.data.receipt.outcome,label==="A"?"partial":"blocked");
  assert.equal(response.data.receipt.what_tried,"Original fixture "+label+" report");
  assert.equal(response.data.nextAction,undefined);
  assert.equal(response.data.confirmedStreak,undefined);
  assert.ok(!JSON.stringify(response).includes("Edited draft, not stored"));
  noForeign(response,label);
}
async function loops(label){
  const u=scopes.get(label),response=ok(await call("/api/today/loops",cookies[label],label+" follow-up read"),"follow-up list");
  assert.equal(response.ok,true);assert.equal(response.unavailable,undefined);
  assert.equal(response.due.length,1);assert.equal(response.due[0].id,u.loopId);
  assert.equal(response.upcoming.length,1);assert.equal(response.upcoming[0].id,u.futureLoopId);
  noForeign(response,label);
}
async function publicEntry(){
  const landing=await call("/?qa=1",null,"anonymous landing SSR",45000);
  assert.equal(landing.status,200);
  assert.ok(landing.body.includes("Try an action, no signup"));
  assert.ok(landing.body.includes('href="/try"'));
  assert.ok(landing.body.includes('href="/auth/login?tab=signup"'));
  assert.ok(landing.body.includes('href="/break"'));
  const sample=await call("/try?qa=1",null,"anonymous sample SSR",45000);
  assert.equal(sample.status,200);
  assert.ok(sample.body.includes("Try one action for your startup."));
  assert.ok(sample.body.includes("not an AI-generated recommendation."));
  for(const stage of ["Idea","Validation","Launch","Growth","Revenue"])assert.ok(sample.body.includes(">"+stage+"</button>"));
  assert.ok(sample.body.includes('href="/auth/login?tab=signup"'));
  assert.ok(sample.body.includes("What to record afterwards"));\n  assert.ok(sample.body.includes("ph-no-capture ph-mask ph-ignore-input rr-block rr-mask"));
  assert.equal((await call("/auth/login?tab=signup",null,"anonymous signup entry",45000)).status,200);
}
try{
  await listen(db,38443);await listen(proxy,38445);
  console.log("READY synthetic TLS Auth/PostgREST");
  let ready=false;
  for(let i=0;i<60;i++){
    try{const r=await call("/ocr/worker.min.js",null,"readiness",5000);if(r.status===200){ready=true;break;}}catch{}
    await delay(1000);
  }
  assert.ok(ready,"Production server ready");
  await publicEntry();
  console.log("PASS public landing, no-account fixed example with 5 stages, and signup SSR");
  assert.equal((await call("/today",null,"anonymous Today")).status,307);
  assert.equal((await call("/api/work/items",null,"anonymous Work")).status,401);
  assert.equal((await call("/api/work/items",cookies.tampered,"bad signed cookie")).status,401);
  assert.equal((await call("/reflect",null,"anonymous Reflect")).status,307);
  const a=scopes.get("A"),aReceipt="/api/reflections/saved?"+new URLSearchParams({projectId:a.projectId,dayKey:a.dayKey,reflectionId:a.reflectionId});
  assert.equal((await call(aReceipt,null,"anonymous reflection receipt")).status,401);
  assert.equal((await call(aReceipt,cookies.tampered,"tampered reflection receipt")).status,401);
  assert.equal((await call("/api/ai/reflect-action",null,"anonymous reflection replay",30000,{})).status,401);
  assert.equal((await call("/api/ai/reflect-action",cookies.tampered,"tampered reflection replay",30000,{})).status,401);
  assert.equal((await call("/api/billing/paystack/verify",null,"Paystack held",30000,{})).status,503);
  assert.equal((await call("/api/billing/polar/webhook",null,"Polar held",30000,{})).status,503);
  assert.equal((await call("/api/mcp",null,"MCP held")).status,404);
  console.log("PASS anonymous and tampered cookie rejection; Paystack/Polar/MCP holds");
  for(const label of ["A","B"]){
    const own=scopes.get(label),other=scopes.get(label==="A"?"B":"A");
    for(const path of ["/today","/work","/customers","/projects/"+own.projectId,"/experiments","/work?start=interview&project="+own.projectId,"/reflect?project="+own.projectId+"&dayKey="+own.dayKey+"&reflectionId="+own.reflectionId]){
      const r=await call(path,cookies[label],label+" HTML "+path.split("/")[1],45000);
      assert.equal(r.status,200,"Signed-in page "+path.split("/")[1]);assert.ok(r.headers["content-type"]?.includes("text/html"));assert.ok(r.body.length>1000);
    }
    await saved(label);await work(label);await experiment(label);await demand(label);await reflection(label);await replay(label);await loops(label);
    assert.equal((await call("/api/work/items?id="+other.itemId,cookies[label],label+" foreign Work")).status,404);
    assert.deepEqual(ok(await call("/api/experiments?projectId="+other.projectId,cookies[label],label+" foreign Experiment"),"foreign experiment").experiments,[]);
    assert.equal(ok(await call("/api/demand?projectId="+other.projectId,cookies[label],label+" foreign Demand"),"foreign demand").run,null);
    const foreignReceipt="/api/reflections/saved?"+new URLSearchParams({projectId:other.projectId,dayKey:other.dayKey,reflectionId:other.reflectionId});
    assert.equal(ok(await call(foreignReceipt,cookies[label],label+" foreign Reflection"),"foreign reflection").reflection,null);
  }
  console.log("PASS two synthetic signed-in accounts, 14 real page HTML routes, owner/project-specific saved Today and Work/Experiment/Demand/Reflection reads, replayed receipts, follow-up partitioning");
  for(let n=0;n<3;n++)await Promise.all([saved("A"),work("B"),experiment("A"),demand("B")]);
  for(let n=0;n<3;n++)await Promise.all([reflection("A"),replay("B"),loops("A"),reflection("B")]);
  for(let n=0;n<2;n++)await Promise.all([publicEntry(),reflection("A"),work("B")]);
  assert.ok(authSuccess>0,"Actual Auth endpoint was exercised");
  // The auth client may reject the bad JWT locally via JWKS or via GET /user;
  // both paths are valid, but neither may reach private records.
  assert.ok(reads.public_stats_auth_list>0 && reads.action_logs>0 && reads.projects>0,"Public stats read paths exercised");
  assert.equal(writes,0,"No mutation/provider jobs permitted");
  assert.deepEqual(unexpected,[],"Mock did not silently substitute unknown endpoints");
  const grouped={};for(const sample of samples){(grouped[sample.label]??=[]).push(sample.ms);}
  for(const [label,values] of Object.entries(grouped))console.log("LATENCY",label,JSON.stringify(values));
  const concurrent=samples.filter(s=>/work$|experiment$|demand$|saved Today$|saved Reflection$|receipt replay$|follow-up read$|anonymous landing SSR$|anonymous sample SSR$|anonymous signup entry$/.test(s.label)).map(s=>s.ms).sort((a,b)=>a-b);
  console.log("PASS 6 batches x 4 concurrent read/replay requests plus 2 mixed public/private batches; "+JSON.stringify({authSuccess,authRejected,jwksReads,writes,reads,readP95Ms:concurrent[Math.ceil(concurrent.length*.95)-1]}));
}finally{
  await close(proxy);await close(db);
}
