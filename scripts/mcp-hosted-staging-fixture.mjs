// Hosted disposable staging fixture; never import into application routes.
import {createHash,randomBytes} from "node:crypto";
import {createClient} from "@supabase/supabase-js";
import {createServerClient} from "@supabase/ssr";
export const STAGING_URL="https://aivqbmgecuwrhwqstnbz.supabase.co";
export const STAGING_ISSUER="https://localhost:38445/api/mcp-issuer";
// Finite, redaction-safe pre-init diagnostic codes. Never forward an upstream
// message, environment value, file contents, stack trace or credential.
export const HOSTED_PREFLIGHT_CODES=Object.freeze([
  "HOSTED_CONTEXT_MISMATCH","HOSTED_STAGING_URL_MISMATCH","MISSING_STAGING_PUBLISHABLE_KEY",
  "INVALID_STAGING_PUBLISHABLE_KEY_FORMAT","MISSING_STAGING_SECRET","INVALID_STAGING_SECRET_FORMAT",
  "UNEXPECTED_INHERITED_CREDENTIAL","HOSTED_RUN_ID_INVALID","HOSTED_SMOKE_OPTIONS_INVALID",
  "HOSTED_ENV_FILE_PRESENT","HOSTED_BUILD_FILES_UNAVAILABLE","HOSTED_BUILD_PUBLIC_CONFIG_MISMATCH",
  "HOSTED_TEMP_DIRECTORY_UNAVAILABLE","HOSTED_PREINIT_UNKNOWN",
]);
export class HostedPreflightError extends Error {
  constructor(code){super(HOSTED_PREFLIGHT_CODES.includes(code)?code:"HOSTED_PREINIT_UNKNOWN");this.code=this.message;}
}
export function hostedPreflightCode(error){
  return error instanceof HostedPreflightError&&HOSTED_PREFLIGHT_CODES.includes(error.code)?error.code:"HOSTED_PREINIT_UNKNOWN";
}
const gate=(ok,code)=>{if(!ok)throw new HostedPreflightError(code);};
const check=(ok,label)=>{if(!ok)throw Error(label);};
const success=(r,label)=>{check(!r.error,label);return r;};
function uuid(label){const h=createHash("sha256").update(label).digest("hex");return `${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`;}
export function stagingIdentity(runId,attempt){
  check(/^\d{1,20}$/.test(runId??"")&&/^\d{1,4}$/.test(attempt??""),"invalid run identity");
  const run=`bm-mcp-${runId}-${attempt}`;
  return {run,emails:[`${run}-a@fixture.invalid`,`${run}-b@fixture.invalid`],users:[uuid(run+"-user-a"),uuid(run+"-user-b")],projects:[uuid(run+"-project-a"),uuid(run+"-project-b")],milestone:uuid(run+"-milestone"),evidence:uuid(run+"-evidence")};
}
export function validateStagingEnvironment(e){
  gate(e.BM_HOSTED_STAGING_APPROVED==="aivqbmgecuwrhwqstnbz"&&e.GITHUB_ACTIONS==="true"&&e.GITHUB_REPOSITORY==="eabemp1/BuildMind"&&e.GITHUB_REF==="refs/heads/test/mcp-hosted-staging-http-20261230-mobile"&&e.GITHUB_EVENT_NAME==="push"&&e.GITHUB_RUN_ATTEMPT==="1","HOSTED_CONTEXT_MISMATCH");
  gate(e.NEXT_PUBLIC_SUPABASE_URL===STAGING_URL,"HOSTED_STAGING_URL_MISMATCH");
  gate(typeof e.NEXT_PUBLIC_SUPABASE_ANON_KEY==="string"&&e.NEXT_PUBLIC_SUPABASE_ANON_KEY.length>0,"MISSING_STAGING_PUBLISHABLE_KEY");
  gate(/^sb_publishable_[A-Za-z0-9_-]+$/.test(e.NEXT_PUBLIC_SUPABASE_ANON_KEY),"INVALID_STAGING_PUBLISHABLE_KEY_FORMAT");
  gate(typeof e.BM_STAGING_TEMP_SECRET==="string"&&e.BM_STAGING_TEMP_SECRET.length>0,"MISSING_STAGING_SECRET");
  gate(/^sb_secret_[A-Za-z0-9_-]+$/.test(e.BM_STAGING_TEMP_SECRET),"INVALID_STAGING_SECRET_FORMAT");
  gate(!e.SUPABASE_SERVICE_ROLE_KEY&&!e.GROQ_API_KEY&&!e.OPENAI_API_KEY&&!e.GITHUB_TOKEN,"UNEXPECTED_INHERITED_CREDENTIAL");
  gate(/^\d{1,20}$/.test(e.GITHUB_RUN_ID??""),"HOSTED_RUN_ID_INVALID");
  return stagingIdentity(e.GITHUB_RUN_ID,e.GITHUB_RUN_ATTEMPT);
}
function scopedFetch(input,init){
  const url=new URL(input instanceof Request?input.url:input);
  check(url.origin===STAGING_URL&&(url.pathname.startsWith("/auth/v1/")||url.pathname.startsWith("/rest/v1/")),"forbidden fetch target");
  return fetch(input,{...init,redirect:"error",signal:AbortSignal.timeout(15000)});
}
export function createHostedFixture(env,track){
  const identity=validateStagingEnvironment(env), publicKey=env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const opts={global:{fetch:scopedFetch},auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
  const db=createClient(STAGING_URL,track(env.BM_STAGING_TEMP_SECRET),opts), anon=createClient(STAGING_URL,publicKey,opts);
  let owners=[],exclusive=false,started=false;
  const recovery=new Map(identity.users.map((id,i)=>[id,identity.emails[i]]));
  const startWindow=Math.floor(Date.now()/60000)*60-60;
  const rateKeys=()=>owners.flatMap(u=>[`mcp-read:${u}`,`mcp-link:${u}`,`mcp-issuer:browser:${u}`]);
  const issuerTables=["chatgpt_mcp_grants","chatgpt_mcp_link_attempts","chatgpt_mcp_issuer_families","chatgpt_mcp_issuer_objects"];
  const issuerFilter=q=>q.eq("issuer",STAGING_ISSUER), owned=q=>q.in("user_id",owners);
  const absent=r=>r.error?.status===404||r.error?.code==="user_not_found";
  async function exactCount(q,label){const r=success(await q,label);check(Number.isInteger(r.count),label);return r.count;}
  const count=(t,filter)=>exactCount(filter(db.from(t).select("*",{head:true,count:"exact"})),"count "+t);
  async function preflight(){
    for(const id of identity.users)check(absent(await db.auth.admin.getUserById(id)),"fixture Auth collision or authorization failed");
    for(const [t,id] of [["milestones",identity.milestone],["project_stage_evidence",identity.evidence]])check(await count(t,q=>q.eq("id",id))===0,"fixture collision");
    check(await count("projects",q=>q.in("id",identity.projects))===0,"project collision");
    for(const t of issuerTables)check(await count(t,issuerFilter)===0,"existing loopback issuer rows");
    check(await count("ip_rate_limits",q=>q.eq("key","mcp-issuer:global"))===0,"existing global issuer limiter; stop");
    for(const q of [
      db.from("projects").select("id,name,title,startup_stage,current_mrr,updated_at",{head:true,count:"exact"}).in("id",identity.projects),
      db.from("milestones").select("id,title,status,stage",{head:true,count:"exact"}).eq("id",identity.milestone),
      db.from("tasks").select("milestone_id,is_completed,milestones!inner(project_id,user_id)",{head:true,count:"exact"}).in("milestones.project_id",identity.projects),
      db.from("reflections").select("id,confidence,outcome,created_at",{head:true,count:"exact"}).in("project_id",identity.projects),
      db.from("project_stage_evidence").select("id,evidence_type,from_stage,to_stage",{head:true,count:"exact"}).eq("id",identity.evidence)
    ])check(await exactCount(q,"tool schema")===0,"unexpected fixture data");
    exclusive=true;
  }
  async function create(id,email){
    const password=track(randomBytes(36).toString("base64url")+"!1aA");
    owners.push(id); // A lost response is recoverable by this exact ID.
    const r=await db.auth.admin.createUser({id,email,password,email_confirm:true,app_metadata:{buildmind_staging_fixture:identity.run}});
    const u=r.data?.user;
    check(!r.error&&u?.id,"synthetic Auth create unconfirmed");
    if(u.id!==id&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(u.id)&&u.email===email&&u.app_metadata?.buildmind_staging_fixture===identity.run){recovery.set(u.id,email);owners.push(u.id);}
    check(u.id===id&&u.email===email&&u.app_metadata?.buildmind_staging_fixture===identity.run,"unexpected synthetic Auth identity");
    return {id,email,password};
  }
  async function signIn(u){
    const jar=new Map();
    const client=createServerClient(STAGING_URL,publicKey,{global:{fetch:scopedFetch},cookies:{
      getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll(items){for(const item of items){if(!item.value||item.options?.maxAge===0)jar.delete(item.name);else{track(item.value);jar.set(item.name,item.value);}}}
    }});
    const {data,error}=await client.auth.signInWithPassword({email:u.email,password:u.password});
    check(!error&&data.user?.id===u.id&&data.session?.access_token&&data.session?.refresh_token,"GoTrue password sign-in");
    track(data.session.access_token);track(data.session.refresh_token);
    check(jar.size>0&&(await client.auth.getUser()).data.user?.id===u.id,"SSR cookie and verified Auth user");
    const claims=await client.auth.getClaims();
    check(!claims.error&&claims.data?.claims.sub===u.id&&typeof claims.data?.claims.session_id==="string","GoTrue signed claims");
    return {client,sessionId:claims.data.claims.session_id,cookie:track([...jar].map(([k,v])=>`${k}=${v}`).join("; "))};
  }
  async function setup(){
    await preflight();
    const a=await create(identity.users[0],identity.emails[0]),b=await create(identity.users[1],identity.emails[1]);
    check(await count("projects",owned)===0,"unexpected initial project");
    const [PA,PB]=identity.projects;
    success(await db.from("projects").insert([{id:PA,user_id:a.id,name:"Founder A fixture project",title:"Founder A fixture project",startup_stage:"Validation",current_mrr:0},{id:PB,user_id:b.id,name:"Founder B fixture project",title:"Founder B fixture project",startup_stage:"Idea",current_mrr:0}]),"fixture projects");
    const date=new Date().toISOString();
    success(await db.from("user_behavior_state").insert({user_id:a.id,key:"today_action_cache",value:{date:date.slice(0,10),generatedAt:date,projectId:PA,stage:"Validation",data:{action:"Interview five consenting synthetic founders",why:"Test a synthetic hypothesis",time:"15 minutes"}}}),"fixture saved action");
    success(await db.from("milestones").insert({id:identity.milestone,user_id:a.id,project_id:PA,title:"Synthetic validation milestone",stage:"Validation",status:"completed",is_completed:true}),"fixture milestone");
    success(await db.from("project_stage_evidence").insert({id:identity.evidence,user_id:a.id,project_id:PA,from_stage:"Validation",to_stage:"MVP",evidence_type:"founder_judgment",judgment_text:"Synthetic judgment; no real traction"}),"fixture evidence");
    const aa=await signIn(a),bb=await signIn(b),switched=await signIn(a);
    check(aa.sessionId!==switched.sessionId,"distinct browser sessions");
    for(const [s,expected] of [[aa,PA],[bb,PB]]){
      const r=success(await s.client.from("projects").select("id").in("id",[PA,PB]),"owner scope");
      check(r.data?.length===1&&r.data[0].id===expected,"PostgREST RLS owner isolation");
    }
    const deny=await anon.from("projects").select("id").in("id",[PA,PB]);
    check(deny.error?.code==="42501"||(!deny.error&&deny.data?.length===0),"anonymous RLS");
    for(const c of [anon,aa.client])check((await c.from("chatgpt_mcp_grants").select("user_id").eq("user_id",a.id)).error?.code==="42501","grant ACL");
    console.log("PASS: real GoTrue sign-ins and PostgREST RLS isolation");
    return {A:a.id,B:b.id,PA,PB,cookies:{A:aa.cookie,B:bb.cookie,switched:switched.cookie}};
  }
  async function cleanup(){
    if(!exclusive)return;
    let failed=false;const attempt=async(fn)=>{try{await fn();}catch{failed=true;}};
    // Reverify marker and email (including a lost create response) before any deletion.
    const verified=[];
    for(const id of owners)await attempt(async()=>{const r=await db.auth.admin.getUserById(id);if(absent(r)){verified.push(id);return;}const u=r.data?.user;check(!r.error&&u?.id===id&&u.email===recovery.get(id)&&u.app_metadata?.buildmind_staging_fixture===identity.run,"unexpected cleanup owner");verified.push(id);});
    owners=verified;
    if(owners.length){
      for(const [t,filter] of [["project_stage_evidence",q=>q.eq("id",identity.evidence)],["user_behavior_state",q=>q.eq("key","today_action_cache")],["milestones",q=>q.eq("id",identity.milestone)],["projects",q=>q.in("id",identity.projects)]])
        await attempt(async()=>success(await filter(db.from(t).delete()).in("user_id",owners),"exact fixture delete"));
      for(const u of owners)await attempt(async()=>{const r=await db.auth.admin.deleteUser(u,false);check(!r.error||absent(r),"Auth fixture delete");});
      for(const t of [...issuerTables,"chatgpt_mcp_issuer_accounts","user_behavior_state","projects","milestones","project_stage_evidence"])
        await attempt(async()=>check(await count(t,owned)===0,"remaining fixture owner rows"));
      for(const u of owners)await attempt(async()=>check(absent(await db.auth.admin.getUserById(u)),"Auth cleanup unverified"));
    }
    if(started)await attempt(async()=>success(await db.from("chatgpt_mcp_issuer_objects").delete().eq("issuer",STAGING_ISSUER),"delete exclusive issuer objects"));
    for(const t of issuerTables)await attempt(async()=>check(await count(t,issuerFilter)===0,"remaining loopback issuer rows"));
    if(rateKeys().length)await attempt(async()=>success(await db.from("ip_rate_limits").delete().in("key",rateKeys()),"exact fixture limiter delete"));
    if(started)await attempt(async()=>success(await db.from("ip_rate_limits").delete().eq("key","mcp-issuer:global").gte("window_start",startWindow),"new exclusive staging window delete"));
    if(rateKeys().length)await attempt(async()=>check(await count("ip_rate_limits",q=>q.in("key",rateKeys()))===0,"remaining fixture limiter rows"));
    await attempt(async()=>check(await count("ip_rate_limits",q=>q.eq("key","mcp-issuer:global"))===0,"remaining global limiter rows"));
    check(!failed,"independent exact-run cleanup audit required");
    console.log("PASS: exact-run Auth and fixture records absent");
  }
  return {setup,cleanup,identity,markRuntimeStarted(){check(exclusive,"exclusive staging not verified");started=true;},
    grants:id=>count("chatgpt_mcp_grants",q=>q.eq("user_id",id).eq("issuer",STAGING_ISSUER)),
    async subject(id){return success(await db.from("chatgpt_mcp_issuer_accounts").select("subject").eq("user_id",id).single(),"fixture subject").data.subject;}
  };
}
