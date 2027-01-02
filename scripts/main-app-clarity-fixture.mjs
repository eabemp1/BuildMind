// Synthetic, local-only main-app UI Auth/PostgREST and TLS reverse proxy. No production
// credentials or domains. Upstream Host intentionally models the private listener.
import assert from "node:assert/strict";
import { createServer } from "node:https";
import { request as httpRequest } from "node:http";
import { readFileSync } from "node:fs";
import { createHash,generateKeyPairSync,randomUUID,sign,verify } from "node:crypto";

const app="https://fixture-supabase:38445", db="https://bm-auth-fixture-20270101.supabase.co";
const tls={key:readFileSync("/tls/key.pem"),cert:readFileSync("/tls/cert.pem")};
const uid=randomUUID(),pid=randomUUID(),now=new Date().toISOString();
const user={id:uid,aud:"authenticated",role:"authenticated",email:"qa@fixture.invalid",email_confirmed_at:now,confirmed_at:now,app_metadata:{provider:"email"},user_metadata:{onboarding_completed:true,plan:"free"},created_at:now,updated_at:now,is_anonymous:false,identities:[]};
const project={id:pid,user_id:uid,name:"Cedar Scheduling",title:"Cedar Scheduling",description:"Synthetic UI fixture only: booking reminders for small shops",problem:"Reduce missed bookings",target_users:"Independent shop owners",startup_stage:"Validation",created_at:now,updated_at:now};
const second={...project,id:randomUUID(),name:"Field Notes",title:"Field Notes",description:"Synthetic second project",startup_stage:"Idea"};
const milestones=[{id:randomUUID(),project_id:pid,user_id:uid,title:"Interview potential customers",stage:"Validation",status:"pending",order_index:0},{id:randomUUID(),project_id:second.id,user_id:uid,title:"Understand customer problems",stage:"Idea",status:"pending",order_index:0}];
const tasks=[{id:randomUUID(),milestone_id:milestones[0].id,user_id:uid,title:"Ask three shop owners what they tried to reduce missed bookings",is_completed:false,created_at:now},{id:randomUUID(),milestone_id:milestones[0].id,user_id:uid,title:"Record one recent observation",is_completed:false,created_at:now},{id:randomUUID(),milestone_id:milestones[1].id,user_id:uid,title:"Outline the problem",is_completed:true,created_at:now},{id:randomUUID(),milestone_id:milestones[1].id,user_id:uid,title:"Validate the customer segment",is_completed:false,created_at:now}];
const matches=(key,value,u)=>{const filter=u.searchParams.get(key);return !filter||filter===`eq.${value}`||(filter.startsWith("in.(")&&filter.slice(4,-1).split(",").includes(value));};
const {privateKey,publicKey}=generateKeyPairSync("ec",{namedCurve:"P-256"}),kid="fixture-es256";
const jwk={...publicKey.export({format:"jwk"}),kid,alg:"ES256",use:"sig"};
const b64=v=>Buffer.from(JSON.stringify(v)).toString("base64url");
const sessions=new Set(),revoked=new Set(),codes=new Map();
const count={password:0,pkce:0,authorize:0,logout:0,ownerEventsNoop:0,deniedMutation:0};
const cors={"access-control-allow-origin":app,"access-control-allow-credentials":"true","access-control-allow-private-network":"true","access-control-allow-methods":"GET,HEAD,POST,PATCH,OPTIONS","access-control-allow-headers":"authorization,apikey,x-client-info,x-supabase-api-version,content-type,prefer,range,range-unit,accept,accept-profile,content-profile","access-control-expose-headers":"content-range,range-unit"};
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
  if(u.pathname==="/fixture/audit")return json(res,200,count);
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
  if(u.pathname==="/auth/v1/user")return signed(req)?json(res,200,user):json(res,401,{message:"Invalid synthetic session",code:"bad_jwt"});
  if(u.pathname==="/auth/v1/logout"&&req.method==="POST"){
    if(!signed(req))return json(res,401,{message:"Invalid synthetic session"});
    revoked.add(bearer(req));count.logout++;return json(res,204,null);
  }
  if(!u.pathname.startsWith("/rest/v1/"))return json(res,404,{message:"Unknown isolated endpoint"});
  const name=u.pathname.split("/").at(-1),svc=bearer(req)==="fixture-service";
  if(!svc&&!signed(req))return json(res,403,{message:"Synthetic owner required"});
  if(name==="owner_events"&&req.method==="PATCH"&&svc){count.ownerEventsNoop++;return json(res,200,[]);}
  if(!["GET","HEAD"].includes(req.method)){count.deniedMutation++;return json(res,405,{message:"Fixture is read-only"});}
  let data=[];
  if(name==="projects")data=[project,second].filter(p=>matches("user_id",uid,u)&&matches("id",p.id,u));
  if(name==="milestones")data=milestones.filter(m=>matches("user_id",uid,u)&&matches("project_id",m.project_id,u)&&matches("id",m.id,u));
  if(name==="tasks")data=tasks.filter(t=>matches("user_id",uid,u)&&matches("milestone_id",t.milestone_id,u)&&matches("id",t.id,u));
  if(name==="subscriptions")data=[{user_id:uid,provider:"polar",plan:"free",status:"canceled",current_period_end:null}];
  if(name==="profiles")data=[{id:uid,email:user.email,full_name:"Synthetic Founder"}];
  if(name==="founder_context")data=[{user_id:uid,trial_expired:true,timezone_offset:0}];
  if(name==="user_behavior_state")data=[
    {user_id:uid,key:"active_project_id",value:pid,updated_at:now},
    {user_id:uid,key:"today_action_cache",value:{projectId:pid,date:now.slice(0,10),stage:"Validation",instance:"fixture-instance",data:{action:"Ask 3 founders what they tried to reduce missed bookings",message:"What did you try the last time a customer missed a booking?",why:"Before building a new reminder, learn how customers currently handle missed bookings. This evidence can help you decide whether reminders address the underlying problem.",time:"15 min",platform:"LinkedIn",isAI:true,firstStep:"Pick one shop owner and ask about a missed booking last week.",missionLabel:"Customer discovery",missionReasons:["You are testing the problem, not selling a solution.","The next useful input is a real example from a customer."],doneWhen:"Record one concrete customer example and the workaround they used.",intelligence:{generated_at:now,current_goal:"Understand the booking problem",top_signals:[],what_changed:["A problem to explore has been saved."],founder_model:{strengths:[],avoidance_patterns:[],operating_windows:[],confidence:0},strategy:{stated_priorities:[],observed_priorities:[],contradictions:[]},decision:{top_candidate:{expected_evidence:"One real example of a missed booking and the workaround the customer used.",why_it_beats_alternatives:"Customer evidence comes before building a feature."}}}},generatedAt:now},updated_at:now}
  ];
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
