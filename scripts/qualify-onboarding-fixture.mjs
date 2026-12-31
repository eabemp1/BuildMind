// Disposable test-only fixture for the exact functional+portable candidate.
// Runs only in a Docker internal network. Only scoped, in-memory writes for disposable synthetic identities; no credentials or providers.
// Actual Next middleware and route handlers see a signed synthetic Supabase cookie,
// a TLS mock Auth/JWKS and PostgREST server. This is not a real hosted database.
import assert from "node:assert/strict";
import { createServer, request as httpsRequest } from "node:https";
import { request as httpRequest } from "node:http";
import { readFileSync } from "node:fs";
import { generateKeyPairSync, sign, verify, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

const dbUrl="https://fixture-supabase:38445";
const origin="https://fixture-supabase:38445";
const tls={key:readFileSync("/tls/key.pem"),cert:readFileSync("/tls/cert.pem")};
const expectedSelects=new Set(["projects","work_items","prepared_work","founder_context","founder_memory","subscriptions","customer_experiments","experiment_events","experiment_evidence","experiment_offers","milestones","demand_runs","user_behavior_state","reflections","today_loops","profiles","users","action_logs","usage_events","notifications","tasks","learning_records","project_metrics","reflexion_learning_log","saved_analyses","user_settings","user_preferences","reports","chat_conversations"]);
const scopes=new Map();
const rows=Object.fromEntries([...expectedSelects].map(n=>[n,[]]));
const at=new Date().toISOString();
for(const label of ["customer","experiment","competition","work","today","competing","integration","retry","analysis","other"]){
  const userId=randomUUID(),projectId=randomUUID();
  const user={id:userId,aud:"authenticated",role:"authenticated",email:label+"@fixture.invalid",app_metadata:{provider:"email"},user_metadata:{onboarding_completed:label==="other",plan:"free"},created_at:at,updated_at:at,is_anonymous:false,identities:[]};
  scopes.set(label,{userId,projectId,user,refuse:label==="retry"});
  rows.users.push({id:userId,user_id:userId,email:user.email,onboarding_completed:label==="other"});
  if(label==="other") rows.projects.push({id:projectId,user_id:userId,name:"Other isolated fixture",title:"Other isolated fixture",description:"Independent test-only project",startup_stage:"Idea",created_at:at,updated_at:at});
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
const cookies=Object.fromEntries([...scopes.keys()].map(label=>[label,cookie(label)]));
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
  res.writeHead(status,{"content-type":"application/json","access-control-allow-origin":origin,"access-control-allow-credentials":"true","access-control-allow-methods":"GET,HEAD,POST,PATCH,PUT,OPTIONS","access-control-allow-headers":"*","access-control-expose-headers":"content-range,range-unit",...headers});
  res.end(JSON.stringify(data));
}
function filter(table,params,userId){
  let data=rows[table].filter(r=>!userId||r.user_id===userId);
  for(const [field,expr] of params){
    if(["select","order","limit","offset","on_conflict"].includes(field))continue;
    if(expr.startsWith("eq."))data=data.filter(r=>String(r[field])===expr.slice(3));
    else if(expr.startsWith("neq."))data=data.filter(r=>String(r[field])!==expr.slice(4));
    else if(expr==="is.null")data=data.filter(r=>r[field]==null);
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
const writesBy=[];let refusals=0;
const allowedInsert=new Set(["projects","founder_context","founder_memory"]);
const db=createServer(tls,async(req,res)=>{
  const u=new URL(req.url,dbUrl);
  if(req.method==="OPTIONS"){
    return send(res,200,{},{"access-control-allow-headers":req.headers["access-control-request-headers"]||"*"});
  }
  // Isolated, ephemeral fixture status; exposed only inside the temporary runner's bridge.
  if(u.pathname==="/__fixture/session" && req.method==="GET"){
    const label=u.searchParams.get("label"),scope=scopes.get(label);
    if(!scope)return send(res,404,{error:"unknown fixture"});
    return send(res,200,{cookie:cookies[label],userId:scope.userId,projectId:scope.projectId});
  }
  if(u.pathname==="/__fixture/status"&&req.method==="GET"){
    return send(res,200,{counts:Object.fromEntries([...scopes].map(([label,scope])=>[label,rows.projects.filter(p=>p.user_id===scope.userId).length])),
      projectOwners:rows.projects.map(p=>({id:p.id,user_id:p.user_id,title:p.title,biggest_blocker:p.biggest_blocker??null})),
      writesBy,authSuccess,authRejected,jwksReads,refusals,unexpected,reads});
  }
  if(u.pathname==="/auth/v1/.well-known/jwks.json"&&req.method==="GET"){jwksReads++;return send(res,200,{keys:[jwk]});}
  const service=req.headers.authorization==="Bearer fixture-service";
  const id=service?null:subject(req);
  if(u.pathname==="/auth/v1/user"){
    if(!id){authRejected++;return send(res,401,{message:"Invalid fixture session",code:"bad_jwt"});}
    authSuccess++;
    if(req.method==="PUT"){
      try{
        const payload=await input(req);
        if(!payload.data||Object.keys(payload.data).some(k=>!["full_name","onboarding_completed","first_task"].includes(k)))throw Error("unexpected user metadata");
        const user=byId.get(id);user.user_metadata={...user.user_metadata,...payload.data};
        writesBy.push({table:"auth_user",id});return send(res,200,user);
      }catch(e){unexpected.push("auth-update:"+e.message);return send(res,400,{message:"bad synthetic user update"});}
    }
    if(req.method==="GET")return send(res,200,byId.get(id));
    return send(res,405,{message:"unsupported Auth method"});
  }
  if(u.pathname==="/auth/v1/admin/users"&&service&&req.method==="GET"){reads.public_stats_auth_list=(reads.public_stats_auth_list||0)+1;return send(res,200,{users:users.map(f=>f.user),aud:"authenticated"});}
  if(!u.pathname.startsWith("/rest/v1/")){unexpected.push(u.pathname);return send(res,404,{message:"Unknown fixture endpoint"});}
  const table=u.pathname.split("/").at(-1);
  if(!service&&!id)return send(res,403,{message:"Fixture auth denied"});
  if(!expectedSelects.has(table)){unexpected.push("read-or-write:"+table);return send(res,404,{message:"Unknown fixture table"});}
  if(req.method==="POST"||req.method==="PATCH"){
    if(service||!id){unexpected.push("forbidden service write:"+table);return send(res,405,{message:"No service-role writes"});}
    try{
      const data=await input(req);
      if(req.method==="POST"&&allowedInsert.has(table)){
        const item=Array.isArray(data)?data[0]:data;
        if(!item||item.user_id!==id||Array.isArray(data)&&data.length!==1)throw Error("wrong owner/shape");
        if(table==="projects"){
          const scope=[...scopes.values()].find(s=>s.userId===id);
          if(scope.refuse){scope.refuse=false;refusals++;return send(res,409,{code:"fixture_refused",message:"Synthetic refusal before insert"});}
          if(rows.projects.some(p=>p.user_id===id))throw Error("duplicate project attempt");
          const project={...item,id:scope.projectId,created_at:at,updated_at:at};
          rows.projects.push(project);writesBy.push({table,id,projectId:project.id});writes++;
          return send(res,201,(req.headers.accept||"").includes("application/vnd.pgrst.object+json")?project:[project],{"content-range":"0-0/1"});
        }
        const existing=rows[table].findIndex(x=>x.user_id===id);
        if(existing<0)rows[table].push(item);else rows[table][existing]={...rows[table][existing],...item};
        writesBy.push({table,id});writes++;
        return send(res,201,[]);
      }
      if(req.method==="PATCH"&&table==="users"&&u.searchParams.get("id")==="eq."+id&&data.onboarding_completed===true){
        Object.assign(rows.users.find(r=>r.id===id),data);writesBy.push({table,id});writes++;return send(res,200,[]);
      }
      throw Error("unallowlisted mutation: "+table);
    }catch(e){unexpected.push("mutation:"+e.message);return send(res,400,{message:"Rejected synthetic write: "+e.message});}
  }
  if(!["GET","HEAD"].includes(req.method)){unexpected.push("method:"+req.method+":"+table);return send(res,405,{message:"Rejected synthetic method"});}
  reads[table]=(reads[table]||0)+1;
  try{
    const {total,data}=filter(table,u.searchParams,id);
    const range=total?("0-"+(data.length-1)+"/"+total):"*/0";
    if(req.method==="HEAD"){res.writeHead(200,{"content-range":range,"range-unit":"items","access-control-allow-origin":origin,"access-control-expose-headers":"content-range,range-unit"});return res.end();}
    if((req.headers.accept||"").includes("application/vnd.pgrst.object+json")){
      if(data.length===1)return send(res,200,data[0],{"content-range":range});
      return send(res,406,{code:"PGRST116",message:"Expected single row",details:"The result contains "+data.length+" rows"});
    }
    return send(res,200,data,{"content-range":range,"range-unit":"items"});
  }catch(e){unexpected.push("unsupported-filter:"+table);return send(res,400,{message:"Unimplemented read fixture filter"});}
});
async function input(req){
  let raw="";for await(const chunk of req){raw+=chunk;if(raw.length>40000)throw Error("too large");}
  return JSON.parse(raw||"{}");
}
const proxy=createServer(tls,(req,res)=>{
  const headers=Object.fromEntries(Object.entries(req.headers).filter(([k])=>!k.startsWith("x-forwarded-")&&k!=="forwarded"));
  // Same-origin transport preserves the actual candidate's strict connect-src CSP.
  // Only explicit synthetic Supabase paths reach the local TLS fixture.
  const isDb=/^\/(auth|rest)\/v1\//.test(req.url);
  const response=out=>{res.writeHead(out.statusCode,out.headers);out.pipe(res);};
  const up=isDb?httpsRequest({host:"127.0.0.1",port:38443,servername:"fixture-supabase",ca:tls.cert,path:req.url,method:req.method,headers},response)
    :httpRequest({host:"bm-functional-app",port:38444,path:req.url,method:req.method,headers:{...headers,"x-forwarded-proto":"https"}},response);
  up.on("error",()=>{if(!res.headersSent)res.writeHead(503);res.end();});req.pipe(up);
});
const listen=(s,p)=>new Promise((resolve,reject)=>{s.once("error",reject);s.listen(p,"0.0.0.0",resolve);});
const close=s=>new Promise(resolve=>{s.closeAllConnections?.();s.close(resolve);});

await Promise.all([listen(db,38443),listen(proxy,38445)]);
console.log("READY disposable synthetic TLS Auth/PostgREST");
process.on("SIGTERM",async()=>{await Promise.all([close(proxy),close(db)]);process.exit(0);});
