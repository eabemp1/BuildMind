// Browser-only acceptance on an exact immutable candidate served by the disposable CI network.
// No real identities or secrets. Explicitly intercept model/email/trial calls and all outbound browser requests.
import assert from "node:assert/strict";
import { request } from "node:https";
import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";
const origin="https://fixture-supabase:38445",db="https://fixture-supabase:38443";
const ip=process.env.FIXTURE_IP;
assert.match(ip,/^\d{1,3}(\.\d{1,3}){3}$/);
const ca=readFileSync(process.env.FIXTURE_CERT);
function control(path,port=38443,method="GET"){
 return new Promise((resolve,reject)=>{
  const payload=method==="POST"?"{}":undefined;const req=request({hostname:ip,port,path,method,servername:"fixture-supabase",headers:{host:"fixture-supabase:"+port,...(payload?{"content-type":"application/json","content-length":payload.length,origin}:{})},ca,timeout:15000},res=>{
   let raw="";res.on("data",d=>raw+=d);res.on("end",()=>resolve({status:res.statusCode,body:raw,json:()=>JSON.parse(raw)}));
  });req.on("error",reject);req.on("timeout",()=>req.destroy(Error("fixture timeout")));req.end(payload);
 });
}
for(let i=0;i<60;i++){
 try{const r=await control("/try",38445);if(r.status===200)break;if(i===59)throw Error("app status "+r.status);}catch(e){if(i===59)throw e;}
 await new Promise(r=>setTimeout(r,1000));
}

// Forward only the browser's exact synthetic Supabase-origin requests to the isolated
// fixture with a pinned CA. This avoids Chromium DNS/preflight transport ambiguity;
// real app SDK methods, request bodies, auth headers and fixture ownership checks remain.
async function forwardDb(route, trace){
 const req=route.request(),url=new URL(req.url());
 const headers=Object.fromEntries(Object.entries(await req.allHeaders()).filter(([k])=>!["host","connection","content-length","accept-encoding","transfer-encoding"].includes(k.toLowerCase())));
 const payload=req.postDataBuffer();headers.host="fixture-supabase:38443";
 if(payload)headers["content-length"]=payload.length;
 const result=await new Promise((resolve,reject)=>{
   const out=request({hostname:ip,port:38443,path:url.pathname+url.search,method:req.method(),servername:"fixture-supabase",headers,ca,timeout:15000},res=>{
    const chunks=[];res.on("data",x=>chunks.push(x));res.on("end",()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks)}));
   });out.on("error",reject);out.on("timeout",()=>out.destroy(Error("synthetic DB forwarding timeout")));out.end(payload??undefined);
 });
 trace.push(req.method()+" "+url.pathname+" "+result.status);
 const responseHeaders=Object.fromEntries(Object.entries(result.headers).filter(([k])=>!["transfer-encoding","connection","content-length"].includes(k)).map(([k,v])=>[k,Array.isArray(v)?v.join(", "):String(v)]));
 await route.fulfill({status:result.status,headers:responseHeaders,body:result.body});
}

const browser=await chromium.launch({headless:true,args:["--no-proxy-server","--host-resolver-rules=MAP fixture-supabase "+ip,"--disable-background-networking","--disable-component-update"]});
const results=[];
const specs=[
 ["customer","I need customers","Start with Find Customers","/customers","Shortlist one plausible customer"],
 ["experiment","Don't know if people want this","Start with Experiments","/experiments","Draft one demand test"],
 ["competition","A competitor is ahead of me","Start with Break My Startup","/break","Compare one alternative"],
 ["work","Production costs are too high","Start with Work","/work","Estimate costs for one unit"],
 ["today",null,"Start with Today instead","/today",null],
 ["competing",["I need customers","A competitor is ahead of me"],"Start with Today","/today",null],
 ["integration","I need customers","Connect tools first (optional)","/customers","Shortlist one plausible customer"],
 ["retry","I need customers","Start with Find Customers","/customers","Shortlist one plausible customer"],
 ["analysis",null,"Run Break My Startup",null,null],
];
try{
for(const [label,concern,button,route,bannerText] of specs){
 const session=(await control("/__fixture/session?label="+label)).json();
 const viewport=results.length%2?{width:1440,height:900}:{width:390,height:844};
 const context=await browser.newContext({viewport,ignoreHTTPSErrors:true,serviceWorkers:"block"});
 const split=session.cookie.indexOf("=");
 await context.addCookies([{name:session.cookie.slice(0,split),value:session.cookie.slice(split+1),url:origin,sameSite:"Lax",secure:true,httpOnly:false}]);
 const seen={roadmap:0,strike:0,integrations:0,funnel:0,externalBlocked:0,otherMutation:0};
 let behavior={};const pageErrors=[],trace=[],transportErrors=[];
 await context.route("**/*",async r=>{
   const request=r.request(),u=new URL(request.url());
   if(u.origin===db){try{return await forwardDb(r,trace);}catch(e){transportErrors.push('fixture-forward '+e.message);return r.abort();}}
   if(u.origin!==origin){seen.externalBlocked++;return r.abort();}
   const path=u.pathname,method=request.method();
   const json=(data,status=200)=>r.fulfill({status,contentType:"application/json",body:JSON.stringify(data)});
   if(path==="/api/analytics/funnel"||path==="/api/analytics/funnel-event"){seen.funnel++;return json({ok:true});}
   if(path==="/api/ai/generate-roadmap"){
     const data=request.postDataJSON();assert.equal(data.userId,session.userId);assert.equal(data.projectId,session.projectId);seen.roadmap++;
     return json({ok:true,data:{milestones:[]},fixture:"No model call; roadmap response stub only"});
   }
   if(path==="/api/ai/reflexion-strike"){seen.strike++;return json({ok:true,data:{marketGap:"Fixture analysis example",firstTask:"Interview one fixture user.",rationale:"Fixture rationale"},fallback:false});}
   if(path==="/api/integrations/status"){seen.integrations++;return json({notion:false,linear:false});}
   if(path==="/api/user/behavior-state"){
     if(method==="PATCH"){behavior={...behavior,...request.postDataJSON().values};return json({ok:true});}
     return json({ok:true,values:behavior});
   }
   if(["/api/billing/start-trial","/api/founder/detect-country","/api/user/welcome-email","/api/onboarding/founder-state","/api/onboarding/depth-answers"].includes(path))return json({ok:true,fixture:"external effects suppressed"});
   if(path.startsWith("/api/")&&!["GET","HEAD","OPTIONS"].includes(method)){seen.otherMutation++;return json({ok:false,error:"Fixture nonessential mutation held"},503);}
   return r.continue();
 });
 const page=await context.newPage();page.on("pageerror",e=>pageErrors.push(e.message.slice(0,160)));page.on("requestfailed",req=>{const u=new URL(req.url());if(u.origin===origin||u.origin===db)transportErrors.push(req.method()+" "+u.pathname+" "+req.failure()?.errorText);});
 page.setDefaultTimeout(45000);page.setDefaultNavigationTimeout(60000);
 const click=async name=>page.getByRole("button",{name,exact:true}).click();
 const status=async()=> (await control("/__fixture/status")).json();
 try{
   const profile=page.waitForResponse(r=>r.url().startsWith(db+"/rest/v1/users")&&r.status()===200,{timeout:60000});
   const resp=await page.goto(origin+"/onboarding?qa=1",{waitUntil:"domcontentloaded"});
   assert.equal(resp.status(),200);
   await profile;
   await page.waitForTimeout(350);
   assert.equal(await page.getByRole("alert").count(),0,"auth/profile recovery must succeed");
   await page.getByPlaceholder("e.g. Kwame").fill("Fixture founder");
   await page.getByPlaceholder("e.g. BuildMind").fill("Fixture "+label);
   await click("Continue");
   await page.getByPlaceholder("e.g. I'm building a tool that helps African SMEs manage compliance without lawyers.").fill("A service for café owners to measure customer interviews.");
   await click("Building the first version");
   await click("Continue");
   await page.getByText("Founder state",{exact:true}).last().waitFor({state:"visible"});
   for(const c of (Array.isArray(concern)?concern:concern?[concern]:[]))await click(c);
   await page.getByPlaceholder("The thing keeping you up at night...").fill("Fictional learning goal");
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,"founder state overflow "+label);
   await click(button);
   if(label==="integration"){
      await page.getByRole("heading",{name:"Connect your tools (optional)"}).waitFor();
      assert.equal((await status()).counts[label],0);
      await click("Continue →");
   }
   if(label==="retry"){
      await page.getByRole("alert").waitFor();assert.match(await page.getByRole("alert").textContent(),/Something went wrong saving your project/i);
      assert.equal((await status()).counts[label],0);
      assert.equal(await page.getByRole("button",{name:"I need customers",exact:true}).getAttribute("aria-pressed"),"true");
      assert.equal(await page.getByPlaceholder("The thing keeping you up at night...").inputValue(),"Fictional learning goal");
      await click(button);
   }
   if(label==="analysis"){
      await page.getByText("Fixture analysis example",{exact:false}).first().waitFor();
      assert.equal(seen.strike,1);assert.equal((await status()).counts[label],0);
   }else{
      await page.waitForURL(u=>u.pathname===route,{timeout:90000});
      // The scoped handoff banner is rendered by the actual dashboard/break layout, not a route stub.
      if(bannerText){
        const banner=page.getByRole("complementary",{name:"Your first step"});
        await banner.waitFor({state:"visible",timeout:60000});
        assert.match(await banner.textContent(),new RegExp(bannerText));
        const stored=await page.evaluate(()=>JSON.parse(sessionStorage.getItem("bm_first_step")));
        assert.equal(stored.ownerId,session.userId);assert.equal(stored.projectId,session.projectId);assert.equal(stored.href,route);
        if(label==="customer"){
          // Same project with a substituted owner must not render the banner.
          const other=(await control("/__fixture/session?label=other")).json();
          await page.evaluate(id=>{const key="bm_first_step";const s=JSON.parse(sessionStorage.getItem(key));s.ownerId=id;sessionStorage.setItem(key,JSON.stringify(s));},other.userId);
          await page.reload({waitUntil:"domcontentloaded"});
          await page.waitForFunction(()=>!!document.querySelector("main")||document.readyState==="complete");
          await page.waitForTimeout(1800);
          assert.equal(await page.getByRole("complementary",{name:"Your first step"}).count(),0);
        }
      }else{
        await page.waitForFunction(()=>sessionStorage.getItem("bm_first_step")===null);
        assert.equal(await page.getByRole("complementary",{name:"Your first step"}).count(),0);
      }
      const snapshot=await status();
      assert.equal(snapshot.counts[label],1);
      const saved=snapshot.projectOwners.find(p=>p.id===session.projectId);
      assert.equal(saved.user_id,session.userId);assert.equal(saved.title,"Fixture "+label);
      if(typeof concern==="string")assert.equal(saved.biggest_blocker,concern+".");
      else assert.equal(saved.biggest_blocker,null);
      assert.equal(seen.roadmap,1);assert.equal(seen.strike,0);assert.equal(seen.integrations,label==="integration"?1:0);
   }
   assert.equal(seen.funnel,0,"QA funnel event "+label);assert.equal(await page.evaluate(()=>localStorage.getItem("bm_qa")),"1");
   assert.equal(pageErrors.length,0,"page errors: "+pageErrors.join(";"));
   results.push({label,route:label==="analysis"?"analysis":route,viewport:viewport.width,projectCount:(await status()).counts[label],...seen});
   console.log("PASS browser "+label+" "+viewport.width+" "+(route||"analysis"));
 }catch(e){
   // Keep diagnostics useful without publishing synthetic auth tokens or full browser state.
   console.error("FAILED",label,"page",new URL(page.url()).pathname,"seen",JSON.stringify(seen),"body text",(await page.locator("body").innerText().catch(()=>"(unavailable)")).slice(0,500),"errors",pageErrors.join(";"),"fixture trace",JSON.stringify(trace.slice(-40)),"transport",JSON.stringify(transportErrors.slice(-15)),"fixture status",JSON.stringify(await status().catch(()=>({unreachable:true}))));
   throw e;
 }finally{await context.close();}
}
const final=(await control("/__fixture/status")).json();
assert.equal(final.refusals,1);
assert.equal(final.projectOwners.length,9); // eight successful founders + one pre-existing synthetic negative control
assert.ok(final.authSuccess>0&&final.jwksReads>0);
assert.ok(!final.unexpected.some(x=>x.startsWith("mutation:")||x.startsWith("forbidden service write:")||x.startsWith("auth-update:")),JSON.stringify(final.unexpected));
for(const [path,method,expected] of [["/api/billing/paystack/verify","POST",503],["/api/billing/polar/webhook","POST",503],["/api/mcp","GET",404]]){const res=await control(path,38445,method);assert.equal(res.status,expected,"held "+path);console.log("Held endpoint probe",path,res.status);}
// Actual read-only baked safety checks are covered in prior exact portable suite; no provider checkout or mutation is invoked here.
console.log("PASS exact compiled browser qualification",JSON.stringify({results,projectCounts:final.counts,fixtureMutations:final.writesBy.length,authSuccess:final.authSuccess,jwksReads:final.jwksReads,unexpectedReadCount:final.unexpected.length,refusals:final.refusals}));
}finally{await browser.close();}
