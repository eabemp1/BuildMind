// Real compiled Work UI + actual native mission routes via synthetic Auth.
// Non-mission shell reads isolated; no model or provider egress.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {request as https} from "node:https";
import {chromium} from "@playwright/test";
const ip=process.argv[2],ca=readFileSync(process.argv[4]),cookies=JSON.parse(readFileSync(process.argv[3],"utf8")),cron=process.env.FIXTURE_CRON;
assert.match(ip,/^\d+\.\d+\.\d+\.\d+$/);assert.ok(cron?.length>=32);
const app="https://fixture-mission:38445",db="https://bm-mission-auth-20270101.supabase.co";
const U="aaaaaaaa-0000-4000-8000-000000000000",V="bbbbbbbb-0000-4000-8000-000000000000",P="aaaaaaaa-1111-4111-8111-111111111111",Q="bbbbbbbb-1111-4111-8111-111111111111";
const browser=await chromium.launch({headless:true,args:["--no-sandbox","--no-proxy-server","--host-resolver-rules=MAP fixture-mission "+ip+", MAP bm-mission-auth-20270101.supabase.co "+ip+", MAP * ~NOTFOUND"]});
const expectedCalls=[],forbidden=[],contexts=[];
async function control(origin,path,method="GET",token,body,cookie){
 const u=new URL(origin),payload=body?JSON.stringify(body):"";
 return new Promise((resolve,reject)=>{const r=https({hostname:ip,port:u.port||443,servername:u.hostname,ca,path,method,headers:{host:u.host,...(token?{Authorization:"Bearer "+token}:{}),...(cookie?{Cookie:cookie,Origin:app}:{}),"Content-Type":"application/json","Content-Length":Buffer.byteLength(payload)},timeout:30000},res=>{const chunks=[];res.on("data",b=>chunks.push(b));res.on("end",()=>{try{resolve({status:res.statusCode,value:JSON.parse(Buffer.concat(chunks).toString())})}catch{reject(Error("control response"))}})});r.on("error",reject);r.on("timeout",()=>r.destroy());r.end(payload)});
}
const audit=async()=>{const x=await control(db,"/fixture/audit","GET","fixture-control-only");assert.equal(x.status,200);return x.value};
const tick=async()=>{const x=await control(app,"/api/cron/work-missions","POST",cron,{});assert.equal(x.status,200);return x.value.result};
async function open(owner,project,width,loseResponse=false){
 const c=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width,height:width<600?844:900},isMobile:width<600,hasTouch:width<600,serviceWorkers:"block"});
 contexts.push(c);await c.addCookies(cookies[owner]);await c.addInitScript(({owner,project})=>{
  const prefix="bm_u:"+owner+":";
  localStorage.setItem(prefix+"buildmind_active_project_id",project);
  localStorage.setItem(prefix+"buildmind_tour_seen","1");
  localStorage.setItem(prefix+"bm_tour_v3",JSON.stringify({status:"skipped",step:0,at:new Date().toISOString(),v:1}));
  localStorage.setItem(prefix+"bm_install_prompt_shown_"+owner,"1");
 },{owner,project});
 let lost=false;
 await c.route("**/*",async route=>{
  const r=route.request(),u=new URL(r.url());
  if(u.origin===app){
   if(u.pathname==="/api/work/missions"){
    if(r.method()==="POST"){
     const body=r.postDataJSON();expectedCalls.push({owner,project,action:body.action,op:body.operationId});
     assert.equal(body.projectId,project);assert.ok(!("ownerId" in body));assert.ok(!("user_id" in body));
     if(loseResponse&&!lost&&body.action==="start"){lost=true;const headers=await r.allHeaders();assert.ok(headers.cookie);const saved=await control(app,"/api/work/missions","POST",null,body,headers.cookie);assert.equal(saved.status,201);return route.abort("failed");}
    }
    return route.continue();
   }
   if(u.pathname==="/api/cron/work-missions"||u.pathname.startsWith("/api/ai/")||u.pathname.startsWith("/api/agents/")||u.pathname.includes("checkout")){forbidden.push(r.method()+" "+u.pathname);return route.abort();}
   if(u.pathname==="/api/work/items")return route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({items:[],setup:false,project:{name:"Synthetic test project",targetUsers:"Independent shops",problem:"Operations",description:"Synthetic owned data",stage:"Validation"}})});
   if(u.pathname==="/api/user/behavior-state")return route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({ok:true,values:{active_project_id:project,tour_state:{status:"skipped",step:0,v:1}}})});
   if(u.pathname==="/api/billing/status")return route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({ok:true,authenticated:true,plan:"free",basePlan:"free",trial:{active:false,expired:true,daysRemaining:0}})});
   if(u.pathname.startsWith("/api/"))return route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({ok:true,values:{},items:[],projects:[]})});
   return route.continue();
  }
  if(u.origin===db){if(r.method()==="GET"&&(u.pathname==="/auth/v1/user"||u.pathname==="/auth/v1/.well-known/jwks.json"||u.pathname==="/rest/v1/projects"))return route.continue();if(r.method()==="OPTIONS")return route.continue();return route.abort();}
  if(["data:","blob:"].includes(u.protocol))return route.continue();
  if(r.isNavigationRequest())forbidden.push("external navigation");
  return route.abort();
 });
 const page=await c.newPage();await page.goto(app+"/work",{waitUntil:"domcontentloaded",timeout:60000});
 // Keep auth and actual mission route intact; dismiss optional returning-founder overlays.
 await page.getByRole("heading",{name:"Start a first-customer conversation",exact:true}).waitFor({state:"visible",timeout:90000});
 const install=page.getByText("Install BuildMind for daily reminders",{exact:true});
 if(await install.isVisible())await install.locator("..").getByRole("button",{name:"Not now",exact:true}).click();
 const tour=page.getByRole("button",{name:"Skip tour",exact:true});if(await tour.isVisible())await tour.click();
 return page;
}
async function start(page){
 await page.getByLabel("Target audience",{exact:true}).fill("Independent shops");
 await page.getByRole("checkbox",{name:/I approve the exact project/}).check();
 await page.getByRole("button",{name:"Start test mission",exact:true}).click();
}
async function show(page,text){await page.getByText(text,{exact:false}).first().waitFor({state:"visible",timeout:90000})}
try{
 const before=await audit(),a=await open(U,P,390,true),b=await open(V,Q,1440);
 await show(a,"No missions in this project.");await show(b,"No missions in this project.");
 await start(a);await show(a,"Mission status unavailable.");assert.ok(!await a.getByText("No missions in this project.",{exact:true}).isVisible());
 await a.getByRole("button",{name:"Refresh mission status",exact:true}).click();await show(a,"Waiting for the separately controlled test worker.");
 await a.getByRole("button",{name:"Retry identical request",exact:true}).click();await a.getByText("Pending request · start",{exact:true}).waitFor({state:"hidden",timeout:90000});await show(a,"Waiting for the separately controlled test worker.");
 const aStarts=expectedCalls.filter(x=>x.owner===U&&x.action==="start");assert.equal(aStarts.length,2);assert.equal(aStarts[0].op,aStarts[1].op);
 await start(b);await show(b,"Waiting for the separately controlled test worker.");
 assert.equal(await tick(),"saved");assert.equal(await tick(),"saved");assert.equal(await tick(),"idle");
 for(const page of [a,b])await page.getByRole("button",{name:"Refresh mission status",exact:true}).click();
 await show(a,"ALPHA_ONLY_CONTACT");await show(b,"BETA_ONLY_CONTACT");
 assert.ok(!await a.getByText("BETA_ONLY_CONTACT",{exact:true}).isVisible());assert.ok(!await b.getByText("ALPHA_ONLY_CONTACT",{exact:true}).isVisible());
 assert.ok(!await a.getByRole("button",{name:"Pause",exact:true}).isVisible());assert.ok(!await a.getByText("Simulate a manual send report",{exact:true}).isVisible());
 await a.getByRole("checkbox",{name:/I reviewed this prepared packet/}).check();await a.getByRole("button",{name:"Acknowledge packet",exact:true}).click();await show(a,"Packet reviewed. No outcome");
 await b.getByRole("checkbox",{name:/I want to cancel this mission/}).check();await b.getByRole("button",{name:"Cancel mission",exact:true}).click();await show(b,"Cancellation confirmed");await b.getByText("Canceled",{exact:true}).first().waitFor({state:"visible",timeout:90000});
 assert.ok(!await b.getByText("BETA_ONLY_CONTACT",{exact:true}).isVisible());
 await a.reload({waitUntil:"domcontentloaded"});await show(a,"Packet reviewed. No outcome");
 for(const page of [a,b])assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 const after=await audit();assert.deepEqual(after.hash,before.hash);assert.deepEqual(after.rows.map(x=>x.state).sort(),["canceled","reviewed"]);
 assert.equal(after.rows.length,2);assert.equal(after.counts.rpc.start_work_mission,3);assert.equal(after.counts.rpc.finish_work_mission,2);assert.equal(after.counts.rpc.act_work_mission,2);
 assert.equal(after.counts.forbidden,0);assert.deepEqual(forbidden,[]);
 console.log("PASS signed native Work UI mobile390/desktop1440: lost response same operation replay, two exact owner/project packets, review/cancel, reload persistence, no fake outcomes, no provider/AI/external sends, unchanged sources");
}catch(e){console.log("Mission UI fixture result failed",e?.name??"Error");throw e}
finally{for(const c of contexts)await c.close();await browser.close()}
