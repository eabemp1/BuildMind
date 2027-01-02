// Synthetic, local-only Auth/PostgREST and TLS reverse proxy. No production
// credentials or domains. Upstream Host intentionally models the private listener.
import assert from "node:assert/strict";
import { createServer } from "node:https";
import { request as httpRequest } from "node:http";
import { readFileSync } from "node:fs";
import { createHash,generateKeyPairSync,randomUUID,sign,verify } from "node:crypto";

const app="https://fixture-supabase:38445", db="https://bm-auth-fixture-20270101.supabase.co";
const tls={key:readFileSync("/tls/key.pem"),cert:readFileSync("/tls/cert.pem")};
const uid=randomUUID(),pid=randomUUID(),now=new Date().toISOString();
const user={id:uid,aud:"authenticated",role:"authenticated",email:"qa@fixture.invalid",email_confirmed_at:now,confirmed_at:now,app_metadata:{provider:"email"},user_metadata:{onboarding_completed:false,plan:"free"},created_at:now,updated_at:now,is_anonymous:false,identities:[]};
let project=null; let completed=false;
const {privateKey,publicKey}=generateKeyPairSync("ec",{namedCurve:"P-256"}),kid="fixture-es256";
const jwk={...publicKey.export({format:"jwk"}),kid,alg:"ES256",use:"sig"};
const b64=v=>Buffer.from(JSON.stringify(v)).toString("base64url");
const sessions=new Set(),revoked=new Set(),codes=new Map();
const count={password:0,pkce:0,authorize:0,logout:0,ownerEventsNoop:0,deniedMutation:0,created:0,authUpdates:0,userUpdates:0,contextUpdates:0,memorySeeds:0};
const cors={"access-control-allow-origin":app,"access-control-allow-credentials":"true","access-control-allow-private-network":"true","access-control-allow-methods":"GET,HEAD,POST,PUT,PATCH,OPTIONS","access-control-allow-headers":"authorization,apikey,x-client-info,x-supabase-api-version,content-type,prefer,range,range-unit,accept,accept-profile,content-profile","access-control-expose-headers":"content-range,range-unit"};
function json(res,status,data,headers={}) {
  res.writeHead(status,{"content-type":"application/json",...cors,...headers});
  res.end(status===204?undefined:JSON.stringify(data));
}
async function body(req){const chunks=[];let bytes=0;for await(const c of req){bytes+=c.length;if(bytes>65536)throw Error("oversized");chunks.push(c);}return JSON.parse(Buffer.concat(chunks).toString()||"{}");}
function session(){
  const time=Math.floor(Date.now()/1000),raw=b64({alg:"ES256",kid,typ:"JWT"})+"."+b64({iss:db+"/auth/v1",sub:uid,aud:"authenticated",role:"authenticated",session_id:randomUUID(),iat:time,exp:time+3600,is_anonymous:false});
  const token=raw+"."+sign("sha256",Buffer.from(raw),{key:privateKey,dsaEncoding:"ieee-p1363"}).toString("base64url");
  sessions.add(token);
  return {access_token:token,refresh_token:"synthetic-"+randomUUID(),expires_at:time+3600,expires_in:3600,token_type:"bearer",user};
}
function bearer(req){return req.headers.authorization?.match(/^Bearer (.+)$/)?.[1]??"";}
function signed(req) {
  const token=bearer(req);if(!sessions.has(token)||revoked.has(token))return false;
  try {const [h,p,s]=token.split(".");return verify("sha256",Buffer.from(h+"."+p),{key:publicKey,dsaEncoding:"ieee-p1363"},Buffer.from(s,"base64url"));}catch{return false;}
}
const provider=createServer(tls,async(req,res)=>{
 try {
  const u=new URL(req.url,db);
  if(u.pathname.startsWith("/auth/v1/")) console.log("AUTH_FIXTURE",req.method,u.pathname,u.searchParams.get("grant_type")??"");
  if(req.method==="OPTIONS")return json(res,204,null);
  if(u.pathname==="/fixture/audit")return json(res,200,{...count,project:project?{id:project.id,user_id:project.user_id,name:project.name,description:project.description,biggest_blocker:project.biggest_blocker??null}:null,completed});
  if(u.pathname==="/auth/v1/.well-known/jwks.json")return json(res,200,{keys:[jwk]});
  if(u.pathname==="/auth/v1/token"&&req.method==="POST"){
    const v=await body(req);
    if(u.searchParams.get("grant_type")==="password"){
      if(v.email!==user.email||v.password!=="fixture-password-not-real")return json(res,400,{msg:"Invalid synthetic login"});
      count.password++;return json(res,200,session());
    }
    if(u.searchParams.get("grant_type")==="pkce"){
      const challenge=codes.get(v.auth_code);
      if(!challenge||typeof v.code_verifier!=="string"||createHash("sha256").update(v.code_verifier).digest("base64url")!==challenge)return json(res,400,{msg:"Invalid synthetic PKCE"});
      codes.delete(v.auth_code);count.pkce++;return json(res,200,session());
    }
    return json(res,400,{msg:"Unexpected synthetic grant"});
  }
  if(u.pathname==="/auth/v1/authorize"){
    const redirect=new URL(u.searchParams.get("redirect_to")??"https://invalid.invalid");
    const challenge=u.searchParams.get("code_challenge");
    if(redirect.origin!==app||redirect.pathname!=="/auth/callback"||!challenge)return json(res,400,{msg:"Wrong synthetic callback"});
    const code=randomUUID();codes.set(code,challenge);redirect.searchParams.set("code",code);count.authorize++;
    res.writeHead(302,{location:redirect.toString(),...cors});return res.end();
  }
  if(u.pathname==="/auth/v1/user"){
    if(!signed(req))return json(res,401,{message:"Invalid synthetic session",code:"bad_jwt"});
    if(req.method==="PUT"){
      const v=await body(req);const d=v.data;
      assert.ok(project&&d&&Object.keys(d).every(k=>["onboarding_completed","full_name"].includes(k)));
      if(d.onboarding_completed!==undefined)assert.equal(d.onboarding_completed,true);
      if(d.full_name!==undefined)assert.equal(d.full_name,"Ama");
      Object.assign(user.user_metadata,d);count.authUpdates++;
    }else assert.equal(req.method,"GET");
    return json(res,200,user);
  }
  if(u.pathname==="/auth/v1/logout"&&req.method==="POST"){
    if(!signed(req))return json(res,401,{message:"Invalid synthetic session"});
    revoked.add(bearer(req));count.logout++;return json(res,204,null);
  }
  if(!u.pathname.startsWith("/rest/v1/"))return json(res,404,{message:"Unknown isolated endpoint"});
  const name=u.pathname.split("/").at(-1),svc=bearer(req)==="fixture-service";
  if(!svc&&!signed(req))return json(res,403,{message:"Synthetic owner required"});
  if(name==="owner_events"&&req.method==="PATCH"&&svc){count.ownerEventsNoop++;return json(res,200,[]);}
  if(!["GET","HEAD"].includes(req.method)){
    if(!svc&&signed(req)){
      const v=await body(req);
      const row=Array.isArray(v)&&v.length===1?v[0]:v;
      if(name==="projects"&&req.method==="POST"&&!project){
        assert.equal(row.user_id,uid); assert.equal(row.name,"Cedar"); assert.equal(row.title,"Cedar");
        assert.equal(row.description,"Cedar helps independent tutors reschedule missed lessons.");
        assert.equal(row.problem,row.description);assert.equal(row.startup_stage,"Building the first version");
        assert.equal(row.target_users,"");assert.equal(row.biggest_blocker??null,null);
        project={...row,id:pid,created_at:now,updated_at:now};count.created++;
        return json(res,201,(req.headers.accept??"").includes("application/vnd.pgrst.object+json")?project:[project],{"content-range":"0-0/1"});
      }
      if(project&&name==="users"&&req.method==="PATCH"&&u.searchParams.get("id")==="eq."+uid){
        assert.deepEqual(row,{onboarding_completed:true});completed=true;count.userUpdates++;return json(res,204,null);
      }
      if(project&&name==="founder_context"&&req.method==="PATCH"&&u.searchParams.get("user_id")==="eq."+uid){
        assert.ok(Object.keys(row).every(k=>["startup_summary","current_stage","last_active"].includes(k)));count.contextUpdates++;return json(res,204,null);
      }
      if(project&&name==="founder_memory"&&req.method==="POST"&&row.user_id===uid){
        count.memorySeeds++;return json(res,204,null);
      }
    }
    count.deniedMutation++;return json(res,405,{message:"Unexpected synthetic mutation"});
  }
  let data=[];
  if(name==="projects"&&(!u.searchParams.has("user_id")||u.searchParams.get("user_id")==="eq."+uid))data=project?[project]:[];
  if(name==="subscriptions")data=[{user_id:uid,provider:"polar",plan:"free",status:"canceled",current_period_end:null}];
  if(name==="users")data=[{id:uid,email:user.email,onboarding_completed:completed}];
  if(name==="profiles")data=[{id:uid,email:user.email,full_name:"Synthetic Founder"}];
  if(name==="founder_context")data=[{user_id:uid,trial_expired:true,timezone_offset:0}];
  if(name==="user_behavior_state")data=project?[{user_id:uid,key:"active_project_id",value:pid,updated_at:now}]:[];
  if(name==="user_behavior_state"&&u.searchParams.has("key")){
    const filter=u.searchParams.get("key");if(filter.startsWith("eq."))data=data.filter(r=>r.key===filter.slice(3));else if(filter.startsWith("in.("))data=data.filter(r=>filter.includes(r.key));
  }
  const contentRange=data.length?"0-"+(data.length-1)+"/"+data.length:"*/0";
  if(req.method==="HEAD"){res.writeHead(200,{"content-range":contentRange,"range-unit":"items",...cors});return res.end();}
  if((req.headers.accept??"").includes("application/vnd.pgrst.object+json"))return data.length===1?json(res,200,data[0],{"content-range":contentRange}):json(res,406,{code:"PGRST116",message:"Expected single row",details:"The result contains "+data.length+" rows"});
  return json(res,200,data,{"content-range":contentRange});
 }catch{return json(res,500,{message:"Synthetic server failed"});}
});
const proxy=createServer(tls,(req,res)=>{
 const headers=Object.fromEntries(Object.entries(req.headers).filter(([k])=>!k.startsWith("x-forwarded-")&&k!=="forwarded"&&k!=="host"));
 if(req.url.startsWith("/auth")||req.url.startsWith("/api/auth")) console.log("PUBLIC_ROUTE",req.method,new URL(req.url,app).pathname);
 const upstream=httpRequest({host:"bm-auth-origin-app",port:8000,path:req.url,method:req.method,headers:{...headers,host:"0.0.0.0:8000","x-forwarded-host":"fixture-supabase:38445","x-forwarded-proto":"https"}},out=>{if(out.statusCode>=300&&out.statusCode<400&&out.headers.location){const target=new URL(out.headers.location,app);console.log("PUBLIC_REDIRECT",out.statusCode,target.origin,target.pathname);}res.writeHead(out.statusCode,out.headers);out.pipe(res);});
 upstream.on("error",()=>{if(!res.headersSent)res.writeHead(503);res.end();});req.pipe(upstream);
});
provider.listen(443,"0.0.0.0");proxy.listen(38445,"0.0.0.0");
console.log("READY isolated TLS mock and private-listener reverse proxy");
