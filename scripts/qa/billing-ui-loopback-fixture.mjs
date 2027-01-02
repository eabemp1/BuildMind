// QA-only signed Auth and strict read-only PostgREST fixture. No real provider.
import {createServer} from "node:https";
import {request as httpRequest} from "node:http";
import {readFileSync} from "node:fs";
import {generateKeyPairSync,randomUUID,sign,verify} from "node:crypto";
const db="https://bm-billing-ui-fixture.supabase.co",app="https://fixture-billing-ui:38445";
const tls={key:readFileSync("/tls/key.pem"),cert:readFileSync("/tls/cert.pem")};
const A="aaaaaaaa-0000-4000-8000-000000000000",B="bbbbbbbb-0000-4000-8000-000000000000",C="cccccccc-0000-4000-8000-000000000000";
const P="aaaaaaaa-1111-4111-8111-111111111111",Q="bbbbbbbb-1111-4111-8111-111111111111",E="eeeeeeee-1111-4111-8111-111111111111";
const emails={"one@fixture.invalid":A,"two@fixture.invalid":B,"free@fixture.invalid":C};
const rows=[{id:P,user_id:A,name:"Owner A project",description:"Owner A context",problem:"Owner A problem",target_users:"Owner A customers",startup_stage:"Validation"},
{id:Q,user_id:B,name:"PRIVATE_OWNER_B",description:"Owner B context",problem:"Owner B problem",target_users:"Owner B customers",startup_stage:"Growth"},{id:"cccccccc-1111-4111-8111-111111111111",user_id:C,name:"Synthetic billing project",description:"Fixture only",problem:"Synthetic",target_users:"Synthetic",startup_stage:"Validation"}];
const {privateKey,publicKey}=generateKeyPairSync("ec",{namedCurve:"P-256"}),kid="fixture-billing-ui";
const jwk={...publicKey.export({format:"jwk"}),kid,alg:"ES256",use:"sig"},sessions=new Map();
const counts={password:0,user:0,jwks:0,planRead:0,projectRead:0,projectError:0,contextFallback:0,forbidden:0,forbiddenRpc:0,forbiddenMutation:0};
const b64=x=>Buffer.from(JSON.stringify(x)).toString("base64url");
function session(email){
 const uid=emails[email],now=Math.floor(Date.now()/1000),stamp=new Date().toISOString();
 const user={id:uid,email,aud:"authenticated",role:"authenticated",app_metadata:{provider:"email"},user_metadata:{},created_at:stamp,updated_at:stamp,email_confirmed_at:stamp,confirmed_at:stamp,is_anonymous:false,identities:[]};
 const raw=b64({alg:"ES256",kid,typ:"JWT"})+"."+b64({iss:db+"/auth/v1",sub:uid,email,aud:"authenticated",role:"authenticated",session_id:randomUUID(),iat:now,exp:now+3600,aal:"aal1",is_anonymous:false});
 const token=raw+"."+sign("sha256",Buffer.from(raw),{key:privateKey,dsaEncoding:"ieee-p1363"}).toString("base64url");
 sessions.set(token,user);return {access_token:token,refresh_token:"synthetic-"+randomUUID(),expires_at:now+3600,expires_in:3600,token_type:"bearer",user};
}
function signed(token){
 if(!sessions.has(token))return null;
 try{const [a,b,c]=token.split(".");return verify("sha256",Buffer.from(a+"."+b),{key:publicKey,dsaEncoding:"ieee-p1363"},Buffer.from(c,"base64url"))?sessions.get(token):null;}catch{return null;}
}
const cors={"access-control-allow-origin":app,"access-control-allow-credentials":"true","access-control-allow-methods":"GET,POST,HEAD,OPTIONS","access-control-allow-headers":"authorization,apikey,x-client-info,x-supabase-api-version,content-type,prefer,range,range-unit,accept,accept-profile,content-profile","access-control-expose-headers":"content-range,range-unit"};
function json(res,status,data,headers={}){res.writeHead(status,{"content-type":"application/json",...cors,...headers});res.end(status===204?undefined:JSON.stringify(data));}
async function body(req){let n=0;const chunks=[];for await(const c of req){n+=c.length;if(n>8192)throw Error("oversized");chunks.push(c);}return JSON.parse(Buffer.concat(chunks).toString()||"{}");}
const bearer=req=>req.headers.authorization?.match(/^Bearer (.+)$/)?.[1]??"";
const eq=(u,k)=>{const s=u.searchParams.get(k);return s?.startsWith("eq.")?s.slice(3):null;};
function output(req,res,data){
 const range=data.length?"0-"+(data.length-1)+"/"+data.length:"*/0";
 const headers={"content-range":range,"range-unit":"items"};
 if(req.method==="HEAD"){res.writeHead(200,{...cors,...headers});return res.end();}
 if((req.headers.accept??"").includes("application/vnd.pgrst.object+json"))return data.length===1?json(res,200,data[0],headers):json(res,406,{code:"PGRST116",message:"Expected single row",details:"The result contains "+data.length+" rows"},headers);
 return json(res,200,data,headers);
}
const fixture=createServer(tls,async(req,res)=>{
 try{
  const u=new URL(req.url,db);
  if(req.method==="OPTIONS")return json(res,204,null);
  if(u.pathname==="/fixture/audit"&&bearer(req)==="fixture-control-only")return json(res,200,counts);
  if(u.pathname==="/auth/v1/.well-known/jwks.json"){counts.jwks++;return json(res,200,{keys:[jwk]});}
  if(u.pathname==="/auth/v1/token"&&req.method==="POST"&&u.searchParams.get("grant_type")==="password"){
   const v=await body(req);if(!Object.hasOwn(emails,v.email)||v.password!=="fixture-password-only")return json(res,400,{message:"invalid fixture credentials"});
   counts.password++;return json(res,200,session(v.email));
  }
  const token=bearer(req),user=signed(token),service=token==="fixture-service";
  if(u.pathname==="/auth/v1/user"&&req.method==="GET"){counts.user++;return user?json(res,200,user):json(res,401,{message:"invalid fixture token",code:"bad_jwt"});}
  if(u.pathname.startsWith("/rest/v1/rpc/")){counts.forbiddenRpc++;counts.forbidden++;return json(res,403,{message:"Quota/RPC not allowed during negative scope tests"});}
  if(u.pathname.startsWith("/rest/v1/")&&(service||user)){
   if(!["GET","HEAD"].includes(req.method)){counts.forbiddenMutation++;counts.forbidden++;return json(res,405,{message:"Fixture read only"});}
   const owner=eq(u,"user_id"),id=eq(u,"id"),table=u.pathname.split("/").at(-1),cols=u.searchParams.get("select")??"";
   if(![A,B,C].includes(owner)||(!service&&owner!==user.id)){counts.forbidden++;return json(res,403,{message:"Fixture scope"});}
   if(table==="projects"){
    counts.projectRead++;
    if(id===E){counts.projectError++;return json(res,503,{code:"PGRST000",message:"PRIVATE_DB_ERROR_MUST_NOT_LEAK"});}
    return output(req,res,rows.filter(r=>r.user_id===owner&&(!id||r.id===id)));
   }
   if(table==="founder_context"){
    if(cols.includes("startup_summary")){counts.contextFallback++;return output(req,res,[{startup_summary:"ACCOUNT_FALLBACK_MUST_NOT_RUN",current_stage:"Idea"}]);}
    counts.planRead++;return output(req,res,[{trial_ends_at:null,trial_expired:true}]);
   }
   if(table==="subscriptions"){
    counts.planRead++;return output(req,res,owner===C?[]:[{plan:"builder",status:"active",current_period_end:new Date(Date.now()+86400000).toISOString(),grace_period_ends_at:null}]);
   }
  }
  counts.forbidden++;return json(res,404,{message:"Unsupported fixture endpoint"});
 }catch{counts.forbidden++;return json(res,500,{message:"Synthetic fixture error"});}
});
const proxy=createServer(tls,(req,res)=>{
 const headers=Object.fromEntries(Object.entries(req.headers).filter(([k])=>!k.startsWith("x-forwarded-")&&k!=="forwarded"&&k!=="host"));
 const upstream=httpRequest({host:"bm-billing-ui-app",port:8000,path:req.url,method:req.method,headers:{...headers,host:"0.0.0.0:8000","x-forwarded-host":"fixture-billing-ui:38445","x-forwarded-proto":"https"}},out=>{res.writeHead(out.statusCode,out.headers);out.pipe(res);});
 upstream.on("error",()=>{if(!res.headersSent)res.writeHead(503);res.end();});req.pipe(upstream);
});
fixture.listen(443,"0.0.0.0");proxy.listen(38445,"0.0.0.0");console.log("READY synthetic signed Auth and billing UI read-only fixture");
