// Actual mobile Chromium against the compiled app and synthetic provider only.
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
const ip=process.argv[2];
assert.match(ip,/^\d+\.\d+\.\d+\.\d+$/);
const app="https://fixture-supabase:38445",db="https://bm-auth-fixture-20270101.supabase.co";
const browser=await chromium.launch({headless:true,args:["--no-sandbox","--no-proxy-server","--host-resolver-rules=MAP fixture-supabase "+ip+", MAP bm-auth-fixture-20270101.supabase.co "+ip+", MAP * ~NOTFOUND"]});
const context=await browser.newContext({viewport:{width:412,height:915},deviceScaleFactor:2,isMobile:true,hasTouch:true,ignoreHTTPSErrors:true});
const navigations=[],external=[],devAuth=[];
await context.route("**/*",async route=>{
 const u=new URL(route.request().url());
 if(u.origin===app||u.origin===db){
  if(u.pathname==="/api/dev-auth")devAuth.push(u.pathname);
  if(u.origin===app&&u.pathname.startsWith("/api/ai/"))return route.abort();
  return route.continue();
 }
 if(["data:","blob:"].includes(u.protocol))return route.continue();
 if(route.request().isNavigationRequest())external.push(u.origin);
 return route.abort();
});
const page=await context.newPage();
page.on("dialog",d=>{console.log("DIALOG",d.message().slice(0,160));d.dismiss();});
page.on("console",m=>{if(m.type()==="error"||m.type()==="warning") console.log("BROWSER",m.type(),m.text().replace(/https?:\/\/[^\s'"]+/g,x=>{try{return new URL(x).origin+new URL(x).pathname;}catch{return "[url]";}}).slice(0,300));});
page.on("pageerror",e=>console.log("BROWSER_ERROR",e.name,e.message.slice(0,200)));
page.on("requestfailed",r=>{const u=new URL(r.url());if(u.origin===db)console.log("AUTH_REQUEST_FAILED",r.method(),u.pathname,r.failure()?.errorText);});
page.on("response",r=>{const u=new URL(r.url());if(u.origin===db&&u.pathname.startsWith("/auth/v1/"))console.log("AUTH_RESPONSE",r.request().method(),u.pathname,r.status());});
async function diagnostics(){
 let audit;
 try{audit=await page.evaluate(async url=>await (await fetch(url,{signal:AbortSignal.timeout(7000)})).json(),db+"/fixture/audit");}catch(e){audit={error:e.name};}
 const cookies=(await context.cookies(app)).map(c=>({name:c.name,secure:c.secure,domain:c.domain})); 
 const ui=await page.locator("body").innerText().catch(()=>"");
 console.log("AUTH_DIAGNOSTIC",JSON.stringify({location:new URL(page.url()).origin+new URL(page.url()).pathname,audit,cookies,ui:ui.slice(-900)}));
}

page.on("framenavigated",frame=>{if(frame===page.mainFrame())navigations.push(new URL(frame.url()).origin);});
async function login(target,expected,keyboard=false){
 await page.goto(app+target,{waitUntil:"domcontentloaded",timeout:60000});
 assert.equal(await page.locator("form").getAttribute("method"),"post","Native fallback must never put credentials in URLs");
 await page.getByLabel(/^Email$/i).fill("qa@fixture.invalid",{timeout:60000});
 await page.getByLabel(/^Password$/i).fill("fixture-password-not-real");
 if(keyboard) await page.getByLabel(/^Password$/i).press("Enter");
 else await page.locator("form").getByRole("button",{name:"Sign In",exact:true}).click();
 try { await page.waitForURL(url=>url.origin===app&&url.pathname===expected,{timeout:45000,waitUntil:"domcontentloaded"}); } catch(e) {await diagnostics();throw e;}
}
async function assertQuietEntry(){
 await page.locator('[data-tour="today-task"]').first().waitFor({state:"visible",timeout:90000});
 // The retired auto-start timer fired a second after the task mounted.
 await page.waitForTimeout(1600);
 assert.equal(await page.locator("[data-tour-ui]").count(),0);
 assert.equal(await page.getByText("Install BuildMind for daily reminders",{exact:true}).count(),0);
 const account=page.getByRole("button",{name:"Account menu"});
 await account.click();
 // Model install support without invoking any real OS install dialog.
 await page.evaluate(()=>{
   const event=new Event("beforeinstallprompt",{cancelable:true});
   event.prompt=async()=>{document.body.dataset.installAsked="yes";};
   event.userChoice=Promise.resolve({outcome:"dismissed",platform:"web"});
   window.dispatchEvent(event);
 });
 const install=page.getByRole("button",{name:"Install BuildMind",exact:true});
 await install.waitFor();
 assert.equal(await page.locator("body").getAttribute("data-install-asked"),null);
 await install.click();
 assert.equal(await page.locator("body").getAttribute("data-install-asked"),"yes");
 await account.click();
 assert.equal(await install.count(),0);
 console.log("PASS installation offered only on request and consumed once");
 await page.getByRole("button",{name:"Product tour",exact:true}).click();
 await page.getByRole("button",{name:"Skip tour",exact:true}).click({timeout:30000});
 await page.locator("[data-tour-ui]").first().waitFor({state:"detached"});
 console.log("PASS unobstructed first Today, on-demand product tour and normal dismissal");
}
async function logout(){
 const account=page.getByRole("button",{name:"Account menu"});
 await account.click({timeout:60000});
 await page.getByRole("button",{name:"Logout",exact:true}).click();
 await page.waitForURL(url=>url.origin===app&&url.pathname==="/auth/login",{timeout:90000});
 const auth=(await context.cookies(app)).filter(c=>c.name.includes("-auth-token")&&!c.name.includes("code-verifier"));
 assert.equal(auth.length,0,"Auth cookies must be removed on the document boundary");
}
try {
 const noJs=await browser.newContext({javaScriptEnabled:false,serviceWorkers:"block",ignoreHTTPSErrors:true,viewport:{width:412,height:915},isMobile:true,hasTouch:true});
 // Some Chromium CI configurations still execute JS with javaScriptEnabled:false.
 // Block scripts explicitly so this really exercises the cold SSR document.
 await noJs.route("**/*",async route=>{
   const u=new URL(route.request().url());
   if(route.request().resourceType()==="script"||u.origin!==app)return route.abort();
   return route.continue();
 });
 const cold=await noJs.newPage();
 await cold.goto(app+"/auth/login",{waitUntil:"domcontentloaded",timeout:60000});
 if(await cold.locator("form").count()){
  assert.equal(await cold.locator("form").getAttribute("aria-busy"),"true");
  assert.equal(await cold.locator("form").getAttribute("method"),"post");
  assert.ok(await cold.locator("form fieldset").evaluate(el=>el.disabled===true));
  assert.ok(await cold.getByLabel(/^Email$/i).evaluate(el=>el.matches(":disabled")));
  assert.ok(await cold.getByLabel(/^Password$/i).evaluate(el=>el.matches(":disabled")));
  assert.ok(await cold.locator("form button[type=submit]").isDisabled());
 }
 const google=cold.getByRole("button",{name:"Continue with Google"});
 if(await google.count()) assert.ok(await google.isDisabled());
 await noJs.close();
 console.log("PASS cold HTML cannot submit or launch OAuth without hydrated handlers");
 // Hold the optional stylesheet until the form is readable at mobile width.
 for (const theme of ["light","dark"]) {
   const paint=await browser.newContext({ignoreHTTPSErrors:true,serviceWorkers:"block",viewport:{width:390,height:844},isMobile:true,hasTouch:true});
   await paint.addInitScript(value=>localStorage.setItem("bm_theme",value),theme);
   let release,requested=false;
   const gate=new Promise(resolve=>{release=resolve;});
   await paint.route("**/*",async route=>{
     const u=new URL(route.request().url());
     if(u.origin===app)return route.continue();
     if(u.hostname==="fonts.googleapis.com"){
       requested=true;await gate;
       return route.fulfill({contentType:"text/css",body:":root{--bm-test-font:ready}"});
     }
     return route.abort();
   });
   const probe=await paint.newPage();
   try {
     await probe.goto(app+"/auth/login",{waitUntil:"commit",timeout:60000});
     await probe.waitForFunction(()=> {
       const field=document.querySelector('input[type=email]');
       return field && field.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}) && !field.matches(":disabled");
     },null,{timeout:45000});
     if (!requested) await probe.waitForTimeout(500);
     assert.ok(requested,"Optional stylesheet request should be pending");
     assert.equal(await probe.evaluate(()=>document.documentElement.classList.contains("light-mode")),theme==="light");
     assert.ok(await probe.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
     release();
     await probe.waitForFunction(()=>getComputedStyle(document.documentElement).getPropertyValue("--bm-test-font").trim()==="ready");
     console.log("PASS visible, enabled mobile sign-in before optional stylesheet and late activation",theme);
   } finally {release();await paint.close();}
 }
 await page.goto(app+"/today",{waitUntil:"domcontentloaded",timeout:60000});
 await page.waitForURL(url=>url.origin===app&&url.pathname==="/auth/login",{timeout:60000});
 await login("/auth/login","/today");console.log("PASS first password sign-in behind private listener");
 await assertQuietEntry();
 await logout();console.log("PASS sign-out cleared cookies and reached same-origin login");
 await login("/auth/login?next="+encodeURIComponent("/settings?section=profile"),"/settings",true);
 assert.equal(new URL(page.url()).searchParams.get("section"),"profile");
 console.log("PASS first attempt after logout preserves approved origin and next query");
 await logout();
 await page.getByRole("button",{name:"Continue with Google"}).click({timeout:60000});
 await page.waitForURL(url=>url.origin===app&&url.pathname==="/today",{timeout:90000});
 const audit=await page.evaluate(async url=>await (await fetch(url)).json(),db+"/fixture/audit");
 assert.equal(audit.password,2);assert.equal(audit.logout,2);assert.equal(audit.authorize,1);assert.equal(audit.pkce,1);
 assert.equal(devAuth.length,0,"No production dev-auth credential POST");
 assert.deepEqual(external,[],"No unapproved navigation, including the private listener");
 assert.ok(navigations.every(o=>o===app||o===db||o==="null"));
 console.log("PASS actual OAuth PKCE callback exchange, apex-equivalent app origin, zero external navigation");
 console.log("Synthetic operation counts",JSON.stringify(audit));
}catch(e){await diagnostics();throw e;}finally{await browser.close();}
