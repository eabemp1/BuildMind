// Disposable test-only fixture for the exact functional+portable candidate.
// Runs only in a disposable CI runner with local-only app egress and intercepted browser requests. No real credentials, domains, providers or writes.
// Actual Next middleware and route handlers see a signed synthetic Supabase cookie,
// a TLS mock Auth/JWKS and PostgREST server. This is not a real hosted database.
import assert from "node:assert/strict";
import { createServer, request as httpsRequest } from "node:https";
import { request as httpRequest } from "node:http";
import { readFileSync } from "node:fs";
import { generateKeyPairSync, sign, verify, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";


const dbUrl="https://localhost:38843";
const origin="https://localhost:38845";
const tls={key:readFileSync(process.env.BM_QA_TLS_KEY),cert:readFileSync(process.env.BM_QA_TLS_CERT)};
const expectedSelects=new Set(["project_summaries","morning_briefings","agent_evidence","founder_intelligence_accuracy","founder_reflections","agent_runs","founder_missions","reflection_signals","projects","work_items","prepared_work","founder_context","subscriptions","customer_experiments","experiment_events","experiment_evidence","experiment_offers","milestones","demand_runs","user_behavior_state","tasks","founder_memory","users","reflections","checkins","notifications","project_stage_evidence","break_predictions","profiles","project_goals","monthly_reckonings","today_checkin_receipts","reflexion_learning_log","action_logs","score_history","activity_log","founder_cognition_cache","recommendation_lifecycle","founder_weekly_pattern","weekly_goals"]);
const scopes=new Map();
const rows=Object.fromEntries([...expectedSelects].map(n=>[n,[]]));
const at=new Date().toISOString();
for(const label of ["A","B","C","D"]){
  const userId=randomUUID(), projectId=randomUUID(), itemId=randomUUID(), experimentId=randomUUID(), demandId=randomUUID(), milestoneId=randomUUID();
  const action=label==="A"?"Interview three independent café owners about how they handle bookings.":label==="B"?"Ask four bookstore owners about last week’s reservations.":"Observe two independent shopkeepers using a notebook.";
  const user={id:userId,aud:"authenticated",role:"authenticated",email:label.toLowerCase()+"@fixture.invalid",app_metadata:{provider:"email"},user_metadata:{onboarding_completed:true,plan:"free"},created_at:label==="A"?at:new Date(Date.now()-45*86400000).toISOString(),updated_at:at,is_anonymous:false,identities:[]};
  const item={id:itemId,user_id:userId,project_id:projectId,kind:"survey",title:"Fixture "+label+" survey",status:"draft",updated_at:at,payload:{questions:["What did you learn?"]}};
  scopes.set(label,{userId,projectId,itemId,experimentId,demandId,milestoneId,action,user});
  rows.projects.push({id:projectId,user_id:userId,name:"Fixture "+label+" café bookings",title:"Fixture "+label+" café bookings",description:"Booking process practice app",problem:"How café owners currently manage bookings",target_users:"Independent café owners",startup_stage:"Validation",created_at:at,updated_at:at});
  rows.work_items.push(item);
  rows.prepared_work.push({id:randomUUID(),user_id:userId,project_id:projectId,kind:"outreach",task_text:"Fixture "+label+" draft",status:"prepared",outcome:null,updated_at:at,title:"Fixture "+label+" draft"});
  rows.customer_experiments.push({id:experimentId,user_id:userId,project_id:projectId,milestone_id:milestoneId,status:"running",stage:"Validation",goal:"Fixture "+label+" experiment",hypothesis:"Shops need booking reminders",audience:"Independent owners",plan:"Interview the owners",decision:null,decision_note:"",created_at:at,updated_at:at});
  rows.experiment_events.push({id:randomUUID(),experiment_id:experimentId,user_id:userId,who:"Fixture "+label+" interviewee",kind:label==="C"?"sent":"booked",detail:"Synthetic signed-in fixture",created_at:at,synthetic:false,corrects_id:null,work_item_id:null,conversation_person_id:null});
  rows.tasks.push({id:randomUUID(),user_id:userId,milestone_id:milestoneId,title:"Preserve actual founder evidence "+label,is_completed:true,status:"completed",notes:"Synthetic evidence, do not rewrite",created_at:at,completed_at:new Date(Date.now()-30*86400000).toISOString()});
  rows.users.push({id:userId,user_id:userId,onboarding_completed:true,created_at:at});
  rows.milestones.push({id:milestoneId,user_id:userId,project_id:projectId,title:"Fixture "+label+" stale goal",stage:"Validation",status:"in_progress",is_completed:false,order_index:1,created_at:new Date(Date.now()-40*86400000).toISOString(),updated_at:new Date(Date.now()-30*86400000).toISOString(),started_at:new Date(Date.now()-40*86400000).toISOString()});
  rows.demand_runs.push({id:demandId,user_id:userId,project_id:projectId,status:"done",created_at:at,input:{country:"Ghana",city:"Accra",customer:"Independent café owners",problem:"Learn existing process"},result:{headline:"Fixture "+label+" demand",signals:[]},error:null});
  rows.user_behavior_state.push({user_id:userId,key:"active_project_id",value:projectId,updated_at:at},{user_id:userId,key:"today_action_cache",value:{projectId,date:at.slice(0,10),data:{action}},updated_at:at});
}
// Mirror fixture is strictly read-only. No database DML is emulated.
for(const [label,u] of scopes){
  const count=label==="C"?0:8;
  for(let i=0;i<count;i++)rows.reflections.push({id:randomUUID(),user_id:u.userId,project_id:u.projectId,created_at:new Date(Date.now()-i*86400000-1000).toISOString(),today_action:i<4?"Send a customer email":"Fix the API bug",outcome:i<4?"blocked":i===7?null:"completed",note:"Recorded founder outcome"});
  rows.reflections.push({id:randomUUID(),user_id:u.userId,project_id:null,created_at:at,today_action:"Private unassigned legacy",outcome:"completed",note:"Legacy"});
  rows.reflections.push({id:randomUUID(),user_id:u.userId,project_id:u.projectId,created_at:at,today_action:"[test run] QA",outcome:"completed",note:"QA"});
}
const secondProject=randomUUID();
const primary=scopes.get("A");
rows.projects.push({...rows.projects.find(p=>p.id===primary.projectId),id:secondProject,name:"Second selected project",title:"Second selected project"});
for(let i=0;i<7;i++) rows.reflections.push({id:randomUUID(),user_id:primary.userId,project_id:secondProject,created_at:new Date(Date.now()-i*86400000-5000).toISOString(),today_action:"Write research notes",outcome:"completed",note:"Distinct project reports"});

const sparse=scopes.get("C");
const newbie=scopes.get("D");newbie.user.user_metadata={onboarding_completed:false,plan:"free"};
for(const table of Object.keys(rows))if(table!=="users")rows[table]=rows[table].filter(r=>r.user_id!==newbie.userId);
for(const record of rows.users.filter(r=>r.id===newbie.userId))record.onboarding_completed=false;
for(const table of ["work_items","prepared_work","customer_experiments","experiment_events","tasks","milestones","demand_runs","reflections"])rows[table]=rows[table].filter(r=>r.user_id!==sparse.userId);
for(const [label,u] of scopes)rows.founder_context.push({user_id:u.userId,tasks_completed_total:label==="C"?0:7,streak:label==="C"?0:3,momentum_score:label==="C"?0:32,quiet_days:[],days_inactive:0,trial_expired:false});
rows.project_summaries=rows.projects.map(p=>({...p,stage:p.startup_stage,last_activity:p.updated_at,project_id:p.id,milestones_total:0,milestones_completed:0}));
let writes=0;
const sqlTables=new Set();
const sqlRows=async()=>[];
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
  const value="sb-localhost-auth-token=base64-"+b64({access_token,refresh_token:"fixture-never-refreshed",expires_at:now+3600,expires_in:3600,token_type:"bearer",user:scopes.get(label).user});
  secrets.add(value);return value;
};
const cookies={A:cookie("A"),B:cookie("B"),C:cookie("C"),tampered:cookie("A",true)};
let authSuccess=0,authRejected=0,jwksReads=0;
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
  res.writeHead(status,{"content-type":"application/json","access-control-allow-origin":origin,"access-control-allow-credentials":"true","access-control-expose-headers":"content-range,range-unit",...headers});
  res.end(JSON.stringify(data));
}
async function filter(table,params,userId){
  let data=(sqlTables.has(table)?await sqlRows(table):rows[table]).filter(r=>!userId||r.user_id===userId);
  for(const [field,expr] of params){
    if(["select","order","limit","offset"].includes(field))continue;
    if(field==="or"){const m=expr.match(/^\(project_id\.eq\.([0-9a-f-]+),project_id\.is\.null\)$/);if(!m)throw Error("Unsupported fixture OR");data=data.filter(r=>r.project_id===m[1]||r.project_id==null);continue;}
    if(expr==="not.is.null")data=data.filter(r=>r[field]!=null);
    else if(expr==="is.null")data=data.filter(r=>r[field]==null);
    else if(expr.startsWith("gte."))data=data.filter(r=>String(r[field]??"")>=expr.slice(4));
    else if(expr.startsWith("lte."))data=data.filter(r=>String(r[field]??"")<=expr.slice(4));
    else if(expr.startsWith("lt."))data=data.filter(r=>String(r[field]??"")<expr.slice(3));
    else if(expr.startsWith("eq."))data=data.filter(r=>String(r[field])===expr.slice(3));
    else if(expr.startsWith("neq."))data=data.filter(r=>String(r[field])!==expr.slice(4));
    else if(expr.startsWith("in.(")&&expr.endsWith(")")){
      const values=expr.slice(4,-1).split(",").map(v=>v.replace(/^"|"$/g,""));
      data=data.filter(r=>values.includes(String(r[field])));
    } else throw Error("Unsupported fixture query");
  }
  const order=params.get("order")?.split(",")??[];
  if(order.length)data.sort((a,b)=>{for(const term of order){const [key,dir]=term.split(".");const x=String(a[key]??""),y=String(b[key]??"");const diff=x.localeCompare(y);if(diff)return dir==="desc"?-diff:diff}return 0});
  const total=data.length,limit=Number(params.get("limit")||total);
  return {total,data:data.slice(0,limit)};
}
const db=createServer(tls,async(req,res)=>{
  const u=new URL(req.url,dbUrl);
  if(req.method==="OPTIONS"){res.writeHead(204,{"access-control-allow-origin":origin,"access-control-allow-methods":"GET,HEAD,OPTIONS","access-control-allow-headers":req.headers["access-control-request-headers"]??"*","access-control-allow-credentials":"true"});return res.end();}

  if(!["GET","HEAD"].includes(req.method)){writes++;return send(res,403,{message:"Read only fixture"});}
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
    let {total,data}=await filter(table,u.searchParams,id);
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
 if(req.url.startsWith("/today"))console.log("PROXY REQ",req.url);
  const headers=Object.fromEntries(Object.entries(req.headers).filter(([k])=>!k.startsWith("x-forwarded-")&&k!=="forwarded"));
  const up=httpRequest({host:"127.0.0.1",port:38844,path:req.url,method:req.method,headers:{...headers,"x-forwarded-proto":"https"}},out=>{if(req.url.startsWith("/today"))console.log("PROXY RES",out.statusCode,out.headers.location??"");res.writeHead(out.statusCode,out.headers);out.pipe(res);});
  up.on("error",(e)=>{console.log("UP ERROR",e.code);if(!res.headersSent)res.writeHead(503);res.end();});req.pipe(up);
});
const listen=(s,p)=>new Promise((resolve,reject)=>{s.once("error",reject);s.listen(p,"127.0.0.1",resolve);});
const close=s=>new Promise(resolve=>{s.closeAllConnections?.();s.close(resolve);});


import {chromium} from "playwright";
import {spawn} from "node:child_process";
import {mkdirSync,writeFileSync} from "node:fs";
const resultDir=process.env.BM_QA_OUT;mkdirSync(resultDir,{recursive:true});
const today=at.slice(0,10);
let app,browser,blocked=0;
const audit=[];
const stubs=new Set(), blockedRequests=new Set(), pageErrors=[];
function cache(u){return {date:today,projectId:u.projectId,stage:"Validation",generatedAt:at,instance:"audit-instance",data:{action:u.action,message:"Ask each owner about their last booking and write down what they actually did.",why:"Evidence from conversations helps test whether the problem is worth solving.",time:"25 minutes",isAI:true,missionKind:"interview",missionLabel:"Talk to customers",firstStep:"Ask one owner how they handled their last booking.",doneWhen:"Record what the owners actually did.",platform:"in person"}}}
function stats(n){return {streak:n,maxStreak:n,checkInsDone:n,aiMessages:0,projectsCreated:1,reflectionsLogged:n,planUpgraded:false,venturesViewed:false,breakMyStartupUsed:false,reportViewed:false,shareUsed:false,daysActive:n};}
const safeActualSet=new Set(["/api/work/items","/api/experiments","/api/leads","/api/founder-context/mirror","/api/pricing","/api/work/voice","/api/health","/api/reflections/saved","/api/progress/recorded"]);
function response(endpoint,u,empty){
 const n=empty?0:7;
 if(endpoint==="/api/user/behavior-state")return {ok:true,values:{active_project_id:u?.projectId,today_action_cache:u?cache(u):null,install_prompt_shown:true,tour_state:{status:"skipped",step:0,at,v:1}}};
 if(endpoint==="/api/billing/status")return {ok:true,authenticated:!!u,plan:"free",basePlan:"free",trial:{active:false,expired:false,daysRemaining:0,endsAt:null,durationDays:7},billingProvider:null,billingStatus:"free",currentPeriodEnd:null,cancelAtPeriodEnd:false};
 if(["/api/plan","/api/user/plan"].includes(endpoint))return {ok:true,plan:"free"};
 if(endpoint==="/api/ai/usage-status")return {ok:true,monthlyUsed:0,monthlyLimit:30,unlimited:false};
 if(endpoint==="/api/today/pinned")return {ok:true,pin:null};
 if(endpoint==="/api/founder-memory")return {ok:true,data:{briefing_dismissed_date:today}};
 if(endpoint==="/api/founder-context/snapshot")return {ok:true,data:{momentum:n?32:0,momentumDelta:0,calibrating:!n,streak:n?3:0,activeDaysThisWeek:n?2:0,daysElapsedThisWeek:4,activeDaysLastWeekSamePoint:n?1:0,completedToday:false,weekDays:[]}};
 if(endpoint==="/api/recovery-mode")return {ok:true,recoveryActive:false,offerInactivityRecovery:false};
 if(endpoint==="/api/achievements")return {ok:true,ids:n?["streak_1","streak_3"]:[],records:n?[{achievement_id:"streak_1",unlocked_at:at},{achievement_id:"streak_3",unlocked_at:at}]:[],stats:stats(n)};
 if(endpoint==="/api/break-runs")return {ok:true,runs:[]};
 if(endpoint==="/api/integrations/status")return {ok:true,integrations:[]};
 if(endpoint==="/api/progress/milestones/cue")return {cue:null};
 if(endpoint==="/api/notifications")return {ok:true,notifications:[]};
 if(endpoint==="/api/radar")return {ok:true,items:[]};
 if(endpoint==="/api/founder-context/mirror/summary")return {ok:false,reason:"fixture-no-model"};
 if(endpoint==="/api/stage/readiness"||endpoint.includes("stage-readiness"))return {ok:true,data:{shouldPrompt:false}};
 return {ok:false,error:"Synthetic audit fixture has no implementation for this endpoint"};
}

const evidence=[];
function fixtureLead(id,name,country="Ghana",city="Accra"){
 return {id,lead_name:name,lead_kind:"business",lead_url:"https://fixture.invalid/"+id,status:"saved",channel:null,country,city,created_at:at,payload:{tier:"ready",location:"confirmed",source:"page",where:city,why_fit:"Fictional fixture only",evidence:"Synthetic evidence, not a real business",first_message:"Synthetic draft, not sent.",contact:{kind:"email"},contact_source_url:"https://fixture.invalid/contact",how_to_reach:"Synthetic public contact"}};
}
async function hit(locator){
 await locator.scrollIntoViewIfNeeded();
 const result=await locator.evaluate(e=>{const r=e.getBoundingClientRect(),target=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return {reachable:!!target&&(e===target||e.contains(target)),top:r.top,bottom:r.bottom};});
 assert.ok(result.reachable,JSON.stringify(result));return result;
}
async function restoreDisclosure(summary,details,open){
 await summary.focus();await summary.press(open?"Enter":"Space");
 assert.equal(await details.evaluate(e=>e.open),open);
}
try{
 await listen(db,38843);await listen(proxy,38845);
 const env={PATH:process.env.PATH,HOME:"/tmp",NODE_ENV:"production",NEXT_TELEMETRY_DISABLED:"1",NEXT_PUBLIC_APP_URL:origin,APP_URL:origin,NEXT_PUBLIC_SUPABASE_URL:dbUrl,NEXT_PUBLIC_SUPABASE_ANON_KEY:"fixture-public",SUPABASE_SERVICE_ROLE_KEY:"fixture-service",GROQ_API_KEY:"fixture-never-used",BM_JOBS:"off",CRON_SECRET:"fixture-only-no-jobs-0000000000000000",PORT:"38844",HOSTNAME:"127.0.0.1",OPENAI_FIRST:"off",AI_DAILY_CEILING:"0",POLAR_LIVE_BILLING:"false",PAYSTACK_PAYMENT_PAUSED:"true",BUILDMIND_MCP_ENABLED:"0",BM_FOUNDER_FIXTURE_EGRESS:"loopback",NODE_EXTRA_CA_CERTS:process.env.BM_QA_TLS_CERT,NODE_OPTIONS:"--require="+process.cwd()+"/.qa/customers-viewport-egress.cjs"};
 app=spawn(process.execPath,["node_modules/next/dist/bin/next","start","-H","127.0.0.1","-p","38844"],{env,stdio:["ignore","pipe","pipe"]});
 for(const stream of [app.stdout,app.stderr])stream.on("data",d=>{const t=d.toString();if(t.includes("BM_FIXTURE_EGRESS_BLOCKED")||t.includes("BM_EXPECTED_FAKE_GROQ_DENIED"))blocked++;console.log("APP",t.slice(0,200));});
 for(let i=0;i<100;i++){try{const r=await fetch("http://127.0.0.1:38844/ocr/worker.min.js");if(r.status===200||r.status===404){await r.body.cancel();break}}catch{} if(i===99)throw Error("server startup");await delay(300);}
 browser=await chromium.launch({headless:true,args:["--disable-gpu","--no-sandbox","--disable-dev-shm-usage","--no-proxy-server","--ignore-certificate-errors","--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1"]});
 for(const [label,identity] of [["first-use","C"],["returning","A"]]){
  for(const [device,width,height] of [["narrow",320,740],["mobile",390,844],["desktop",1440,900]]){
   for(const theme of ["light","dark"]){
    const u=scopes.get(identity),empty=identity==="C",name=label+"-"+device+"-"+theme;
    const savedOneoff={name:"Fixture saved brief",what:"A fictional bookstore reservation tool."};
    const searches=[],websiteReads=[];let readCount=0,projectCompleted=false,oneoffCompleted=false,failedOnce=false;
    const ctx=await browser.newContext({viewport:{width,height},deviceScaleFactor:1,colorScheme:theme,ignoreHTTPSErrors:true,bypassCSP:true,timezoneId:"UTC",isMobile:width<500,hasTouch:width<500,serviceWorkers:"block"});
    const [cookieName,value]=cookies[identity].split("=");await ctx.addCookies([{name:cookieName,value,url:origin,secure:true,httpOnly:false}]);
    await ctx.addInitScript(({owner,project,cache,empty,theme})=>{
      if(sessionStorage.getItem("audit-seeded"))return;sessionStorage.setItem("audit-seeded","1");
      localStorage.setItem("bm_theme",theme);localStorage.setItem("bm_active_user_id",owner);localStorage.setItem("bm_ui_mode","pro");
      localStorage.setItem("bm_u:"+owner+":buildmind_active_project_id",project);
      localStorage.setItem("bm_u:"+owner+":buildmind_tour_seen","1");
      localStorage.setItem("bm_u:"+owner+":bm_tour_v3",JSON.stringify({status:"skipped",step:0,at:new Date().toISOString(),v:1}));
      localStorage.setItem("bm_u:"+owner+":bm_install_prompt_shown_"+owner,"1");
      localStorage.setItem("bm_u:"+owner+":bm_tasks_completed_total",empty?"0":"7");
      localStorage.setItem("bm_u:"+owner+":bm_today_action_cache_"+owner,JSON.stringify(cache));
      localStorage.setItem("bm_u:"+owner+":bm_today_action_cache_ts_"+owner,Date.now().toString());
      if(!empty)localStorage.setItem("bm_find_customers_"+project,JSON.stringify({country:"Ghana",city:"Accra",customer:"Independent café owners"}));
      localStorage.setItem("bm_find_customers_oneoff_fixture saved brief",JSON.stringify({country:"Kenya",city:"Nairobi",customer:"Bookstore owners"}));
    },{owner:u.userId,project:u.projectId,cache:cache(u),empty,theme});
    await ctx.route("**/*",async route=>{
      const req=route.request(),url=new URL(req.url());
      if(![origin,dbUrl].includes(url.origin)){blockedRequests.add("external");return route.abort();}
      const fulfill=(body,status=200)=>route.fulfill({status,contentType:"application/json",body:JSON.stringify(body)});
      if(url.origin===origin&&url.pathname==="/api/leads"&&req.method()==="GET"){
       readCount++;
       if(url.searchParams.get("scope")==="oneoff"){
         const brief=url.searchParams.get("brief");
         const saved=brief===savedOneoff.name;
         return fulfill({ok:true,working:[],oneoffs:[savedOneoff],leads:saved?[fixtureLead("oneoff","Synthetic separate bookstore prospect","Kenya","Nairobi")]:[],run:oneoffCompleted?{id:"oneoff-run",status:"done",lead_count:0,reason:"No local prospect to verify in this fictional one-off test.",error:null}:null});
       }
       assert.equal(url.searchParams.get("projectId"),u.projectId);
       const leads=empty?[]:[fixtureLead("saved","Synthetic saved café prospect")];
       return fulfill({ok:true,working:[],oneoffs:[savedOneoff],leads,run:projectCompleted?{id:"project-run",status:"done",lead_count:leads.length,reason:empty?"No local prospect to verify in Accra yet (synthetic fixture).":"Synthetic check complete; review the saved prospect.",error:null}:null});
      }
      if(url.origin===origin&&url.pathname==="/api/leads/find"&&req.method()==="POST"){
       const input=req.postDataJSON();searches.push(input);
       if(input.brief){oneoffCompleted=true;return fulfill({ok:true});}
       if(!empty&&!failedOnce){failedOnce=true;return fulfill({ok:false,code:"search_status_unavailable"},503);}
       projectCompleted=true;return fulfill({ok:true});
      }
      if(url.origin===origin&&url.pathname==="/api/leads/website"&&req.method()==="POST"){
       websiteReads.push(req.postDataJSON());return fulfill({ok:true,name:"Fictional imported name",description:"Synthetic imported public homepage context."});
      }
      if(url.origin===origin&&url.pathname.startsWith("/api/")){
       if(!["GET","HEAD","OPTIONS"].includes(req.method())){blockedRequests.add(req.method()+" synthetic");return fulfill({ok:false,error:"Read-only synthetic fixture"},409);}
       if(url.pathname==="/api/demand")return fulfill({ok:true,run:null});
       if(url.pathname==="/api/signal-links")return fulfill({ok:true,links:[]});
       const body=response(url.pathname,u,empty);return fulfill(body,body.ok===false?503:200);
      }
      if(!["GET","HEAD","OPTIONS"].includes(req.method())){blockedRequests.add(req.method()+" local");return route.abort();}
      return route.continue();
    });
    const page=await ctx.newPage();const errors=[];page.on("pageerror",e=>errors.push(e.message.slice(0,180)));
    try{
      const nav=await page.goto(origin+"/customers",{waitUntil:"domcontentloaded",timeout:30000});
      assert.equal(nav.status(),200);assert.equal(new URL(page.url()).pathname,"/customers");
      await page.getByRole("heading",{name:"Find customers",exact:true}).waitFor({timeout:25000});
      const product=page.getByRole("combobox",{name:"Product",exact:true}), audience=page.getByLabel(/^Who are your customers/),country=page.getByLabel(/^Country \(required\)/),city=page.getByLabel(/^City or area/);
      const action=page.getByRole("button",{name:"Find my first customers",exact:true});
      const details=page.locator("details").filter({has:page.locator("#customer-website")});
      const summary=details.locator("summary");
      await product.waitFor({timeout:25000});await page.waitForFunction(id=>document.querySelector("#customer-product")?.value==="p:"+id,u.projectId,{timeout:20000});
      await audience.waitFor({timeout:10000});await city.waitFor({timeout:10000});
      assert.equal(await details.evaluate(e=>e.open),false);assert.equal(await page.locator("#customer-website").isVisible(),false);
      assert.equal(await page.evaluate(()=>document.documentElement.classList.contains("light-mode")),theme==="light");
      if(empty){assert.equal(await country.inputValue(),"");assert.equal(await action.isDisabled(),true);}
      else{
       await page.getByText("Synthetic saved café prospect",{exact:true}).waitFor({timeout:10000});
       assert.equal(await country.inputValue(),"Ghana");assert.equal(await city.inputValue(),"Accra");assert.equal(await audience.inputValue(),"Independent café owners");
      }
      await page.getByRole("heading",{name:"Do people here already want this?"}).waitFor({timeout:10000});
      await delay(200);
      const initial=await page.evaluate(()=>{
       const p=(sel)=>{const e=document.querySelector(sel),r=e.getBoundingClientRect();return {top:r.top,bottom:r.bottom}};
       const labels=[...document.querySelectorAll("label")];
       const inputFor=(re)=>labels.find(l=>re.test(l.textContent)).querySelector("input");
       const r=e=>{const q=e.getBoundingClientRect();return {top:q.top,bottom:q.bottom}};
       const b=[...document.querySelectorAll("button")].find(x=>x.textContent.trim()==="Find my first customers");
       return {audience:r(inputFor(/^Who are your customers/)),country:r(inputFor(/^Country/)),city:r(inputFor(/^City or area/)),cta:r(b),summary:r(document.querySelector("#customer-website").closest("details").querySelector("summary")),width:innerWidth,scrollWidth:document.documentElement.scrollWidth,height:innerHeight};
      });
      assert.ok(initial.audience.top<initial.country.top+1 && initial.country.top<=initial.city.top && initial.city.bottom<=initial.cta.top+1 && initial.cta.bottom<=initial.summary.top+1,JSON.stringify(initial));
      assert.ok(initial.cta.bottom<=height+1,JSON.stringify(initial));
      assert.ok(initial.scrollWidth<=width+1,JSON.stringify(initial));
      await page.screenshot({path:resultDir+"/"+name+"-primary.png",animations:"disabled"});
      await audience.fill("Independent café owners");await country.fill("Ghana");await city.fill("Accra");
      await action.waitFor({timeout:10000});await page.waitForFunction(()=>[...document.querySelectorAll("button")].some(b=>b.textContent.trim()==="Find my first customers"&&!b.disabled),null,{timeout:15000});
      await product.focus();await page.keyboard.press("Tab");assert.equal(await audience.evaluate(e=>e===document.activeElement),true);
      await page.keyboard.press("Tab");assert.equal(await country.evaluate(e=>e===document.activeElement),true);
      await page.keyboard.press("Tab");assert.equal(await city.evaluate(e=>e===document.activeElement),true);
      await page.keyboard.press("Tab");assert.equal(await action.evaluate(e=>e===document.activeElement),true);
      await restoreDisclosure(summary,details,true);
      await page.locator("#customer-website").fill("fixture.invalid");
      assert.equal(websiteReads.length,0);assert.equal(searches.length,0);
      await restoreDisclosure(summary,details,false);assert.equal(await audience.inputValue(),"Independent café owners");
      await hit(action);await action.click();
      if(!empty){
       await page.getByRole("button",{name:"Retry loading saved results"}).waitFor({timeout:10000});
       assert.equal(await action.isDisabled(),true);await page.getByText("Synthetic saved café prospect",{exact:true}).waitFor({timeout:10000});
       const before=readCount;await page.getByRole("button",{name:"Retry loading saved results"}).click();
       await page.waitForFunction(()=>[...document.querySelectorAll("button")].some(b=>b.textContent.trim()==="Find my first customers"&&!b.disabled),null,{timeout:10000});
       assert.equal(searches.length,1);assert.ok(readCount>before);
       await action.click();
       await page.getByText("Synthetic check complete; review the saved prospect.",{exact:true}).waitFor({timeout:10000});
      }else await page.getByText(/No local prospect to verify in Accra yet/).waitFor({timeout:10000});
      assert.deepEqual(searches[0],{projectId:u.projectId,country:"Ghana",city:"Accra",customer:"Independent café owners",more:false});
      assert.equal(searches.length,empty?1:2);assert.equal(websiteReads.length,0);
      await page.screenshot({path:resultDir+"/"+name+"-results.png",animations:"disabled"});
      // Existing saved one-off selection uses its own location/audience and never leaks project results.
      await product.selectOption("o:fixture saved brief");
      await page.getByText("Synthetic separate bookstore prospect",{exact:true}).waitFor({timeout:10000});
      assert.equal(await country.inputValue(),"Kenya");assert.equal(await city.inputValue(),"Nairobi");assert.equal(await audience.inputValue(),"Bookstore owners");
      assert.equal(await page.getByText("Synthetic saved café prospect",{exact:true}).count(),0);
      // Manual one-off name stays visible/required. Public website only fills empty description by explicit click.
      await product.selectOption("new");
      const oneoffName=page.getByLabel(/^Product name/),oneoffWhat=page.getByLabel(/^What it does/);
      await oneoffName.fill("Manual fictional brief");await page.waitForFunction(()=>document.querySelector("#customer-website")!==null);
      assert.equal(await oneoffWhat.inputValue(),"");assert.equal(await details.evaluate(e=>e.open),false);
      await restoreDisclosure(summary,details,true);
      await page.locator("#customer-website").fill("example.invalid");assert.equal(websiteReads.length,0);
      await page.getByRole("button",{name:"Read website",exact:true}).click();
      await page.getByText(/Website read\. Only empty fields/).waitFor({timeout:10000});
      assert.equal(await oneoffName.inputValue(),"Manual fictional brief");assert.equal(await oneoffWhat.inputValue(),"Synthetic imported public homepage context.");
      assert.deepEqual(websiteReads,[{website:"example.invalid"}]);
      await restoreDisclosure(summary,details,false);
      await audience.fill("Local shop owners");await country.fill("Ghana");await city.fill("Kumasi");
      await page.waitForFunction(()=>[...document.querySelectorAll("button")].some(b=>b.textContent.trim()==="Find my first customers"&&!b.disabled),null,{timeout:10000});
      await hit(action);await action.click();
      await page.getByText(/No local prospect to verify in this fictional one-off test/).waitFor({timeout:10000});
      assert.deepEqual(searches.at(-1),{brief:{name:"Manual fictional brief",what:"Synthetic imported public homepage context."},country:"Ghana",city:"Kumasi",customer:"Local shop owners",more:false});
      assert.equal(await page.getByText("Synthetic separate bookstore prospect",{exact:true}).count(),0);
      await product.selectOption("p:"+u.projectId);
      await page.waitForFunction(()=>[...document.querySelectorAll("label")].some(l=>/^Country/.test(l.textContent)&&l.querySelector("input")?.value==="Ghana"),null,{timeout:10000});
      assert.equal(await audience.inputValue(),"Independent café owners");assert.equal(await city.inputValue(),"Accra");
      assert.equal(await page.getByLabel(/^Product name/).count(),0);
      if(!empty)await page.getByText("Synthetic saved café prospect",{exact:true}).waitFor({timeout:10000});
      const finalOverflow=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
      assert.equal(finalOverflow,0);assert.deepEqual(errors,[]);
      evidence.push({scenario:name,initial,searches:searches.length,websiteReads:websiteReads.length,readCount,retry:!empty,keyboardDisclosure:true,focusOrder:true,savedScope:true,oneoff:true,errorCount:errors.length,finalOverflow});
      console.log("PASS",name,JSON.stringify({ctaBottom:initial.cta.bottom,viewport:height,searches:searches.length,websiteReads:websiteReads.length,retry:!empty,finalOverflow}));
    }catch(error){console.log("FIXTURE FAILURE",name,String(error).slice(0,300),await page.locator("main").innerText().catch(()=>"").then(t=>t.slice(0,1800)));await page.screenshot({path:resultDir+"/"+name+"-failure.png",animations:"disabled"}).catch(()=>{});throw error;}finally{await ctx.close();}
   }
  }
 }
 assert.equal(evidence.length,12);assert.equal(writes,0);assert.equal(blocked,0);assert.ok(authSuccess+jwksReads>0);
 console.log("RESULT",JSON.stringify({cases:evidence.length,authSuccess,jwksReads,writes,providerEgressBlocked:blocked,syntheticSearches:evidence.reduce((n,x)=>n+x.searches,0),syntheticWebsiteReads:evidence.reduce((n,x)=>n+x.websiteReads,0),externalOrWriteAttemptsBlocked:[...blockedRequests]}));
} finally {writeFileSync(resultDir+"/audit.json",JSON.stringify({cases:evidence,authSuccess,jwksReads,writes,blocked,blockedRequests:[...blockedRequests]},null,2));await browser?.close();app?.kill("SIGTERM");await close(proxy);await close(db);}
