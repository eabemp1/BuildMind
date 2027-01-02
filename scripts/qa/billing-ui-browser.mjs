// Actual compiled signed-in UI. Runtime fixture is default-held; additional
// enabled/test/error capabilities are mocked at the GET boundary, never checkout.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {chromium} from "@playwright/test";
const ip=process.argv[2],cookiePath=process.argv[3];assert.match(ip,/^\d+\.\d+\.\d+\.\d+$/);
const app="https://fixture-billing-ui:38445",db="https://bm-billing-ui-fixture.supabase.co";
const cookies=JSON.parse(readFileSync(cookiePath,"utf8"));
const browser=await chromium.launch({headless:true,args:["--no-sandbox","--no-proxy-server","--host-resolver-rules=MAP fixture-billing-ui "+ip+", MAP bm-billing-ui-fixture.supabase.co "+ip+", MAP * ~NOTFOUND"]});
const paymentAttempts=[],externalNav=[];
const payload={ok:true,authenticated:true,plan:"free",basePlan:"free",trial:{active:false,expired:true,daysRemaining:0,endsAt:null},billingStatus:null,cancelAtPeriodEnd:false,currentPeriodEnd:null};
const variants={
 "polar":{ok:true,paystack:"paused",polar:"check"},
 "ghana":{ok:true,paystack:"check",polar:"unavailable"},
 "momo-only":{ok:true,paystack:"check",polar:"unavailable",paystackCard:"unavailable",paystackMomo:"check"},
 "sandbox":{ok:true,paystack:"paused",polar:"test"},
 "unknown":{ok:true,paystack:"paused",polar:"check"}
};
function rgb(s){const m=s.match(/\d+(?:\.\d+)?/g);assert.ok(m&&m.length>=3,s);return m.slice(0,3).map(Number);}
function luminance(a){const [r,g,b]=a.map(x=>{const v=x/255;return v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4;});return 0.2126*r+0.7152*g+0.0722*b;}
async function contrast(locator){
 const c=await locator.evaluate(el=>{const s=getComputedStyle(el);return {foreground:s.color,background:s.backgroundColor};});
 const a=luminance(rgb(c.foreground)),b=luminance(rgb(c.background));
 return {...c,ratio:(Math.max(a,b)+0.05)/(Math.min(a,b)+0.05)};
}
async function dismissOptionalOverlays(page){
 const install=page.getByText("Install BuildMind for daily reminders",{exact:true});
 const tour=page.getByRole("button",{name:"Skip tour",exact:true});
 if(await install.isVisible())await install.locator("..").getByRole("button",{name:"Not now",exact:true}).click();
 if(await tour.isVisible())await tour.click();
}
async function contextFor(theme,width,variant){
 const c=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width,height:width<600?844:900},isMobile:width<600,hasTouch:width<600,serviceWorkers:"block"});
 await c.addCookies(cookies);await c.addInitScript(theme=>{
  const uid="cccccccc-0000-4000-8000-000000000000", pid="cccccccc-1111-4111-8111-111111111111", prefix="bm_u:"+uid+":";
  localStorage.setItem("bm_theme",theme);
  // The fixture is a returning founder who has already dismissed onboarding overlays.
  localStorage.setItem(prefix+"buildmind_tour_seen","1");
  localStorage.setItem(prefix+"bm_tour_v3",JSON.stringify({status:"skipped",step:0,at:new Date().toISOString(),v:1}));
  localStorage.setItem(prefix+"bm_install_prompt_shown_"+uid,"1");
  localStorage.setItem(prefix+"buildmind_active_project_id",pid);
 },theme);
 let availabilityReads=0;
 await c.route("**/*",async route=>{
  const r=route.request(),u=new URL(r.url());
  if(u.origin===app){
   if(/\/api\/billing\/(?:checkout|cancel|paystack\/verify|start-trial)/.test(u.pathname)){
    paymentAttempts.push(r.method()+" "+u.pathname);return route.abort();
   }
   if(u.pathname==="/api/billing/availability"){
    availabilityReads++;
    if(variant==="server-held")return route.continue();
    if(variant==="unknown"&&availabilityReads===1)return route.abort("failed");
    return route.fulfill({status:200,contentType:"application/json",headers:{"Cache-Control":"private, no-store"},body:JSON.stringify(variants[variant]??variants.polar)});
   }
   if(u.pathname==="/api/billing/status")return route.fulfill({status:200,contentType:"application/json",body:JSON.stringify(payload)});
   if(u.pathname.startsWith("/api/"))return route.abort();
   return route.continue();
  }
  if(u.origin===db){
   if(r.method()==="GET"||r.method()==="HEAD"||r.method()==="OPTIONS")return route.continue();
   return route.abort();
  }
  if(["data:","blob:"].includes(u.protocol))return route.continue();
  if(r.isNavigationRequest())externalNav.push(u.origin);
  return route.abort();
 });
 return {c,reads:()=>availabilityReads};
}
try{
 for(const [theme,width] of [["light",390],["dark",1440]]){
  for(const variant of ["server-held","polar","ghana","momo-only","sandbox","unknown"]){
   const {c,reads}=await contextFor(theme,width,variant);const page=await c.newPage();
   try{
    await page.goto(app+"/upgrade",{waitUntil:"domcontentloaded",timeout:60000});
    const check=page.getByRole("checkbox",{name:"Use Ghana cedi checkout (Paystack)"});
    await check.waitFor({state:"visible",timeout:60000});
    await dismissOptionalOverlays(page);
    assert.equal(new URL(page.url()).pathname,"/upgrade");
    const expectedLight=theme==="light";assert.equal(await page.locator("html").evaluate(el=>el.classList.contains("light-mode")),expectedLight);
    if(variant==="server-held"){
     await page.getByText("Ghana cedi checkout is temporarily paused.",{exact:false}).waitFor({state:"visible",timeout:60000});
     assert.ok(await check.isDisabled());assert.ok(await page.getByRole("button",{name:"Checkout unavailable",exact:true}).isDisabled());
    }else if(variant==="polar"){
     await page.getByText("International checkout: $39/month", {exact:false}).waitFor({state:"visible",timeout:60000});
     assert.ok(await check.isDisabled());const cta=page.getByRole("button",{name:"Upgrade to Builder",exact:true});assert.ok(await cta.isEnabled());
     const cc=await contrast(cta);assert.ok(cc.ratio>=4.5,JSON.stringify(cc));
    }else if(variant==="ghana"){
     await page.getByText("Local checkout price and eligibility are confirmed before redirect.",{exact:true}).waitFor({state:"visible",timeout:60000});
     assert.ok(await check.isEnabled());assert.ok(await page.getByRole("button",{name:"Checkout unavailable",exact:true}).isDisabled());
     await dismissOptionalOverlays(page);await check.check();assert.ok(await page.getByRole("button",{name:"Upgrade to Builder",exact:true}).isEnabled());
    }else if(variant==="momo-only"){
     await page.getByText("Local checkout price and eligibility are confirmed before redirect.",{exact:true}).waitFor({state:"visible",timeout:60000});
     await dismissOptionalOverlays(page);await check.check();
     const card=page.getByRole("radio",{name:"Card · automatic monthly renewal"}),momo=page.getByRole("radio",{name:"Mobile Money · pay one month manually"});
     assert.ok(await card.isDisabled());assert.ok(await momo.isChecked());assert.ok(await page.getByRole("button",{name:"Upgrade to Builder",exact:true}).isEnabled());
    }else if(variant==="sandbox"){
     await page.getByText("International checkout is Sandbox only; no live entitlement.",{exact:true}).waitFor({state:"visible",timeout:60000});
     assert.ok(await check.isDisabled());assert.ok(await page.getByRole("button",{name:"Check test checkout",exact:true}).isEnabled());
    }else{
     await page.getByText("Payment options could not be checked.",{exact:false}).waitFor({state:"visible",timeout:60000});
     assert.ok(await check.isDisabled());assert.ok(await page.getByRole("button",{name:"Checkout unavailable",exact:true}).isDisabled());
     await dismissOptionalOverlays(page);await page.getByRole("button",{name:"Check payment options again"}).click();
     await page.getByText("International checkout: $39/month",{exact:false}).waitFor({state:"visible",timeout:60000});
     assert.ok(await page.getByRole("button",{name:"Upgrade to Builder",exact:true}).isEnabled());assert.equal(reads(),2);
    }
    console.log("PASS actual compiled",theme,width,variant,"availability reads",reads());
   }catch(e){console.log("Fixture UI at",new URL(page.url()).pathname,(await page.locator("body").innerText().catch(()=>"")).slice(0,1600));throw e;}
   finally{await c.close();}
  }
  const {c}=await contextFor(theme,width,"polar");const page=await c.newPage();
  try{
   await page.goto(app+"/settings?tab=billing",{waitUntil:"domcontentloaded",timeout:60000});
   const upgrade=page.getByRole("link",{name:"Upgrade to Builder",exact:true});await upgrade.waitFor({state:"visible",timeout:60000});
   const cc=await contrast(upgrade);assert.ok(cc.ratio>=4.5,JSON.stringify(cc));
   console.log("PASS actual Settings Billing CTA contrast",theme,width,JSON.stringify(cc));
  }finally{await c.close();}
 }
 assert.deepEqual(paymentAttempts,[],"No checkout/verification/cancellation/paid action attempted");
 assert.deepEqual(externalNav,[],"No external navigation");
 console.log("PASS zero payment actions and external navigations");
}finally{await browser.close();}
