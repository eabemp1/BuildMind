import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
const ip=process.argv[2];assert.match(ip,/^\d+\.\d+\.\d+\.\d+$/);
const app="https://fixture-supabase:38445",db="https://bm-auth-fixture-20270101.supabase.co";
const browser=await chromium.launch({args:["--no-proxy-server",`--host-resolver-rules=MAP fixture-supabase ${ip}, MAP bm-auth-fixture-20270101.supabase.co ${ip}, MAP * ~NOTFOUND`]});
const id=n=>"20000000-0000-4000-8000-"+String(n).padStart(12,"0");
const marker="PRICING_PRIVATE_FIXTURE_你好";
async function check(width,height){
  const context=await browser.newContext({viewport:{width,height},isMobile:width<760,hasTouch:width<760,ignoreHTTPSErrors:true,serviceWorkers:"block",reducedMotion:"reduce"});
  await context.addInitScript(()=>Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText:()=>Promise.reject(new Error("fixture denied"))}}));
  const page=await context.newPage();page.setDefaultTimeout(20000);
  const button=name=>page.getByRole("button",{name,exact:true});
  const field=name=>page.getByLabel(name,{exact:true});
  const privateRequests=[],mutations=[],inference=[];
  let projectId="";
  const make=(n)=>({id:id(n),project_id:n===1?projectId:id(999),kind:"pricing_page",title:"Fixture pricing draft",inputs:{},edits:{},status:"draft",note:null,updated_at:"2027-01-01T00:00:00Z",payload:{title:"Fixture pricing draft",summary:"Review real pricing",variants:[],needs:[],sections:[{heading:"Starter",body:"[add: price]"}]}});
  const shot=async name=>{assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),"No horizontal overflow");await page.screenshot({path:`work-pricing-conversation-${width}-${name}.png`,fullPage:true,animations:"disabled"});};
  await context.route("**/*",route=>{
    const req=route.request(),url=new URL(req.url());
    if((url.href+" "+(req.postData()??"")).includes(marker)||(url.href+" "+(req.postData()??"")).includes(encodeURIComponent(marker)))privateRequests.push(url.pathname);
    if(![app,db].includes(url.origin))return route.abort();
    if(/^\/api\/(ai|agents)\//.test(url.pathname)&&new URL(page.url()).pathname==="/work"){inference.push(url.pathname);return route.abort();}
    if(url.pathname.startsWith("/api/work")&&req.method()!=="GET"){mutations.push(url.pathname);return route.abort();}
    if(url.pathname==="/api/user/behavior-state"&&req.method()==="GET"&&url.search.includes("install_prompt_shown"))return route.fulfill({json:{ok:true,values:{install_prompt_shown:true}}});
    if(url.pathname==="/api/work/items"){
      const key=url.searchParams.get("id");
      if(key===id(1)||key===id(2))return route.fulfill({json:{ok:true,item:make(key===id(1)?1:2),projectName:"Cedar"}});
      if(!key)return route.fulfill({json:{ok:true,items:[],project:{name:"Cedar",stage:"Validation",targetUsers:"Founders",description:"Fixture",problem:"Scheduling"}}});
      return route.fulfill({status:404,json:{ok:false}});
    }
    if(url.pathname==="/api/work/voice")return route.fulfill({json:{ok:true,sample:""}});
    return route.continue();
  });
  try{
    await page.goto(app+"/auth/login",{waitUntil:"domcontentloaded",timeout:60000});
    await field(/^Email$/i).fill("qa@fixture.invalid");await field(/^Password$/i).fill("fixture-password-not-real");await field(/^Password$/i).press("Enter");
    await page.waitForURL(app+"/today",{waitUntil:"domcontentloaded",timeout:60000});
    const active=()=>{const key=Object.keys(localStorage).find(k=>k.startsWith("bm_u:")&&k.endsWith(":buildmind_active_project_id"));return key?localStorage.getItem(key):null;};
    await page.waitForFunction(active,{},{timeout:45000});projectId=await page.evaluate(active);assert.match(projectId,/^[0-9a-f-]{36}$/);
    await page.goto(app+"/work?item="+id(1),{waitUntil:"domcontentloaded",timeout:60000});
    await page.addLocatorHandler(button("Not now").first(),async()=>button("Not now").first().click());
    await page.addLocatorHandler(button("Skip tour").first(),async()=>button("Skip tour").first().click());
    await button("Open pricing conversation").waitFor({timeout:45000});await button("Open pricing conversation").click();
    assert.equal(await button("Review pricing notes").isDisabled(),true);
    assert.equal(await field("Price and terms actually presented").inputValue(),"");
    await field("What was their response?").selectOption("expressed_interest");
    await page.getByText("Record the actual price and terms presented",{exact:false}).waitFor();assert.equal(await button("Review pricing notes").isDisabled(),true);
    await field("Price and terms actually presented").fill("GHS 50 per month");await field("Past behavior or cost").fill("Used paper reports");await field("What did they say or do?").fill(marker);
    await page.getByText("Stated willingness is not a sale",{exact:false}).waitFor();await shot("recorded");
    await button("Review pricing notes").click();const report=field("Pricing notes for reflection");const value=await report.inputValue();assert.match(value,/Expressed willingness to pay/);assert.match(value,/GHS 50 per month/);assert.match(value,/not independently verified/);
    await button("Copy pricing notes").click();await page.getByText("Automatic copy failed.",{exact:false}).waitFor();assert.equal(await report.evaluate(el=>el.selectionEnd-el.selectionStart),value.length);
    await shot("recovery");let cancelled=false;page.once("dialog",async d=>{cancelled=d.message().includes("session-only");await d.dismiss();});await button("Back").click();assert.ok(cancelled);assert.equal(await report.inputValue(),value);
    await field("What was their response?").selectOption("declined");assert.equal(await report.count(),0);await page.getByText("Do not assume lowering the price",{exact:false}).waitFor();
    await page.goto(app+"/work?item="+id(2),{waitUntil:"domcontentloaded",timeout:60000});
    await page.getByRole("heading",{name:"Fixture pricing draft"}).waitFor();assert.equal(await button("Open pricing conversation").count(),0);
    assert.deepEqual(privateRequests,[]);assert.deepEqual(mutations,[]);assert.deepEqual(inference,[]);
    console.log("PASS",width,"scope, price evidence and reaction, copy failure, cancelled navigation, no requests");
  }catch(e){await page.screenshot({path:`work-pricing-conversation-${width}-failure.png`,fullPage:true,animations:"disabled"}).catch(()=>{});throw e;}
  finally{await context.close();}
}
try{for(const [w,h] of [[320,760],[390,844],[1280,900]])await check(w,h);}finally{await browser.close();}
