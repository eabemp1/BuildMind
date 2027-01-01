// QA ONLY: strict synthetic Auth + PostgREST adapter over disposable native SQL.
// No external DNS/transport beyond the internal Docker network.
import {createServer} from "node:https";
import {request as httpRequest} from "node:http";
import {readFileSync} from "node:fs";
import {generateKeyPairSync,randomUUID,sign,verify} from "node:crypto";
import pg from "pg";
const {Pool}=pg;
const db="https://bm-mission-auth-20270101.supabase.co", app="https://fixture-mission:38445";
const tls={key:readFileSync("/tls/key.pem"),cert:readFileSync("/tls/cert.pem")};
const dbPool=new Pool({host:"mission-db",port:5432,user:"postgres",password:"fixture-postgres-only",database:"postgres",max:8});
const ids={a:"aaaaaaaa-0000-4000-8000-000000000000",b:"bbbbbbbb-0000-4000-8000-000000000000"};
const emails={"a@fixture.invalid":ids.a,"b@fixture.invalid":ids.b};
const key=generateKeyPairSync("ec",{namedCurve:"P-256"}),kid="fixture-mission-jwt";
const jwk={...key.publicKey.export({format:"jwk"}),kid,alg:"ES256",use:"sig"};
const b64=x=>Buffer.from(JSON.stringify(x)).toString("base64url");
const sessions=new Map(), counts={password:0,user:0,jwks:0,forbidden:0,sourceFailure:0,rpc:{}};
let rejectSource=false;
const ownerFrom=token=>{
 if(!sessions.has(token))return null;
 try{const [h,p,s]=token.split(".");return verify("sha256",Buffer.from(h+"."+p),{key:key.publicKey,dsaEncoding:"ieee-p1363"},Buffer.from(s,"base64url"))?sessions.get(token):null;}catch{return null;}
};
function session(email){
 const uid=emails[email],now=Math.floor(Date.now()/1000),stamp=new Date().toISOString();
 const user={id:uid,email,aud:"authenticated",role:"authenticated",app_metadata:{provider:"email"},user_metadata:{},created_at:stamp,updated_at:stamp,email_confirmed_at:stamp,confirmed_at:stamp,is_anonymous:false,identities:[]};
 const raw=b64({alg:"ES256",kid,typ:"JWT"})+"."+b64({iss:db+"/auth/v1",sub:uid,email,aud:"authenticated",role:"authenticated",session_id:randomUUID(),iat:now,exp:now+3600,aal:"aal1",is_anonymous:false});
 const token=raw+"."+sign("sha256",Buffer.from(raw),{key:key.privateKey,dsaEncoding:"ieee-p1363"}).toString("base64url");
 sessions.set(token,user);return {access_token:token,refresh_token:"fixture-"+randomUUID(),expires_at:now+3600,expires_in:3600,token_type:"bearer",user};
}
const cors={"access-control-allow-origin":app,"access-control-allow-credentials":"true","access-control-allow-methods":"GET,POST,HEAD,OPTIONS","access-control-allow-headers":"authorization,apikey,x-client-info,x-supabase-api-version,content-type,prefer,range,range-unit,accept,accept-profile,content-profile","access-control-expose-headers":"content-range,range-unit"};
function json(res,status,data,headers={}){res.writeHead(status,{"content-type":"application/json",...cors,...headers});res.end(status===204?undefined:JSON.stringify(data));}
async function body(req){let n=0;const chunks=[];for await(const c of req){n+=c.length;if(n>32768)throw Error("oversized");chunks.push(c);}return JSON.parse(Buffer.concat(chunks).toString()||"{}");}
const bearer=req=>req.headers.authorization?.match(/^Bearer (.+)$/)?.[1]??"";
const uuid=x=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
const eq=(u,k)=>{const s=u.searchParams.get(k);return s?.startsWith("eq.")?s.slice(3):null;};
async function svc(sql,params=[]){
 const c=await dbPool.connect();
 try{await c.query("begin");await c.query("set local role service_role");const r=await c.query(sql,params);await c.query("commit");return r;
 }catch(e){await c.query("rollback").catch(()=>{});throw e;}finally{c.release();}
}
const procedures={
 start_work_mission:{sql:"select start_work_mission($1::uuid,$2::uuid,$3::uuid,$4::jsonb) as value",args:b=>[b.p_user,b.p_project,b.p_operation,JSON.stringify(b.p_request)]},
 act_work_mission:{sql:"select act_work_mission($1::uuid,$2::uuid,$3::uuid,$4::bigint,$5::uuid,$6::text) as value",args:b=>[b.p_user,b.p_project,b.p_id,b.p_revision,b.p_operation,b.p_action]},
 claim_work_mission:{sql:"select claim_work_mission($1::uuid[]) as value",args:b=>[b.p_users]},
 finish_work_mission:{sql:"select finish_work_mission($1::uuid,$2::uuid,$3::uuid,$4::bigint,$5::uuid,$6::text,$7::jsonb) as value",args:b=>[b.p_user,b.p_project,b.p_id,b.p_revision,b.p_lease,b.p_state,JSON.stringify(b.p_artifact)]}
};
async function control(req,res,u){
 if(bearer(req)!=="fixture-control-only")return json(res,403,{error:"control denied"});
 if(req.method==="POST"&&u.pathname==="/fixture/fail-source"){const v=await body(req);if(typeof v.enabled!=="boolean")return json(res,400,{error:"bad control"});rejectSource=v.enabled;return json(res,200,{ok:true});}
 if(req.method==="POST"&&u.pathname==="/fixture/expire-lease"){
  const v=await body(req);if(!uuid(v.id)||![ids.a,ids.b].includes(v.userId))return json(res,400,{error:"bad scope"});
  // Test-only simulated clock advance. No arbitrary SQL or hosted database access.
  const result=await dbPool.query("update work_missions set lease_until=now()-interval '1 second' where id=$1 and user_id=$2 and state='running'",[v.id,v.userId]);
  return json(res,200,{changed:result.rowCount});
 }
 if(req.method==="GET"&&u.pathname==="/fixture/audit"){
  const rows=(await dbPool.query("select id,user_id,project_id,state,revision,attempts,artifact is not null as has_packet from work_missions order by created_at,id")).rows;
  const hash=(await dbPool.query("select (select md5(jsonb_agg(to_jsonb(t) order by id)::text) from conversation_people t) as tracker, (select md5(jsonb_agg(to_jsonb(l) order by id)::text) from lead_results l) as leads")).rows[0];
  return json(res,200,{counts,rows,hash});
 }
 return json(res,404,{error:"unknown control"});
}
function output(req,res,rows,count){
 const range=rows.length?"0-"+(rows.length-1)+"/"+count:"*/"+count;
 if(req.method==="HEAD"){res.writeHead(200,{...cors,"content-range":range,"range-unit":"items"});return res.end();}
 const h={"content-range":range,"range-unit":"items"};
 if((req.headers.accept??"").includes("application/vnd.pgrst.object+json"))return rows.length===1?json(res,200,rows[0],h):json(res,406,{code:"PGRST116",message:"Expected single row",details:"The result contains "+rows.length+" rows"},h);
 return json(res,200,rows,h);
}
async function table(req,res,u,table,user,isService){
 if(!["GET","HEAD"].includes(req.method)){counts.forbidden++;return json(res,405,{error:"fixture read only"});}
 const owner=eq(u,"user_id"),project=eq(u,"project_id"),id=eq(u,"id"),status=eq(u,"status");
 if(!uuid(owner)||(!isService&&user?.id!==owner))return json(res,403,{error:"scope"});
 if(table==="projects"){
  if(id&&!uuid(id))return json(res,400,{error:"scope"});
  const rows=(await svc("select id,user_id,name,description,problem,target_users,startup_stage from projects where user_id=$1 and ($2::uuid is null or id=$2::uuid)",[owner,id])).rows;
  return output(req,res,rows,rows.length);
 }
 if(!isService||!uuid(project))return json(res,403,{error:"scope"});
 if(table==="work_missions"){
  if(id&&!uuid(id))return json(res,400,{error:"scope"});
  const rows=(await svc("select id,project_id,state,revision::integer as revision,request,attempts,artifact,reason,created_at,updated_at,expires_at from work_missions where user_id=$1 and project_id=$2 and ($3::uuid is null or id=$3::uuid) order by created_at desc limit 10",[owner,project,id])).rows;
  return output(req,res,rows,rows.length);
 }
 if(table==="conversation_people"||table==="lead_results"){
  if(rejectSource){counts.sourceFailure++;return json(res,503,{message:"synthetic interrupted source read"});}
  const expected=table==="conversation_people"?"to_contact":"saved";
  if(status!==expected)return json(res,403,{error:"scope"});
  const columns=table==="conversation_people"?"id,user_id,project_id,name,link,where_found,status":"id,user_id,project_id,lead_name,lead_url,payload,status";
  const count=Number((await svc("select count(*) as n from "+table+" where user_id=$1 and project_id=$2 and status=$3",[owner,project,status])).rows[0].n);
  const rows=(await svc("select "+columns+" from "+table+" where user_id=$1 and project_id=$2 and status=$3 order by updated_at desc,id limit 50",[owner,project,status])).rows;
  return output(req,res,rows,count);
 }
 counts.forbidden++;return json(res,404,{error:"unsupported fixture read"});
}
const provider=createServer(tls,async(req,res)=>{
 try{
  const u=new URL(req.url,db);
  if(u.pathname.startsWith("/fixture/"))return await control(req,res,u);
  if(req.method==="OPTIONS")return json(res,204,null);
  if(u.pathname==="/auth/v1/.well-known/jwks.json"){counts.jwks++;return json(res,200,{keys:[jwk]});}
  if(u.pathname==="/auth/v1/token"&&req.method==="POST"&&u.searchParams.get("grant_type")==="password"){
   const v=await body(req);if(!Object.hasOwn(emails,v.email)||v.password!=="synthetic-password-only")return json(res,400,{message:"invalid test identity"});
   counts.password++;return json(res,200,session(v.email));
  }
  const token=bearer(req),isService=token==="fixture-service",user=ownerFrom(token);
  if(u.pathname==="/auth/v1/user"&&req.method==="GET"){counts.user++;return user?json(res,200,user):json(res,401,{message:"invalid fixture token",code:"bad_jwt"});}
  if(u.pathname.startsWith("/rest/v1/rpc/")){
   const name=u.pathname.split("/").at(-1),p=Object.hasOwn(procedures,name)?procedures[name]:null;
   if(!isService||!p||req.method!=="POST"){counts.forbidden++;return json(res,403,{error:"unsupported RPC"});}
   const v=await body(req);counts.rpc[name]=(counts.rpc[name]??0)+1;
   const r=await svc(p.sql,p.args(v));return json(res,200,r.rows[0]?.value??null);
  }
  if(u.pathname.startsWith("/rest/v1/")&&(isService||user))return await table(req,res,u,u.pathname.split("/").at(-1),user,isService);
  counts.forbidden++;return json(res,404,{error:"unsupported fixture route"});
 }catch(e){console.error("Fixture adapter failure",e?.code??e?.name);return json(res,500,{error:"synthetic adapter failure"});}
});
await dbPool.query("select count(*) from work_missions");
const proxy=createServer(tls,(req,res)=>{
 const headers=Object.fromEntries(Object.entries(req.headers).filter(([k])=>!k.startsWith("x-forwarded-")&&k!=="forwarded"&&k!=="host"));
 const upstream=httpRequest({host:"bm-mission-app",port:8000,path:req.url,method:req.method,headers:{...headers,host:"0.0.0.0:8000","x-forwarded-host":"fixture-mission:38445","x-forwarded-proto":"https"}},out=>{res.writeHead(out.statusCode,out.headers);out.pipe(res);});
 upstream.on("error",()=>{if(!res.headersSent)res.writeHead(503);res.end();});req.pipe(upstream);
});
provider.listen(443,"0.0.0.0");proxy.listen(38445,"0.0.0.0");console.log("READY synthetic signed Auth, strict native SQL adapter, internal listener TLS proxy");
