import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
const ip = process.argv[2];
assert.match(ip, /^\d+\.\d+\.\d+\.\d+$/);
const app = "https://fixture-supabase:38445", db = "https://bm-auth-fixture-20270101.supabase.co";
const browser = await chromium.launch({args:["--no-proxy-server",`--host-resolver-rules=MAP fixture-supabase ${ip}, MAP bm-auth-fixture-20270101.supabase.co ${ip}, MAP * ~NOTFOUND`]});
async function check(width,height) {
  const context=await browser.newContext({viewport:{width,height},isMobile:width<760,hasTouch:width<760,ignoreHTTPSErrors:true,serviceWorkers:"block",reducedMotion:"reduce"});
  await context.addInitScript(()=>Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText:()=>Promise.reject(new Error("Fixture: permission denied"))}}));
  const page=await context.newPage();page.setDefaultTimeout(20000);
  const button=name=>page.getByRole("button",{name,exact:true});
  const field=name=>page.getByLabel(name,{exact:true});
  const writes=[],unexpected=[];
  const shot=async name=>{assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),"No horizontal overflow");await page.screenshot({path:`work-brief-recovery-${width}-${name}.png`,animations:"disabled"});};
  await context.route("**/*",route=>{
    const req=route.request(),url=new URL(req.url());
    if(![app,db].includes(url.origin))return route.abort();
    if(url.pathname==="/api/user/behavior-state"&&req.method()==="GET"&&url.search.includes("install_prompt_shown"))return route.fulfill({json:{ok:true,values:{install_prompt_shown:true}}});
    if(url.pathname==="/api/work/items"&&req.method()==="GET")return route.fulfill({json:{ok:true,items:[],project:{name:"Cedar",stage:"Validation",problem:"Scheduling",targetUsers:"Shop owners",description:"Fixture"}}});
    if(url.pathname==="/api/work/voice"&&req.method()==="GET")return route.fulfill({json:{ok:true,sample:""}});
    if(url.pathname==="/api/work/generate"&&req.method()==="POST") {writes.push(req.postDataJSON());return route.fulfill({status:503,json:{ok:false,error:"Synthetic connection failure"}});}
    if(/^\/api\/(ai|work|agents)\//.test(url.pathname)){if(new URL(page.url()).pathname==="/work")unexpected.push(url.pathname);return route.abort();}
    return route.continue();
  });
  try{
    await page.goto(app+"/auth/login",{waitUntil:"domcontentloaded",timeout:60000});
    await field(/^Email$/i).fill("qa@fixture.invalid");await field(/^Password$/i).fill("fixture-password-not-real");await field(/^Password$/i).press("Enter");
    await page.waitForURL(app+"/today",{waitUntil:"domcontentloaded",timeout:60000});
    await page.goto(app+"/work?kind=survey",{waitUntil:"domcontentloaded",timeout:60000});
    await page.addLocatorHandler(button("Not now").first(),async()=>button("Not now").first().click());
    await page.addLocatorHandler(button("Skip tour").first(),async()=>button("Skip tour").first().click());
    const learn=field("What do you need to find out?"),audience=field("Who will answer it?");
    await learn.fill("Fixture measurement of <checkout> friction 你好");await audience.fill("Shop owners");
    await button("Prepare").click();await page.getByRole("alert").filter({hasText:"Synthetic connection failure"}).waitFor();
    assert.equal(writes.length,1);assert.equal(writes[0].kind,"survey");assert.ok(writes[0].projectId);assert.equal(writes[0].inputs.learn,"Fixture measurement of <checkout> friction 你好");
    await button("Keep a copy of this brief").click();const backup=field("Unsaved brief backup");
    assert.match(await backup.inputValue(),/<checkout> friction 你好/);await button("Copy brief").click();await page.getByText("Could not copy automatically.",{exact:false}).waitFor();
    assert.ok(await backup.evaluate(el=>document.activeElement===el));await shot("copy-failure");
    await learn.fill("Updated private fixture answer");assert.match(await backup.inputValue(),/Updated private fixture answer/);assert.doesNotMatch(await backup.inputValue(),/<checkout>/);
    let warned=false;page.once("dialog",async d=>{warned=d.message().includes("Unsaved answers");await d.dismiss();});await button("Back").click();assert.ok(warned);assert.equal(await learn.inputValue(),"Updated private fixture answer");
    assert.equal(await page.evaluate(()=>localStorage.getItem("bm_work_last_survey")),null);await shot("retained");
    page.once("dialog",d=>d.accept());await button("Back").click();await page.getByRole("tab",{name:/Library/}).waitFor();
    assert.equal(writes.length,1);assert.deepEqual(unexpected,[]);console.log("PASS",width,"private brief recovery, failure, cancel, no additional writes");
  }catch(e){await page.screenshot({path:`work-brief-recovery-${width}-failure.png`}).catch(()=>{});throw e;}finally{await context.close();}
}
try{for(const [w,h] of [[320,720],[390,844],[1280,900]])await check(w,h);}finally{await browser.close();}
