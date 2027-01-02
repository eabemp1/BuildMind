// Compiled app browser proof; synthetic founder and read-only fixture Work drafts.
import { chromium } from "@playwright/test";
import assert from "node:assert/strict";

const ip = process.argv[2];
assert.match(ip, /^\d+\.\d+\.\d+\.\d+$/);
const app = "https://fixture-supabase:38445", db = "https://bm-auth-fixture-20270101.supabase.co";
const browser = await chromium.launch({args: ["--no-proxy-server",
  "--host-resolver-rules=MAP fixture-supabase " + ip + ", MAP bm-auth-fixture-20270101.supabase.co " + ip + ", MAP * ~NOTFOUND"]});
const id = i => "20000000-0000-4000-8000-" + String(i).padStart(12,"0");
const marker = "PRIVATE_SYNTHETIC_TEST_NOTE";
const draft = (i) => ({
  id:id(i), kind:"evidence_test", project_id:id(10+i), title:i===1?"First-customer test":"Signup test",
  status:"draft", inputs:{}, edits:{}, note:null, updated_at:"2027-01-01T00:00:00Z",
  payload:{title:i===1?"First-customer test":"Signup test",summary:"Private test",variants:[{id:"test",label:"Test",text:i===1?"Action: Contact five consenting founders.\n\nWhat to record: Replies.":"Action: Try signup.\n\nWhat to record: Blockers."}],needs:[],sections:[],
  evidence:{status:"founder_report",sourceDate:"2027-01-01"}}
});

async function check(width,height) {
  const context = await browser.newContext({viewport:{width,height},isMobile:width<760,hasTouch:width<760,ignoreHTTPSErrors:true,serviceWorkers:"block", reducedMotion:"reduce", acceptDownloads:true});
  await context.addInitScript(() => Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText:()=>Promise.reject(new Error("synthetic clipboard denied"))}}));
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  const privateRequests=[], workMutations=[], inference=[];
  page.on("pageerror", e => console.log("Page error",e.message.slice(0,160)));
  await context.route("**/*",async route=>{
    const req=route.request(), url=new URL(req.url());
    if ((url.href+" "+(req.postData()??"")).includes(marker)) privateRequests.push(url.pathname);
    if (![app,db].includes(url.origin)) return route.abort();
    if (/^\/api\/(ai\/|agents\/)/.test(url.pathname) && new URL(page.url()).pathname==="/work") { inference.push(url.pathname); return route.abort(); }
    if (url.pathname.startsWith("/api/work") && req.method()!=="GET") { workMutations.push(url.pathname); return route.abort(); }
    if(url.pathname==="/api/user/behavior-state"&&req.method()==="GET"&&url.search.includes("install_prompt_shown")) return route.fulfill({json:{ok:true,values:{install_prompt_shown:true}}});
    if (url.pathname==="/api/work/items") {
      const key=url.searchParams.get("id");
      if(key===id(1)||key===id(2)) return route.fulfill({json:{ok:true,projectName:key===id(1)?"Cedar":"Oak",item:draft(key===id(1)?1:2)}});
      if(!key) return route.fulfill({json:{ok:true,items:[draft(1),draft(2)].map(d=>({...d,project:d.id===id(1)?"Cedar":"Oak"})),project:{name:"Cedar",stage:"Validation",problem:"Scheduling",targetUsers:"Founders",description:"Test only"}}});
      return route.fulfill({status:404,json:{ok:false}});
    }
    return route.continue();
  });
  const button=name=>page.getByRole("button",{name,exact:true});
  const field=name=>page.getByLabel(name,{exact:true});
  const shot=async name=>{
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),"Horizontal overflow");
    await page.screenshot({path:`work-test-session-${width}-${name}.png`,fullPage:true,animations:"disabled"});
  };
  try {
    await page.goto(app+"/auth/login",{waitUntil:"domcontentloaded",timeout:60000});
    await page.getByLabel(/^Email$/i).fill("qa@fixture.invalid");
    await page.getByLabel(/^Password$/i).fill("fixture-password-not-real");
    await page.getByLabel(/^Password$/i).press("Enter");
    await page.waitForURL(app+"/today",{waitUntil:"domcontentloaded",timeout:60000});
    await page.goto(app+"/work?item="+id(1),{waitUntil:"domcontentloaded",timeout:60000});
    await page.addLocatorHandler(button("Not now").first(),async()=>button("Not now").first().click());
    await page.addLocatorHandler(button("Skip tour").first(),async()=>button("Skip tour").first().click());
    await button("Open test worksheet").waitFor({timeout:45000});
    await shot("closed");
    await button("Open test worksheet").click();
    assert.equal(await button("Review notes").isDisabled(),true);
    await field("Attempts made").fill("5");
    await field("Attempts with desired result").fill("6");
    await page.getByText("Desired results cannot exceed the total attempts.").waitFor();
    assert.equal(await button("Review notes").isDisabled(),true);
    await field("Attempts with desired result").fill("2");
    await field("What did you actually observe?").fill(marker+" Two of five replied.");
    await page.getByText("40.0%",{exact:true}).waitFor();
    await shot("measured");
    await button("Review notes").click();
    const report=page.getByRole("textbox",{name:"Notes for reflection",exact:true});
    await report.waitFor();
    const value=await report.inputValue();
    assert.match(value,/Project: Cedar/);
    assert.match(value,/Observed proportion: 40.0%/);
    assert.match(value,/not independently verified/);
    await button("Copy notes").click();
    await page.getByText("Automatic copy failed.",{exact:false}).waitFor();
    await button("Select notes").click();
    assert.equal(await report.evaluate(el=>el.selectionEnd-el.selectionStart),value.length);
    await shot("recovery");
    const download=page.waitForEvent("download");
    await button("Download notes").click();
    assert.equal((await download).suggestedFilename(),"work-test-notes.txt");
    let cancelled=false;
    page.once("dialog",async d=>{cancelled=d.message().includes("session-only");await d.dismiss();});
    await button("Back to Work").click();
    assert.ok(cancelled);
    assert.equal(await report.inputValue(),value);
    await field("Attempts with desired result").fill("0");
    await page.getByText("0.0%",{exact:true}).waitFor();
    assert.equal(await report.count(),0);
    await page.goto(app+"/work?item="+id(2),{waitUntil:"domcontentloaded",timeout:60000});
    await button("Open test worksheet").click();
    assert.equal(await field("What did you actually observe?").inputValue(),"");
    assert.equal(await field("Attempts made").inputValue(),"");
    assert.equal(await button("Review notes").isDisabled(),true);
    assert.deepEqual(privateRequests,[]);
    assert.deepEqual(workMutations,[]);
    assert.deepEqual(inference,[]);
    console.log("PASS",width,"scope, measured zero, export failure, download, leave cancellation, no private content or Work mutation requests");
  } catch (error) {
    await page.screenshot({path:`work-test-session-${width}-failure.png`,fullPage:true,animations:"disabled"}).catch(()=>{});
    throw error;
  } finally {await context.close();}
}
try {for(const [w,h] of [[320,760],[390,844],[1280,900]]) await check(w,h);}
finally {await browser.close();}
