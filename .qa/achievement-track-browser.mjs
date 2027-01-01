// Disposable test-only fixture for the exact functional+portable candidate.
// Runs only in a disposable CI runner with an app loopback-only outbound guard and browser egress blocked. No real credentials, domains, providers or writes.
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

const evidence=[];
function cache(u){return {date:today,projectId:u.projectId,stage:"Validation",generatedAt:at,instance:"test",data:{action:u.action,message:"Synthetic",why:"Synthetic",time:"25 minutes",isAI:false}}}
function response(endpoint,u,identity){
 const empty=identity==="C", earned=identity==="B", n=empty?0:7;
 if(endpoint==="/api/achievements"){
   const ids=empty?[]:earned?["ai_first","ai_10","ai_50"]:["streak_1","streak_3","tasks_25"];
   return {ok:true,ids,records:ids.map(achievement_id=>({achievement_id,unlocked_at:at})),stats:{streak:n,maxStreak:n,checkInsDone:n,aiMessages:earned?50:0,projectsCreated:empty?0:1,reflectionsLogged:n,planUpgraded:false,venturesViewed:false,breakMyStartupUsed:false,reportViewed:false,shareUsed:false,daysActive:n}};
 }
 if(endpoint==="/api/user/behavior-state")return {ok:true,values:{active_project_id:u?.projectId,install_prompt_shown:true,tour_state:{status:"skipped",step:0,at,v:1}}};
 if(endpoint==="/api/billing/status")return {ok:true,authenticated:true,plan:"free",basePlan:"free",trial:{active:false,expired:false,daysRemaining:0,endsAt:null,durationDays:7},billingProvider:null,billingStatus:"free",currentPeriodEnd:null,cancelAtPeriodEnd:false};
 if(["/api/plan","/api/user/plan"].includes(endpoint))return {ok:true,plan:"free"};
 if(endpoint==="/api/ai/usage-status")return {ok:true,monthlyUsed:0,monthlyLimit:30,unlimited:false};
 if(endpoint==="/api/notifications")return {ok:true,notifications:[]};
 if(endpoint==="/api/founder-memory")return {ok:true,data:{briefing_dismissed_date:today}};
 return {ok:false,error:"Read-only synthetic fixture"};
}
async function verifyCard(page,title,level,status,state,extra){
  const card=page.locator(".ach-track").filter({has:page.getByRole("heading",{name:title,exact:true})});
  await card.getByText(level,{exact:true}).waitFor({timeout:20000});
  await card.getByText(status,{exact:true}).waitFor({timeout:20000});
  assert.equal(await card.count(),1);
  assert.equal(await card.getAttribute("data-state"),state);
  if(extra) await card.getByText(extra,{exact:true}).waitFor({timeout:10000});
  return card;
}
try {
 await listen(db,38843);await listen(proxy,38845);
 const env={PATH:process.env.PATH,HOME:"/tmp",NODE_ENV:"production",NEXT_TELEMETRY_DISABLED:"1",NEXT_PUBLIC_APP_URL:origin,APP_URL:origin,NEXT_PUBLIC_SUPABASE_URL:dbUrl,NEXT_PUBLIC_SUPABASE_ANON_KEY:"fixture-public",SUPABASE_SERVICE_ROLE_KEY:"fixture-service",GROQ_API_KEY:"fixture-never-used",BM_JOBS:"off",CRON_SECRET:"fixture-only-no-jobs-0000000000000000",PORT:"38844",HOSTNAME:"127.0.0.1",OPENAI_FIRST:"off",AI_DAILY_CEILING:"0",POLAR_LIVE_BILLING:"false",PAYSTACK_PAYMENT_PAUSED:"true",BUILDMIND_MCP_ENABLED:"0",BM_FOUNDER_FIXTURE_EGRESS:"loopback",NODE_EXTRA_CA_CERTS:process.env.BM_QA_TLS_CERT,NODE_OPTIONS:"--require="+process.cwd()+"/.qa/achievement-track-egress.cjs"};
 app=spawn(process.execPath,["node_modules/next/dist/bin/next","start","-H","127.0.0.1","-p","38844"],{env,stdio:["ignore","pipe","pipe"]});
 for(const stream of [app.stdout,app.stderr])stream.on("data",d=>{const t=d.toString();if(t.includes("BM_FIXTURE_EGRESS_BLOCKED")||t.includes("BM_EXPECTED_FAKE_GROQ_DENIED"))blocked++;console.log("APP",t.slice(0,200));});
 for(let i=0;i<100;i++){try{const r=await fetch("http://127.0.0.1:38844/ocr/worker.min.js");if(r.status===200||r.status===404){await r.body.cancel();break}}catch{} if(i===99)throw Error("server startup");await delay(300);}
 browser=await chromium.launch({headless:true,args:["--disable-gpu","--no-sandbox","--disable-dev-shm-usage","--no-proxy-server","--ignore-certificate-errors","--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1"]});
 for(const [label,identity] of [["empty","C"],["partial","A"],["earned","B"]]){
  for(const [device,width,height] of [["desktop",1440,900],["mobile",390,844]]){
   for(const reduced of [false,true]){
   const u=scopes.get(identity), empty=identity==="C", name=label+"-"+device+"-"+(reduced?"reduced":"default");
   const ctx=await browser.newContext({viewport:{width,height},deviceScaleFactor:1,colorScheme:device==="desktop"?"dark":"light",ignoreHTTPSErrors:true,bypassCSP:true,timezoneId:"UTC",isMobile:width<500,hasTouch:width<500,...(reduced?{reducedMotion:"reduce"}:{})});
   const [cookieName,value]=cookies[identity].split("=");await ctx.addCookies([{name:cookieName,value,url:origin,secure:true,httpOnly:false}]);
   await ctx.addInitScript(({owner,project,cache,empty})=>{
     if(sessionStorage.getItem("audit-seeded"))return;sessionStorage.setItem("audit-seeded","1");
     localStorage.setItem("bm_active_user_id",owner);localStorage.setItem("bm_ui_mode","pro");
     localStorage.setItem("bm_u:"+owner+":buildmind_active_project_id",project);
     localStorage.setItem("bm_u:"+owner+":buildmind_tour_seen","1");
     localStorage.setItem("bm_u:"+owner+":bm_tour_v3",JSON.stringify({status:"skipped",step:0,at:new Date().toISOString(),v:1}));
     localStorage.setItem("bm_u:"+owner+":bm_install_prompt_shown_"+owner,"1");
     localStorage.setItem("bm_u:"+owner+":bm_tasks_completed_total",empty?"0":"7");
     localStorage.setItem("bm_u:"+owner+":bm_today_action_cache_"+owner,JSON.stringify(cache));
     localStorage.setItem("bm_u:"+owner+":bm_today_action_cache_ts_"+owner,Date.now().toString());
   },{owner:u.userId,project:u.projectId,cache:cache(u),empty});
   let achievementReads=0;
   await ctx.route("**/*",async route=>{
     const req=route.request(),url=new URL(req.url());
     if(![origin,dbUrl].includes(url.origin)){blockedRequests.add("external");return route.abort();}
     if(!["GET","HEAD","OPTIONS"].includes(req.method())){blockedRequests.add(req.method()+" synthetic");return route.fulfill({status:409,contentType:"application/json",body:JSON.stringify({ok:false,error:"Read-only fixture"})});}
     if(url.origin===origin&&url.pathname.startsWith("/api/")){
       if(url.pathname==="/api/achievements")achievementReads++;
       stubs.add(url.pathname);const body=response(url.pathname,u,identity);
       return route.fulfill({status:body.ok===false?503:200,contentType:"application/json",body:JSON.stringify(body)});
     }
     return route.continue();
   });
   const page=await ctx.newPage();
   const errors=[];page.on("pageerror",e=>errors.push(e.message.slice(0,180)));
   page.on("console",m=>{if(m.type()==="error"&&/hydration|React error #418|did not match/i.test(m.text())) errors.push(m.text().slice(0,180));});
   try{
     const read=page.waitForResponse(r=>r.url()===origin+"/api/achievements" && r.request().method()==="GET",{timeout:25000}).catch(()=>null);
     const nav=await page.goto(origin+"/achievements",{waitUntil:"domcontentloaded",timeout:30000});
     assert.equal(nav.status(),200);assert.equal(new URL(page.url()).pathname,"/achievements");
     assert.equal((await read)?.status(),200);assert.ok(achievementReads>0);
     let display;
     if(label==="empty"){
       display=await verifyCard(page,"Getting Started","Level 0/5","Locked","locked","0 / 5");
       await verifyCard(page,"First Question","Level 0/3","Locked","locked","0 / 1");
       assert.equal(await page.locator(".ach-track[data-state='unlocked']").count(),0);
     }else if(label==="partial"){
       display=await verifyCard(page,"Week Warrior","Level 2/6","In progress","in_progress","Threshold met, not earned yet");
       const nonconsecutive=await verifyCard(page,"Getting Started","Level 1/5","In progress","in_progress","Threshold met, not earned yet");
       // The real recorded three-tier medal (rocket) must be shown, not the unearned first checkmark.
       assert.equal((await nonconsecutive.locator(".ach-medal").innerText()).trim(),"🚀");
       await verifyCard(page,"First Question","Level 0/3","Locked","locked");
       await nonconsecutive.scrollIntoViewIfNeeded();await nonconsecutive.screenshot({path:resultDir+"/"+name+"-nonconsecutive.png",animations:"disabled"});
     }else{
       display=await verifyCard(page,"Thought Partner","Level 3/3","Earned","unlocked","Track complete");
       assert.equal(await display.getByText("Next tier",{exact:true}).count(),0);
     }
     const mascot=page.getByRole("button",{name:"Tap the mascot",exact:true});
     const orbit=mascot.locator('path[d="M30 30 A20 20 0 0 1 70 30"]');
     if(reduced){
       assert.equal(await orbit.count(),0,"reduced-motion orbit must be absent");
       await delay(200);
       const snapshot=()=>mascot.locator("svg").evaluate(root=>[...root.querySelectorAll("g,rect,circle")].map(e=>[e.getAttribute("style"),e.getAttribute("transform"),e.getAttribute("opacity")]));
       const before=await snapshot();await delay(450);assert.deepEqual(await snapshot(),before,"reduced-motion mascot must remain static");
     }else await orbit.waitFor({state:"attached",timeout:10000});
     await display.scrollIntoViewIfNeeded();await delay(1200);
     const metrics=await page.evaluate(()=>({width:innerWidth,scrollWidth:document.documentElement.scrollWidth}));
     assert.ok(metrics.scrollWidth<=metrics.width+1,JSON.stringify(metrics));
     await display.screenshot({path:resultDir+"/"+name+"-track.png",animations:"disabled"});
     await page.screenshot({path:resultDir+"/"+name+"-viewport.png",animations:"disabled"});
     assert.deepEqual(errors,[]);
     evidence.push({scenario:name,status:nav.status(),card:await display.innerText(),metrics,achievementReads,errors:errors.length,reduced,motionProof:reduced?"static, orbit absent":"orbit present"});
     console.log("PASS",name,JSON.stringify(metrics),await display.getAttribute("data-state"));
   }finally{await ctx.close();}
   }
  }
 }
 assert.equal(evidence.length,12);assert.equal(writes,0);assert.ok(authSuccess+jwksReads>0);assert.equal(blocked,0);
 console.log("RESULT",JSON.stringify({cases:evidence.length,authSuccess,jwksReads,writes,providerEgressBlocked:blocked,externalOrWriteAttemptsBlocked:[...blockedRequests],testOnly:true}));
} finally {writeFileSync(resultDir+"/audit.json",JSON.stringify({cases:evidence,authSuccess,jwksReads,writes,blocked,blockedRequests:[...blockedRequests]},null,2));await browser?.close();app?.kill("SIGTERM");await close(proxy);await close(db);}
