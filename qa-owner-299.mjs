import assert from "node:assert/strict";
import { createServer } from "node:https";
import { request as httpRequest } from "node:http";
import { readFileSync, mkdirSync } from "node:fs";
import { generateKeyPairSync, sign, verify } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";
const dbUrl="https://localhost:38543",origin="https://localhost:38545";
const tls={key:readFileSync("qa-owner-fixture-private/fixture.key"),cert:readFileSync("qa-owner-fixture-private/fixture.crt")};
const ids={owner:"00000000-0000-4000-8000-000000000001",member:"00000000-0000-4000-8000-000000000002",qa:"00000000-0000-4000-8000-000000000003"};
const at=new Date().toISOString(),today=at.slice(0,10), month=today.slice(0,7);
const before=(hours)=>new Date(Date.now()-hours*3600000).toISOString();
const users=Object.entries(ids).map(([label,id])=>({id,aud:"authenticated",role:"authenticated",email:(label==="qa"?"synthetic+qa":"synthetic-"+label)+"@fixture.invalid",app_metadata:{provider:"email"},user_metadata:{onboarding_completed:true,plan:label==="owner"?"builder":"free",billing_status:"active"},created_at:label==="member"?before(100):at,updated_at:at,last_sign_in_at:null,is_anonymous:false,identities:[]}));
const tables=Object.fromEntries(["projects","founder_context","subscriptions","profiles","activity_log","reflexion_quality_log","ai_usage_by_month","ai_usage","paystack_events","funnel_events","today_checkin_receipts","reflexion_learning_log","today_quality_events","ai_global_daily","reflections","today_loops","today_feedback","ai_usage_daily","founding_members","ai_generation_fallback_events","milestones","tasks","owner_events","testimonials","promoters","promoter_activity","promoter_conversions","dist_drafts","dist_conversations","dist_experiments","user_behavior_state","work_items","public_projects","notifications"].map(n=>[n,[]]));
tables.profiles=users.map(u=>({id:u.id,is_admin:u.id===ids.owner,created_at:at}));
tables.projects=[{id:"00000000-0000-4000-8000-000000000011",user_id:ids.owner,name:"Synthetic owner project",title:"Synthetic owner project",created_at:at,updated_at:at,startup_stage:"Idea"},{id:"00000000-0000-4000-8000-000000000012",user_id:ids.member,name:"Synthetic member project",title:"Synthetic member project",created_at:before(96),updated_at:at,target_users:"Example segment",startup_stage:"Validation"}];

const first=tables.projects[1].id,second="00000000-0000-4000-8000-000000000013";
tables.projects.push({...tables.projects[1],id:second,name:"Synthetic unrelated project",created_at:before(48)});
const lesson=(n,task,outcome,project=first,extra={})=>({id:"00000000-0000-4000-8000-0000000001"+String(n).padStart(2,"0"),user_id:ids.member,project_id:project,session_id:"today_action:"+project+":"+n,action_shown:task,outcome,created_at:before(30-n),recommendation_shown_at:before(30-n),...extra});
tables.reflexion_learning_log=[
 lesson(1,"Interview one founder",null),
 lesson(2,"Compare recent alternatives","blocked"),
 lesson(3,"Choose one validation metric",null),
 lesson(4,"Record completed evidence","completed",first,{created_at:before(12),recommendation_shown_at:before(12)}),
 lesson(5,"DO NOT DISPLAY other project","completed",second,{created_at:before(40),recommendation_shown_at:before(40)}),
];
// Additional QA-owned recorded Today evidence. These rows cannot alter
// the genuine first-project cohort assertions, but they exercise current
// quality denominators and cross-owner/project history under the real API.
const qaProject="00000000-0000-4000-8000-000000000014";
tables.projects.push({...tables.projects[0],id:qaProject,user_id:ids.qa,name:"Synthetic QA project",title:"Synthetic QA project"});
const qaLesson=(n,task,outcome,extra={})=>lesson(n,task,outcome,qaProject,{user_id:ids.qa,...extra});
tables.reflexion_learning_log.push(
 qaLesson(6,"Interview 5 active users about onboarding","completed",{created_at:before(24*40),prediction_source:"founder_intelligence"}),
 qaLesson(7,"Write one assumption and a test","partial",{recommendation_shown_at:null}),
 qaLesson(8,"Write one next action",null,{project_id:null}),
 qaLesson(9,"Review one customer interview","overridden"),
 qaLesson(10,"Bare prediction must not be counted","completed",{session_id:"founder_intelligence:bare",prediction_source:"founder_intelligence"})
);
tables.reflections=[{id:"00000000-0000-4000-8000-000000000501",user_id:ids.member,project_id:second,created_at:before(48),what_happened:"I have no users yet, nobody has signed up",outcome:"learned"}];
tables.today_loops=Array.from({length:6},(_,i)=>({id:"00000000-0000-4000-8000-00000000060"+i,user_id:ids.qa,project_id:qaProject,created_at:before(48),due_at:i===5?new Date(Date.now()+86400000).toISOString():before(12),status:i<3||i===5?"recorded":"pending"}));
tables.today_quality_events=[{id:"00000000-0000-4000-8000-000000000201",user_id:ids.member,project_id:second,kind:"fallback",rules:["first_run_curated"],created_at:before(29)}];
const visit=(id,session_id,source,hours)=>({id:"00000000-0000-4000-8000-0000000003"+String(id).padStart(2,"0"),session_id,user_id:null,step:"landing_view",meta:{source},created_at:before(hours)});
tables.funnel_events=[
 visit(1,"browser-one","direct",2),visit(2,"browser-one","linkedin",70),
 visit(3,"browser-two","google",60),visit(4,"browser-two","youtube",60),
 visit(5,"browser-three","direct",25),
 {id:"00000000-0000-4000-8000-000000000310",session_id:"browser-one",user_id:ids.member,step:"signup",meta:{source:"linkedin"},created_at:before(100)}
];
// Timestamp conflict really must be simultaneous; deriving both from one value avoids a millisecond race.
tables.funnel_events[3].created_at=tables.funnel_events[2].created_at;
tables.founder_context=users.map((u,i)=>({id:"00000000-0000-4000-8000-00000000002"+i,user_id:u.id,streak:0,last_checkin_date:null,last_active:null,created_at:at,updated_at:at,momentum_score:50}));
tables.subscriptions=users.map((u,i)=>({id:"00000000-0000-4000-8000-00000000003"+i,user_id:u.id,plan:u.id===ids.member?"builder":"free",status:u.id===ids.member?"active":"free"}));
const {privateKey,publicKey}=generateKeyPairSync("ec",{namedCurve:"P-256"});
const b64=o=>Buffer.from(JSON.stringify(o)).toString("base64url");
const jwk={...publicKey.export({format:"jwk"}),kid:"fixture-owner-es256",alg:"ES256",use:"sig"};
const tokens=new Map();for(const user of users){const now=Math.floor(Date.now()/1000),s=b64({alg:"ES256",kid:jwk.kid,typ:"JWT"})+"."+b64({iss:dbUrl+"/auth/v1",sub:user.id,aud:"authenticated",role:"authenticated",session_id:"synthetic-fixture",iat:now,exp:now+3600,is_anonymous:false});tokens.set(user.id,s+"."+sign("sha256",Buffer.from(s),{key:privateKey,dsaEncoding:"ieee-p1363"}).toString("base64url"));}
const cookie=(id,tamper=false)=>{const user=users.find(u=>u.id===id),raw=tokens.get(id);let token=raw;if(tamper){const [h,p,s]=raw.split(".");const bits=Buffer.from(s,"base64url");bits[0]^=1;token=h+"."+p+"."+bits.toString("base64url");}return "base64-"+b64({access_token:token,refresh_token:"fixture-never-refreshed",expires_at:Math.floor(Date.now()/1000)+3600,expires_in:3600,token_type:"bearer",user});};
function subject(req){try{const v=req.headers.authorization?.match(/^Bearer (.*)$/)?.[1];if(!v)return null;const [h,p,s]=v.split("."),header=JSON.parse(Buffer.from(h,"base64url")),payload=JSON.parse(Buffer.from(p,"base64url"));return header.alg==="ES256"&&header.kid===jwk.kid&&payload.iss===dbUrl+"/auth/v1"&&payload.exp>Date.now()/1000&&payload.aud==="authenticated"&&tokens.has(payload.sub)&&verify("sha256",Buffer.from(h+"."+p),{key:publicKey,dsaEncoding:"ieee-p1363"},Buffer.from(s,"base64url"))?payload.sub:null;}catch{return null;}}
let authSuccess=0,authRejected=0,writes=0,providerDenied=0,localBrowserReads=0,blockedBrowserWrites=0;
const errors=new Set(),unexpected=[],reads={};
const send=(res,status,data,headers={})=>{res.writeHead(status,{"content-type":"application/json",...headers});res.end(JSON.stringify(data));};
function filter(table,params,id){
 let rows=tables[table].filter(r=>!id||r.user_id===id||(table==="profiles"&&r.id===id));
 for(const [field,expr] of params){
  if(["select","order","limit","offset"].includes(field))continue;
  if(field==="or"){if(expr==="(prediction_source.is.null,prediction_source.neq.founder_intelligence)")rows=rows.filter(r=>r.prediction_source==null||r.prediction_source!=="founder_intelligence");else {
    const match=expr.match(/^\(and\(recommendation_shown_at\.gte\.([^,]+),recommendation_shown_at\.lte\.([^,]+)\),and\(recommendation_shown_at\.is\.null,created_at\.gte\.([^,]+),created_at\.lte\.([^,)]+)\)\)$/);
    if(match&&match[1]===match[3]&&match[2]===match[4])rows=rows.filter(r=>{const at=r.recommendation_shown_at??r.created_at;return at!=null&&String(at)>=match[1]&&String(at)<=match[2];});
    else if(rows.length)throw Error("unsupported or");
  }continue;}
  if(expr.startsWith("eq."))rows=rows.filter(r=>String(r[field])===expr.slice(3));
  else if(expr.startsWith("neq."))rows=rows.filter(r=>String(r[field])!==expr.slice(4));
  else if(expr.startsWith("gte."))rows=rows.filter(r=>r[field]!=null&&String(r[field])>=expr.slice(4));
  else if(expr.startsWith("lte."))rows=rows.filter(r=>r[field]!=null&&String(r[field])<=expr.slice(4));
  else if(expr==="is.null")rows=rows.filter(r=>r[field]==null);
  else if(expr==="not.is.null")rows=rows.filter(r=>r[field]!=null);
  else if(expr.startsWith("like."))rows=rows.filter(r=>String(r[field]??"").startsWith(expr.slice(5).replace(/%$/,"")));
  else if(expr.startsWith("in.(")&&expr.endsWith(")")){const set=new Set(expr.slice(4,-1).split(",").map(x=>x.replace(/^"|"$/g,"")));rows=rows.filter(r=>set.has(String(r[field])));}
  else if(rows.length)throw Error("unsupported fixture query");
 }
 const order=(params.get("order")??"").split(",").filter(Boolean);
 rows.sort((a,b)=>{for(const part of order){const [field,direction]=part.split(".");const cmp=String(a[field]??"").localeCompare(String(b[field]??""));if(cmp)return direction==="desc"?-cmp:cmp;}return 0;});
 const total=rows.length,offset=Number(params.get("offset")??0),limit=Number(params.get("limit")??total);
 return {total,offset,data:rows.slice(offset,offset+limit)};
}
const db=createServer(tls,(req,res)=>{
 const u=new URL(req.url,dbUrl);
 if(req.method==="OPTIONS"){res.writeHead(204,{"access-control-allow-origin":origin,"access-control-allow-headers":"*","access-control-allow-methods":"GET,HEAD,OPTIONS"});return res.end();}
 const cors={"access-control-allow-origin":origin,"access-control-expose-headers":"content-range,x-total-count,link"};
 const service=req.headers.authorization==="Bearer fixture-service";
 if(req.method==="POST"&&service&&["/rest/v1/rpc/compute_w1_w4_retention","/rest/v1/rpc/compute_stage_advancement_rate","/rest/v1/rpc/compute_behaviour_trajectory"].includes(u.pathname))return send(res,200,[],cors);
 if(!["GET","HEAD"].includes(req.method)){writes++;return send(res,405,{message:"Read-only fixture"},cors);}
 if(u.pathname==="/auth/v1/.well-known/jwks.json")return send(res,200,{keys:[jwk]},cors);
 if(u.pathname==="/auth/v1/user"){const id=subject(req);if(!id){authRejected++;return send(res,401,{message:"Invalid synthetic session",code:"bad_jwt"},cors);}authSuccess++;return send(res,200,users.find(x=>x.id===id),cors);}
 if(u.pathname==="/auth/v1/admin/users"){if(!service)return send(res,403,{message:"Forbidden"},cors);const page=Number(u.searchParams.get("page")||1),per=Number(u.searchParams.get("per_page")||500);return send(res,200,{users:users.slice((page-1)*per,page*per),aud:"authenticated"},{...cors,"x-total-count":String(users.length),link:"<"+dbUrl+"/auth/v1/admin/users?page=1>; rel=\"last\""});}
 if(!u.pathname.startsWith("/rest/v1/")){unexpected.push(u.pathname);return send(res,404,{message:"Unknown fixture endpoint"},cors);}
 const table=u.pathname.split("/").at(-1);
 if(!(table in tables)){unexpected.push(table);return send(res,404,{message:"Unknown fixture table"},cors);}
 const id=service?null:subject(req);if(!service&&!id)return send(res,403,{message:"Forbidden"},cors);
 reads[table]=(reads[table]??0)+1;
 if(service&&errors.has(table))return send(res,503,{message:"Synthetic unavailable source"},cors);
 try{const {total,offset,data}=filter(table,u.searchParams,id),range=total&&data.length?offset+"-"+(offset+data.length-1)+"/"+total:"*/"+total,headers={...cors,"content-range":range,"range-unit":"items"};
  if(req.method==="HEAD"){res.writeHead(200,headers);return res.end();}
  if((req.headers.accept||"").includes("application/vnd.pgrst.object+json"))return data.length===1?send(res,200,data[0],headers):send(res,406,{code:"PGRST116",message:"Expected single row",details:"The result contains "+data.length+" rows"},headers);
  return send(res,200,data,headers);
 }catch{unexpected.push("unsupported-filter:"+table);return send(res,400,{message:"Unimplemented fixture filter"},cors);}
});
const proxy=createServer(tls,(req,res)=>{const headers=Object.fromEntries(Object.entries(req.headers).filter(([k])=>!k.startsWith("x-forwarded-")&&k!=="forwarded"));const up=httpRequest({host:"127.0.0.1",port:38544,path:req.url,method:req.method,headers:{...headers,"x-forwarded-proto":"https"}},out=>{res.writeHead(out.statusCode,out.headers);out.pipe(res);});up.on("error",()=>{if(!res.headersSent)res.writeHead(503);res.end();});req.pipe(up);});
const listen=(s,p)=>new Promise((r,j)=>{s.once("error",j);s.listen(p,"127.0.0.1",r);});
const close=s=>new Promise(r=>{s.closeAllConnections?.();s.close(r);});
const l=console.log;
async function present(page,regex){await page.getByText(regex).first().waitFor({timeout:45000});}
async function stat(page,label,value){const node=page.getByText(label,{exact:true}).first();await node.waitFor({timeout:45000});const text=await node.locator("..").innerText();assert.ok(text.split("\n").includes(value),label+" expected "+value+" got "+text);}
async function tab(page,name){const button=page.getByRole("button",{name,exact:true}).first();const skipInstall=page.getByRole("button",{name:"Not now",exact:true});if(await skipInstall.isVisible())await skipInstall.click();await button.click();await delay(350);}
async function refresh(page){const wait=page.waitForResponse(r=>r.url().endsWith("/api/admin/dashboard"),{timeout:45000});await page.getByRole("button",{name:"Refresh",exact:true}).first().click();return wait;}
async function width(page,label){await delay(200);const sizes=await page.evaluate(()=>({width:document.documentElement.scrollWidth,view:window.innerWidth}));assert.ok(sizes.width<=sizes.view+1,label+" overflow "+JSON.stringify(sizes));}

mkdirSync("qa-owner-fixture-private/out",{recursive:true});let app,browser;
const dockerArgs=["run","--name","bm-owner-qa-299","--network","host","--cpus","0.3","--memory","512m","--memory-swap","512m","-v",process.cwd()+"/qa-owner-fixture-private:/fixture:ro",
 "-e","NEXT_PUBLIC_APP_URL="+origin,"-e","APP_URL="+origin,"-e","NEXT_PUBLIC_SUPABASE_URL="+dbUrl,"-e","NEXT_PUBLIC_SUPABASE_ANON_KEY=fixture-public","-e","SUPABASE_SERVICE_ROLE_KEY=fixture-service",
 "-e","GROQ_API_KEY=fixture","-e","CRON_SECRET=fixture-local-qualification-secret-0123456789","-e","ADMIN_USER_IDS="+ids.owner,"-e","BM_JOBS=off","-e","OPENAI_FIRST=off","-e","AI_DAILY_CEILING=0","-e","POLAR_LIVE_BILLING=false","-e","PAYSTACK_PAYMENT_PAUSED=true","-e","BUILDMIND_MCP_ENABLED=0",
 "-e","NODE_EXTRA_CA_CERTS=/fixture/fixture.crt","-e","NODE_OPTIONS=--require=/fixture/qa-egress.cjs","-e","BM_QUALIFICATION_LOOPBACK_ONLY=1","-e","PORT=38544","bm-owner-qa"];
try{
  await listen(db,38543);await listen(proxy,38545);
  app=spawn("docker",dockerArgs,{stdio:["ignore","pipe","pipe"]});
  for(const stream of [app.stdout,app.stderr])stream.on("data",d=>{const s=d.toString();if(s.includes("BM_OWNER_FIXTURE_EGRESS_DENIED"))providerDenied++;process.stdout.write(s.slice(0,2000));});
  for(let i=0;i<90;i++){try{const r=await fetch("http://127.0.0.1:38544/manifest.json");if(r.ok){await r.body.cancel();break}}catch{}if(i===89)throw Error("local compiled app startup timeout");await delay(1000);}
  browser=await chromium.launch({headless:true,args:["--disable-gpu","--no-sandbox","--disable-dev-shm-usage","--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1"]});
  for(const [label,w,h,scheme] of [["desktop",1440,1000,"dark"],["mobile",390,844,"light"]]){
    const ctx=await browser.newContext({viewport:{width:w,height:h},deviceScaleFactor:1,colorScheme:scheme,ignoreHTTPSErrors:true,isMobile:label==="mobile",hasTouch:label==="mobile"});
    await ctx.addCookies([{name:"sb-localhost-auth-token",value:cookie(ids.owner),url:origin,secure:true,httpOnly:false}]);
    await ctx.addInitScript(({owner,project,scheme})=>{localStorage.setItem("bm_theme",scheme);localStorage.setItem("bm_u:"+owner+":buildmind_active_project_id",project);localStorage.setItem("bm_u:"+owner+":buildmind_tour_seen","1");},{owner:ids.owner,project:tables.projects[0].id,scheme});
    // Exercise exact compiled API before visual rendering.
    let res=await ctx.request.get(origin+"/api/admin/new-founders"); assert.equal(res.status(),200);
    const founders=await res.json();assert.equal(founders.founders.length,1);
    const f=founders.founders[0];assert.equal(f.project,"Synthetic member project");assert.equal(f.recordedCompleted,1);assert.equal(f.finished,0);assert.equal(f.status.level,"ok");assert.equal(f.tasks.length,3);assert.equal(f.tasks.some(x=>x.curated),false);assert.ok(!JSON.stringify(f).includes("DO NOT DISPLAY"));
    res=await ctx.request.get(origin+"/api/admin/funnel?days=30");assert.equal(res.status(),200);const {report}=await res.json();
    assert.equal(report.total.visitors,3);assert.equal(report.total.signups,1);
    assert.equal(report.bySource.find(r=>r.source==="linkedin").visitors,1);
    assert.equal(report.bySource.find(r=>r.source==="unknown").visitors,1);
    assert.equal(report.bySource.find(r=>r.source==="direct").visitors,1);
    // Real owner-authenticated quality API: no guessed event linkage,
    // legacy timestamp fallback, adopted predictions, future due exclusion,
    // and replay containing no owner/project IDs or foreign fact leakage.
    res=await ctx.request.get(origin+"/api/admin/today-quality");assert.equal(res.status(),200);
    const quality=await res.json();assert.equal(quality.counts.generated,9);assert.equal(quality.counts.completed,3);assert.equal(quality.counts.partial,1);
    assert.equal(quality.pending,3);assert.equal(quality.legacyTimeCount,1);assert.equal(quality.counts.reflected,null);
    assert.equal(quality.counts.loopsDue,5);assert.equal(quality.counts.loopsRecorded,3);
    assert.equal(quality.slos.find(x=>x.key==="traction").value,80);assert.equal(quality.slos.find(x=>x.key==="loops").value,60);
    for(const key of ["fallback","contradiction","leak","reflection","adjusted","doesntfit"])assert.equal(quality.slos.find(x=>x.key===key).value,null);
    assert.equal(res.headers()["cache-control"],"private, no-store");
    res=await ctx.request.get(origin+"/api/admin/today-quality?replay=1&days=21");assert.equal(res.status(),200);const replay=(await res.json()).replay;
    assert.equal(replay.total,8);assert.equal(replay.excludedUnscoped,1);assert.equal(replay.legacyTimeCount,1);
    assert.ok(!JSON.stringify(replay).includes(ids.qa)&&!JSON.stringify(replay).includes(qaProject));
    assert.ok(!replay.rows.some(r=>r.task==="Interview 5 active users about onboarding"&&r.rules.includes("contradicts_fact")));
    assert.ok(!replay.rows.some(r=>r.task==="Bare prediction must not be counted"));
    const page=await ctx.newPage();
    const pageErrors=[];page.on("pageerror",err=>pageErrors.push(String(err)));
    await page.route("**/*",route=>{const req=route.request(),u=new URL(req.url());if(![origin,dbUrl].includes(u.origin))return route.abort();if(!["GET","HEAD","OPTIONS"].includes(req.method())){blockedBrowserWrites++;return route.abort();}if(u.pathname==="/api/status")return route.fulfill({status:503,contentType:"application/json",body:JSON.stringify({error:"Synthetic fixture: public provider status not invoked"})});localBrowserReads++;return route.continue();});
    const initial=page.waitForResponse(r=>r.url().endsWith("/api/admin/dashboard"),{timeout:120000});
    await page.goto(origin+"/admin",{waitUntil:"domcontentloaded",timeout:120000});
    assert.equal((await initial).status(),200);
    await tab(page,"Briefing");
    await present(page,/1 distinct task title with a completed outcome recorded/);
    await present(page,/Each browser is attributed to its earliest recorded visit/);
    const qualityCard=page.locator("section").filter({has:page.getByRole("heading",{name:"Today quality (recorded telemetry)"})}).first();
    await qualityCard.getByText("Task traction (done or partial)",{exact:true}).waitFor({timeout:45000});
    assert.ok((await qualityCard.innerText()).includes("4 of 5 resolved tasks got traction"));
    assert.ok((await qualityCard.innerText()).includes("3 of 5 due follow-ups got evidence"));
    assert.ok((await qualityCard.innerText()).includes("Event counts are not linked"));
    await qualityCard.getByRole("button",{name:"Replay last 21 days",exact:true}).click();
    await qualityCard.getByText(/1 records excluded because owner or project was unassigned/).waitFor({timeout:45000});
    await qualityCard.getByText(/Approximate historical replay/).waitFor();
    await qualityCard.screenshot({path:"qa-owner-fixture-private/out/"+label+"-quality.png",animations:"disabled"});
    await width(page,label+" owner briefing");
    const founderCard=page.locator("section").filter({has:page.getByRole("heading",{name:"Recent first-project cohort: recorded tasks"})}).first();
    const funnelCard=page.locator("section").filter({has:page.getByRole("heading",{name:"Where founders drop off"})}).first();
    await founderCard.screenshot({path:"qa-owner-fixture-private/out/"+label+"-first-project.png",animations:"disabled"});
    await funnelCard.screenshot({path:"qa-owner-fixture-private/out/"+label+"-funnel.png",animations:"disabled"});
    assert.equal(await founderCard.getByText("DO NOT DISPLAY other project",{exact:false}).count(),0);
    assert.equal(await founderCard.getByText("nearby curation signal",{exact:false}).count(),0);
    errors.add("reflexion_learning_log");
    res=await ctx.request.get(origin+"/api/admin/new-founders");assert.equal(res.status(),503);assert.equal("founders" in await res.json(),false);
    // Failed quality source/read must not masquerade as zero.
    res=await ctx.request.get(origin+"/api/admin/today-quality");assert.equal(res.status(),503);assert.equal("counts" in await res.json(),false);
    res=await ctx.request.get(origin+"/api/admin/today-quality?replay=1");assert.equal(res.status(),503);assert.equal("replay" in await res.json(),false);
    errors.clear();
    await page.route("**/api/admin/today-quality",route=>route.fulfill({status:503,contentType:"application/json",body:'{"error":"Synthetic unavailable"}'}));
    // Client must not turn a malformed 200 payload into a valid zero cohort.
    await page.route("**/api/admin/new-founders",route=>route.fulfill({status:200,contentType:"application/json",body:"{}"}));
    await page.route("**/api/admin/funnel?days=30",route=>route.fulfill({status:200,contentType:"application/json",body:'{"report":{"total":{"visitors":0,"signups":0}}}'}));
    await tab(page,"Users");await tab(page,"Briefing");
    await present(page,/Could not load new founders. Data unavailable./);
    await present(page,/Could not load the funnel. Data unavailable./);
    await present(page,/Today quality data unavailable or incomplete./);
    assert.equal(await page.getByText(/No qualifying first-project accounts/).count(),0);
    await width(page,label+" unavailable");assert.deepEqual(pageErrors,[]);
    await founderCard.screenshot({path:"qa-owner-fixture-private/out/"+label+"-unavailable.png",animations:"disabled"});
    console.log("PASS "+label+" exact API + compiled owner dashboard; first project, chronological attribution, quality shown/denominator/legacy/due and scoped replay, fail-closed UI, no overflow");
    await ctx.close();
  }
  const outsider=await browser.newContext({ignoreHTTPSErrors:true});
  await outsider.addCookies([{name:"sb-localhost-auth-token",value:cookie(ids.member),url:origin,secure:true,httpOnly:false}]);
  assert.equal((await outsider.request.get(origin+"/api/admin/new-founders")).status(),403);assert.equal((await outsider.request.get(origin+"/api/admin/funnel")).status(),403);assert.equal((await outsider.request.get(origin+"/api/admin/today-quality")).status(),403);assert.equal((await outsider.request.get(origin+"/api/admin/today-quality?replay=1")).status(),403);await outsider.close();
  assert.equal(writes,0);assert.equal(providerDenied,0);
  const check=spawnSync("docker",["inspect","--format","{{.State.Running}} {{.State.OOMKilled}}","bm-owner-qa-299"],{encoding:"utf8"});assert.equal(check.stdout.trim(),"true false");
  const memory=spawnSync("docker",["exec","bm-owner-qa-299","sh","-c","cat /sys/fs/cgroup/memory.peak /sys/fs/cgroup/memory.events; cat /sys/fs/cgroup/cpu.max"],{encoding:"utf8"});console.log("Resource cap evidence:\n"+memory.stdout);assert.equal(memory.status,0);assert.ok(Number(memory.stdout.split("\n")[0]) <= 512*1024*1024);
  console.log("PASS compiled fixture: signed owner API, nonowner 403, 0 writes, 0 provider egress, 0 OOM; "+authSuccess+" synthetic auth reads");
}finally{await browser?.close();spawnSync("docker",["rm","-f","bm-owner-qa-299"],{stdio:"inherit"});await close(db);await close(proxy);}
