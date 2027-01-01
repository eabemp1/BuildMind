import { chromium } from "@playwright/test";
import assert from "node:assert/strict";

const ip = process.argv[2];
assert.match(ip, /^\d+\.\d+\.\d+\.\d+$/);
const app = "https://fixture-supabase:38445", db = "https://bm-auth-fixture-20270101.supabase.co";
const browser = await chromium.launch({args: ["--no-proxy-server",
  "--host-resolver-rules=MAP fixture-supabase " + ip + ", MAP bm-auth-fixture-20270101.supabase.co " + ip + ", MAP * ~NOTFOUND"]});

async function check(width, height) {
  const context = await browser.newContext({viewport: {width, height}, isMobile: width < 760,
    hasTouch: width < 760, ignoreHTTPSErrors: true, serviceWorkers: "block", reducedMotion: "reduce"});
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const button = name => page.getByRole("button", {name, exact:true});
  const tab = name => page.getByRole("tab", {name});
  const field = name => page.getByLabel(name, {exact:true});
  const shot = async name => {
    await page.waitForTimeout(250);
    await page.screenshot({path:"work-find-"+width+"-"+name+".png", animations:"disabled"});
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "horizontal overflow");
  };
  const blocked = [];
  page.on("pageerror", e => console.log("Browser error", e.message.slice(0,160)));
  const id = i => "20000000-0000-4000-8000-" + String(i).padStart(12,"0");
  const items = Array.from({length:35}, (_, i) => ({
    id: id(i), kind:"survey", title:i >= 33 ? "Checkout interviews" : "Customer survey " + (i+1),
    status:i >= 33 ? "used" : "draft", project:"Cedar", project_id:id(i===34 ? 111 : 222),
    outcome:i >= 33 ? "reply" : null, updated_at:new Date().toISOString()
  }));
  items[1] = {...items[1], id:"prep:"+id(1), source:"prep", task:"Prepare a launch", title:"Launch notes"};
  items[34].kind = "evidence_test";
  const reads = [];
  let listMode = "ready";
  const see = text => page.getByText(text,{exact:false}).first().waitFor();
  const project = {name:"Cedar",stage:"Validation",problem:"Scheduling",targetUsers:"Shops",description:"Test"};
  const warnAndCancel = async () => {
    let warned = false;
    page.once("dialog", async dialog => { warned = dialog.message().includes("allowance"); await dialog.dismiss(); });
    await page.getByRole("button",{name:/Launch notes/}).click();
    assert.ok(warned);
  };
  await context.route("**/*", route => {
    const req = route.request(), url = new URL(req.url());
    if (![app,db].includes(url.origin)) return route.abort();
    if (url.pathname === "/api/user/behavior-state" && req.method() === "GET" && url.search.includes("install_prompt_shown"))
      return route.fulfill({json:{ok:true, values:{install_prompt_shown:true}}});
    if (/^\/api\/(ai\/|work\/missions|agents\/)/.test(url.pathname)) {
      if (new URL(page.url()).pathname === "/work") blocked.push(url.pathname);
      return route.abort();
    }
    if (url.pathname === "/api/work/items") {
      const key = url.searchParams.get("id");
      if (!key) {
        if (listMode === "error") return route.fulfill({status:503,json:{ok:false}});
        if (listMode === "unknown") return route.fulfill({json:{ok:true}});
        return route.fulfill({json:{ok:true,items:listMode==="empty"?[]:items,project}});
      }
      reads.push(key);
      if (key===id(34) && reads.length===2) return route.fulfill({json:{ok:true,projectName:"Cedar",item:{...items[34],payload:{title:"Checkout interviews",variants:[{text:"Which payment step took the longest?"}]}}}});
      return route.fulfill({status:404,json:{ok:false,error:"Saved example unavailable"}});
    }
    return route.continue();
  });
  try {
    await page.goto(app+"/auth/login", {waitUntil:"domcontentloaded", timeout:60000});
    await field(/^Email$/i).fill("qa@fixture.invalid");
    await field(/^Password$/i).fill("fixture-password-not-real");
    await field(/^Password$/i).press("Enter");
    await page.waitForURL(app+"/today",{waitUntil:"domcontentloaded",timeout:60000});
    await page.goto(app+"/work",{waitUntil:"domcontentloaded",timeout:60000});
    await tab(/^Library 35$/).waitFor({timeout:45000});
    await page.addLocatorHandler(button("Not now").first(), async () => button("Not now").first().click());
    await page.addLocatorHandler(button("Skip tour").first(), async () => button("Skip tour").first().click());
    const library = tab(/^Library/);
    await page.locator(".wd-home .wk-hero").first().waitFor();
    await field("Search work").focus();
    await page.evaluate(()=>window.scrollTo(0,0));
    await shot("new");
    assert.equal(await page.locator(".wd-groups details[open]").count(),0);
    assert.equal(new Set(await page.locator("[data-work-tool]").evaluateAll(els=>els.map(e=>e.dataset.workTool))).size,35);
    await page.locator(".wd-groups summary").first().press("Enter");
    assert.equal(await page.locator(".wd-groups details[open]").count(),1);
    await warnAndCancel();
    assert.deepEqual(reads,[]);
    await field("Tool group").selectOption("build");
    await field("Search work").fill("WhatsApp");
    await button("Show all tools").waitFor();
    await field("Tool group").selectOption("reach");
    await field("Search work").fill("WhatsApp");
    await page.getByRole("button",{name:/WhatsApp message/}).first().waitFor();
    await field("Search work").evaluate(el=>el.scrollIntoView({block:"center"}));
    await shot("tools");
    assert.equal(await field("Search work").inputValue(),"WhatsApp");
    assert.equal(await field("Tool group").inputValue(),"reach");
    assert.equal(await page.getByRole("region",{name:"Recommended for you"}).count(),0);
    assert.equal(await page.getByRole("region",{name:"Reach people"}).getByRole("button",{name:/WhatsApp message/}).count(),1);
    await tab(/^Library/).press("Enter");
    await button("Show 5 older").waitFor();
    assert.equal(await page.getByText("Start a customer interview",{exact:false}).count(),0);
    assert.equal(await field("Saved project").isVisible(),false);
    await page.evaluate(()=>window.scrollTo(0,0));
    await shot("saved");
    await button("Filters").press("Enter");
    await field("Search saved work").fill("checkout");
    await field("Saved project").selectOption(id(111));
    await field("Saved status").selectOption("used");
    await field("Recorded result").selectOption("reply");
    await page.getByText("1 of 35 loaded").waitFor();
    const row = page.getByRole("button",{name:/Checkout interviews/});
    assert.equal(await row.count(),1);
    await row.evaluate(el=>el.scrollIntoView({block:"end"}));
    await shot("results");
    await row.press("Enter");
    await page.getByText("Saved example unavailable").waitFor();
    assert.deepEqual(reads,[id(34)]);
    await row.press("Enter");
    await see("Which payment step took the longest?");
    await shot("reopened");
    await button("Back to Work").press("Enter");
    await page.waitForFunction(()=>document.activeElement?.textContent?.includes("Checkout interviews"));
    assert.equal(await library.getAttribute("aria-selected"),"true");
    assert.equal(await field("Search saved work").inputValue(),"checkout");
    assert.equal(await field("Saved project").inputValue(),id(111));
    assert.equal(await field("Recorded result").inputValue(),"reply");
    await page.getByText("1 of 35 loaded").waitFor();
    await field("Search saved work").fill("unrelated");
    await page.getByText("No matching saved work").waitFor();
    await button("Clear filters").click();
    await warnAndCancel();
    assert.deepEqual(reads,[id(34),id(34)]);
    console.log("PASS",width,"missing draft recovery, successful open, Back restores filters and keyboard focus");
    listMode="error";
    await page.reload({waitUntil:"domcontentloaded",timeout:60000});
    await button("Retry").waitFor();
    await library.click();
    await see("Could not load your saved work");
    assert.equal(await page.getByText(/Nothing saved/).count(),0);
    await shot("unavailable");
    listMode="unknown";
    const unknown=page.waitForResponse(r=>r.url().includes("/api/work/items"));
    await button("Retry library").click();
    await unknown;
    await see("Could not load your saved work");
    assert.equal(await page.getByText(/Nothing saved/).count(),0);
    listMode="empty";
    await button("Retry library").click();
    await see("Nothing saved yet");
    await page.getByRole("button",{name:/Start a customer interview/}).waitFor();
    await shot("empty");
    console.log("PASS",width,"collapsed 35 tools, no promotions above saved work, both legacy warnings, failed and incomplete reads, retry, verified empty");
    console.log("PASS",width,"35 rows, matching project ID, result and status, exact item GET, missing item, reset and safe cancel");
    assert.deepEqual(blocked, []);
    console.log("PASS", width, height, "Work interaction, no overflow, no mission / AI / agent requests");
  } catch (error) {
    await page.screenshot({path:"work-find-"+width+"-failure.png"}).catch(()=>{});
    console.log(page.url(), (await page.locator("body").innerText()).slice(0,1000), blocked);
    throw error;
  } finally { await context.close(); }
}
try {
  for (const [width,height] of [[1440,960],[820,1024],[390,844],[320,720]]) await check(width,height);
} finally { await browser.close(); }
