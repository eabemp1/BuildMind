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
const expectedSelects=new Set(["projects","work_items","prepared_work","founder_context","subscriptions","customer_experiments","experiment_events","experiment_evidence","experiment_offers","milestones","demand_runs","user_behavior_state","today_checkin_receipts","reflections"]);
const scopes=new Map();
const rows=Object.fromEntries([...expectedSelects].map(n=>[n,[]]));
const at=new Date().toISOString();
for(const label of ["A","B"]){
  const userId=randomUUID(), projectId=randomUUID(), itemId=randomUUID(), experimentId=randomUUID(), demandId=randomUUID(), milestoneId=randomUUID();
  const action="Fixture "+label+" interviews independent café owners";
  const reflectionId=randomUUID();
  const user={id:userId,aud:"authenticated",role:"authenticated",email:label.toLowerCase()+"@fixture.invalid",app_metadata:{provider:"email"},user_metadata:{onboarding_completed:true,plan:"free"},created_at:at,updated_at:at,is_anonymous:false,identities:[]};
  const item={id:itemId,user_id:userId,project_id:projectId,kind:"survey",title:"Fixture "+label+" survey",status:"draft",updated_at:at,payload:{questions:["What did you learn?"]}};
  scopes.set(label,{userId,projectId,itemId,experimentId,demandId,milestoneId,action,user,reflectionId});
  rows.projects.push({id:projectId,user_id:userId,name:"Fixture "+label+" project",title:"Fixture "+label+" project",description:"Independent booking workflow product",problem:"Confirm a customer need",target_users:"Independent café owners",startup_stage:"Validation",created_at:at,updated_at:at});
  rows.today_checkin_receipts.push(
    {user_id:userId,project_id:projectId,operation_id:randomUUID(),day_key:at.slice(0,10),created_at:at,task_title:"Fixture "+label+" saved customer action",outcome:"completed",score_result:{secret_stored_payload:"DO NOT DISPLAY"}},
    {user_id:userId,project_id:projectId,operation_id:randomUUID(),day_key:at.slice(0,10),created_at:at,task_title:"Fixture "+label+" uncommitted receipt",outcome:"completed",score_result:null}
  );
  rows.reflections.push({id:reflectionId,user_id:userId,project_id:projectId,created_at:at,day_key:at.slice(0,10),outcome:"blocked",today_action:"Fixture "+label+" customer test",blocker:"Nobody replied",what_tried:"One question",what_happened:"",what_learned:""});
  rows.work_items.push(item);
  rows.prepared_work.push({id:randomUUID(),user_id:userId,project_id:projectId,kind:"outreach",task_text:"Fixture "+label+" draft",status:"prepared",outcome:null,updated_at:at,title:"Fixture "+label+" draft"});
  rows.customer_experiments.push({id:experimentId,user_id:userId,project_id:projectId,milestone_id:milestoneId,status:label==="A"?"decided":"running",decision:label==="A"?"stop":null,decision_note:label==="A"?"The private result did not support the hypothesis.":"",stage:"Validation",goal:"Fixture "+label+" experiment",created_at:at,updated_at:at});
  rows.experiment_events.push({id:randomUUID(),experiment_id:experimentId,user_id:userId,who:"Fixture "+label+" interviewee",kind:"sent",detail:"Synthetic signed-in fixture",created_at:at,synthetic:false,corrects_id:null,work_item_id:null,conversation_person_id:null});
  if(label==="A") rows.experiment_events.push({id:randomUUID(),experiment_id:experimentId,user_id:userId,who:"Fixture private interviewee",kind:"interview_completed",detail:"Fixture private interview note",created_at:at,synthetic:false,corrects_id:null,work_item_id:null,conversation_person_id:null});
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
let authSuccess=0,authRejected=0,jwksReads=0,writes=0,dismissalWrites=0;
let allowedDismissal=null;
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
    if(expr==="not.is.null")data=data.filter(r=>r[field]!=null);
    else if(expr.startsWith("eq."))data=data.filter(r=>String(r[field])===expr.slice(3));
    else if(expr.startsWith("neq."))data=data.filter(r=>String(r[field])!==expr.slice(4));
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
  // The only allowed write is a separately authorized *synthetic in-memory*
  // dismissal record. All other mutations fail the fixture. Mere render/GET
  // must produce zero writes, and the provider network is absent.
  if(req.method==="POST"&&u.pathname==="/rest/v1/user_behavior_state"&&allowedDismissal&&req.headers.authorization==="Bearer fixture-service"){
    let chunks=[];req.on("data",d=>chunks.push(d));req.on("end",()=>{
      try{
        const body=JSON.parse(Buffer.concat(chunks).toString());
        if(body.user_id!==allowedDismissal.owner||body.key!==allowedDismissal.key||body.value?.version!==1||
           body.value?.dismissed?.length!==1||body.value.dismissed[0]!==allowedDismissal.evidenceId||!Number.isFinite(Date.parse(body.value.lastDismissedAt))||
           rows.user_behavior_state.some(r=>r.user_id===body.user_id&&r.key===body.key)){
          writes++;return send(res,403,{message:"Fixture dismissal scope refused"});
        }
        rows.user_behavior_state.push({...body,updated_at:new Date().toISOString()});dismissalWrites++;
        const result={key:body.key};
        return send(res,201,(req.headers.accept||"").includes("application/vnd.pgrst.object+json")?result:[result]);
      }catch{writes++;return send(res,400,{message:"Fixture dismissal invalid"});}
    });return;
  }
  if(!["GET","HEAD"].includes(req.method)){writes++;return send(res,405,{message:"Read-only fixture"});}
  if(u.pathname==="/auth/v1/.well-known/jwks.json"){jwksReads++;return send(res,200,{keys:[jwk]});}
  if(u.pathname==="/auth/v1/user"){
    const id=subject(req);
    if(!id){authRejected++;return send(res,401,{message:"Invalid fixture session",code:"bad_jwt"});}
    authSuccess++;return send(res,200,byId.get(id));
  }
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
async function recorded(label){
  const own=scopes.get(label), other=scopes.get(label==="A"?"B":"A");
  const response=await call("/api/progress/recorded?projectId="+own.projectId,cookies[label],label+" recorded progress");
  const data=ok(response,"recorded progress");
  assert.equal(response.headers["cache-control"],"private, no-store");
  assert.equal(data.checkins.length,1);assert.equal(data.checkins[0].title,"Fixture "+label+" saved customer action");
  assert.equal(data.checkins[0].label,"Reported complete");
  assert.equal(data.reflections.length,1);assert.equal(data.reflections[0].id,own.reflectionId);
  assert.equal(data.reflections[0].label,"Blocker recorded");
  assert.equal(data.reflections[0].note.text,"Nobody replied");
  const serialized=JSON.stringify(data);
  for(const forbidden of ["score_result","operation_id","DO NOT DISPLAY","uncommitted receipt",other.reflectionId,"Fixture "+(label==="A"?"B":"A")+" saved customer action"])
    assert.ok(!serialized.includes(forbidden),"Private or uncommitted data leaked");
  noForeign(data,label);
  assert.equal((await call("/api/progress/recorded?projectId="+other.projectId,cookies[label],label+" foreign Progress")).status,404);
  assert.equal((await call("/api/progress/recorded?projectId=all",cookies[label],label+" invalid Progress")).status,400);
}
async function evidenceMilestones(label){
  const own=scopes.get(label),other=scopes.get(label==="A"?"B":"A");
  const path="/api/progress/milestones?projectId="+own.projectId;
  const response=await call(path,cookies[label],label+" evidence milestones");
  const result=ok(response,"evidence milestones");
  assert.equal(response.headers["cache-control"],"private, no-store");
  assert.deepEqual(result,label==="A"?{state:"available",interview:{recordedAt:at},decision:{decision:"stop"}}:{state:"available",interview:null,decision:null});
  for(const secret of ["private interviewee","private interview note","private result","decision_note",other.experimentId,other.userId])assert.ok(!JSON.stringify(result).includes(secret));
  assert.equal((await call("/api/progress/milestones?projectId="+other.projectId,cookies[label],label+" foreign evidence milestones")).status,404);
  assert.equal((await call("/api/progress/milestones?projectId=all",cookies[label],label+" invalid evidence milestones")).status,400);
}
function call(path,cookieHeader,label,timeout=30000,postBody=null){
  assert.ok(path.startsWith("/")&&!path.startsWith("//"));
  return new Promise((resolve,reject)=>{
    const t=performance.now();
    const headers=cookieHeader?{cookie:cookieHeader}:{};if(postBody){headers.origin=origin;headers["content-type"]="application/json";}
    const request=httpsRequest(new URL(path,origin),{ca:tls.cert,headers,method:postBody?"POST":"GET",timeout},res=>{
      const chunks=[];res.on("data",d=>chunks.push(d));res.on("end",()=>{const body=Buffer.concat(chunks).toString(),ms=performance.now()-t;samples.push({label,status:res.statusCode,ms:Math.round(ms)});resolve({status:res.statusCode,headers:res.headers,body,json:()=>JSON.parse(body)});});
      res.on("error",reject);
    });
    request.on("timeout",()=>request.destroy(Error("fixture timeout: "+label)));request.on("error",reject);request.end(postBody?JSON.stringify(postBody):undefined);
  });
}
function ok(res,label){assert.equal(res.status,200,label);return res.json();}
function noForeign(data,label){const other=scopes.get(label==="A"?"B":"A");const serialized=JSON.stringify(data);for(const v of [other.userId,other.projectId,other.itemId,other.experimentId,other.demandId])assert.ok(!serialized.includes(v),"Foreign fixture data in "+label);}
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
try{
  await listen(db,38443);await listen(proxy,38445);
  console.log("READY synthetic TLS Auth/PostgREST");
  let ready=false;
  for(let i=0;i<60;i++){
    try{const r=await call("/ocr/worker.min.js",null,"readiness",5000);if(r.status===200){ready=true;break;}}catch{}
    await delay(1000);
  }
  assert.ok(ready,"Production server ready");
  assert.equal((await call("/today",null,"anonymous Today")).status,307);
  assert.equal((await call("/api/work/items",null,"anonymous Work")).status,401);
  assert.equal((await call("/api/work/items",cookies.tampered,"bad signed cookie")).status,401);
  assert.equal((await call("/api/progress/recorded?projectId="+scopes.get("A").projectId,null,"anonymous Progress")).status,401);
  assert.equal((await call("/api/progress/recorded?projectId="+scopes.get("A").projectId,cookies.tampered,"tampered Progress")).status,401);
  assert.equal((await call("/api/progress/milestones?projectId="+scopes.get("A").projectId,null,"anonymous milestone")).status,401);
  assert.equal((await call("/api/progress/milestones?projectId="+scopes.get("A").projectId,cookies.tampered,"tampered milestone")).status,401);
  console.log("PASS anonymous and tampered cookie rejection");
  for(const label of ["A","B"]){
    const own=scopes.get(label),other=scopes.get(label==="A"?"B":"A");
    for(const path of ["/today","/progress","/work","/customers","/projects/"+own.projectId,"/experiments","/work?start=interview&project="+own.projectId]){
      const r=await call(path,cookies[label],label+" HTML "+path.split("/")[1],45000);
      assert.equal(r.status,200,"Signed-in page "+path.split("/")[1]);assert.ok(r.headers["content-type"]?.includes("text/html"));assert.ok(r.body.length>1000);
    }
    await saved(label);await work(label);await experiment(label);await demand(label);await recorded(label);await evidenceMilestones(label);
    assert.equal((await call("/api/work/items?id="+other.itemId,cookies[label],label+" foreign Work")).status,404);
    assert.deepEqual(ok(await call("/api/experiments?projectId="+other.projectId,cookies[label],label+" foreign Experiment"),"foreign experiment").experiments,[]);
    assert.equal(ok(await call("/api/demand?projectId="+other.projectId,cookies[label],label+" foreign Demand"),"foreign demand").run,null);
  }
  // Toggle only the in-memory fixture mode and correction chain; no app writes.
  const a=scopes.get("A"),b=scopes.get("B");
  rows.user_behavior_state.push({user_id:b.userId,key:"test_mode",value:{on:true},updated_at:at});
  assert.deepEqual(ok(await call("/api/progress/milestones?projectId="+b.projectId,cookies.B,"test-mode milestone"),"test-mode milestone"),{state:"inactive",interview:null,decision:null});
  const interview=rows.experiment_events.find(e=>e.experiment_id===a.experimentId&&e.kind==="interview_completed");
  rows.experiment_events.push({...interview,id:randomUUID(),kind:"retracted",corrects_id:interview.id});
  assert.deepEqual(ok(await call("/api/progress/milestones?projectId="+a.projectId,cookies.A,"retracted milestone"),"retracted milestone"),{state:"available",interview:null,decision:null});
  console.log("PASS two synthetic signed-in accounts, 14 real page HTML routes; exact owner/project milestones, private/no-store, explicit test mode, effective retraction and no invented outcomes");
  // A distinct project for the proactive cue: actual auth and routes, with
  // explicit opt-in and only one authorized synthetic in-memory dismissal.
  const cueProject=randomUUID(),cueExperiment=randomUUID(),cueEvidence=randomUUID(),cueKey="evidence_cue_v1:"+cueProject,day=at.slice(0,10);
  const path="/api/progress/milestones/cue?projectId="+cueProject+"&dayKey="+day;
  rows.projects.push({id:cueProject,user_id:a.userId,name:"Booking workflow",description:null,problem:null});
  rows.founder_context.push({user_id:a.userId,quiet_days:[],days_inactive:0});
  rows.customer_experiments.push({id:cueExperiment,user_id:a.userId,project_id:cueProject,status:"running",decision:null,updated_at:at});
  rows.experiment_events.push({id:cueEvidence,user_id:a.userId,experiment_id:cueExperiment,kind:"interview_completed",who:"Fixture private cue person",detail:"Fixture private cue note",created_at:at,synthetic:false,corrects_id:null,work_item_id:null,conversation_person_id:null});
  rows.today_checkin_receipts.push({user_id:a.userId,project_id:cueProject,day_key:day,created_at:at,operation_id:randomUUID(),score_result:{fixture:true}});
  assert.deepEqual(ok(await call(path,cookies.A,"default-off cue"),"default-off cue"),{cue:null});
  rows.user_behavior_state.push({user_id:a.userId,key:"in_app_evidence_cue",value:true,updated_at:at},{user_id:b.userId,key:"in_app_evidence_cue",value:true,updated_at:at});
  rows.founder_context.push({user_id:b.userId,quiet_days:[],days_inactive:0});
  const expected={cue:{evidenceId:cueEvidence,experimentId:cueExperiment,recordedAt:at}};
  for(let i=0;i<2;i++){const r=await call(path,cookies.A,"read-only cue refresh");assert.equal(r.headers["cache-control"],"private, no-store");assert.deepEqual(ok(r,"cue"),expected);}
  assert.equal(writes,0);assert.equal(dismissalWrites,0);
  assert.equal((await call(path,cookies.B,"foreign cue")).status,404);
  assert.equal((await call(path,null,"anonymous cue")).status,401);
  const quietA=rows.founder_context.find(row=>row.user_id===a.userId);quietA.quiet_days=[day];
  assert.deepEqual(ok(await call(path,cookies.A,"quiet-day cue"),"quiet day"),{cue:null});quietA.quiet_days=[];
  const body={action:"dismiss",projectId:cueProject,dayKey:day,evidenceId:cueEvidence};
  allowedDismissal={owner:a.userId,key:cueKey,evidenceId:cueEvidence};
  assert.deepEqual(ok(await call("/api/progress/milestones/cue",cookies.A,"explicit synthetic dismissal",30000,body),"dismiss"),{dismissed:true});
  allowedDismissal=null;
  assert.equal(dismissalWrites,1);
  assert.deepEqual(ok(await call(path,cookies.A,"refresh after dismissal"),"dismissed cue"),{cue:null});
  assert.equal((await call("/api/progress/milestones/cue",cookies.A,"stale dismissal",30000,body)).status,409);
  assert.equal(dismissalWrites,1);assert.equal(writes,0);
  console.log("PASS opted-in free-owner read-only cue, repeat refresh, quiet day, isolation, one explicit synthetic in-memory dismissal, durable hide and stale no-op");

  for(let n=0;n<3;n++)await Promise.all([saved("A"),work("B"),experiment("A"),recorded("B")]);
  assert.ok(authSuccess>0,"Actual Auth endpoint was exercised");
  // The auth client may reject the bad JWT locally via JWKS or via GET /user;
  // both paths are valid, but neither may reach private records.
  assert.equal(writes,0,"No mutation/provider jobs permitted");
  assert.deepEqual(unexpected,[],"Mock did not silently substitute unknown endpoints");
  const grouped={};for(const sample of samples){(grouped[sample.label]??=[]).push(sample.ms);}
  for(const [label,values] of Object.entries(grouped))console.log("LATENCY",label,JSON.stringify(values));
  const concurrent=samples.filter(s=>/work$|experiment$|demand$|saved Today$/.test(s.label)).map(s=>s.ms).sort((a,b)=>a-b);
  console.log("PASS 3 batches x 4 concurrent read requests; "+JSON.stringify({authSuccess,authRejected,jwksReads,writes,dismissalWrites,reads,readP95Ms:concurrent[Math.ceil(concurrent.length*.95)-1]}));
}finally{
  await close(proxy);await close(db);
}
