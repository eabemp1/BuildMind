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
    await page.screenshot({path:"work-find-goals-"+width+"-"+name+".png", animations:"disabled"});
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "horizontal overflow");
  };
  const unexpected = [];
  let noProject=false, holdTask=false, releaseTask;
  const waiting = new Promise(resolve => { releaseTask = resolve; });
  await context.route("**/*",route=>{
    const request=route.request(), url=new URL(request.url());
    if (![app, db].includes(url.origin)) return route.abort();
    if (url.pathname === "/api/user/behavior-state" && request.method()==="GET" && url.search.includes("install_prompt_shown"))
      return route.fulfill({json:{ok:true, values:{install_prompt_shown:true}}});
    // The project can resolve before the task. A premature interview would
    // replace the founder's actual suggestion while they are about to tap.
    if (holdTask && url.pathname === "/api/user/behavior-state" && url.searchParams.get("keys")==="today_action_cache")
      return waiting.then(() => route.fulfill({json:{ok:true,values:{}}}));
    // Existing VoiceSample reads once on mount, even inside closed More ways to work.
    if (url.pathname==="/api/work/voice" && !url.search && request.method()==="GET")
      return route.fulfill({json:{ok:true,sample:""}});
    if (url.pathname==="/api/work/items" && request.method()==="GET")
      return route.fulfill({json:{ok:true,items:[],project:noProject || !url.searchParams.has("projectId") ? null : {name:"Cedar",stage:"Idea",problem:"Scheduling",targetUsers:"Shops",description:"Test"}}});
    if (/^\/api\/(ai|work|agents)\//.test(url.pathname)) {
      if (new URL(page.url()).pathname==="/work") unexpected.push(url.pathname);
      return route.abort();
    }
    return route.continue();
  });
  try {
    await page.goto(app+"/auth/login", {waitUntil:"domcontentloaded", timeout:60000});
    await field(/^Email$/i).fill("qa@fixture.invalid");
    await field(/^Password$/i).fill("fixture-password-not-real");
    await field(/^Password$/i).press("Enter");
    await page.waitForURL(app+"/today",{waitUntil:"domcontentloaded",timeout:60000});
    holdTask=true;
    await page.goto(app+"/work",{waitUntil:"domcontentloaded",timeout:60000});
    await tab(/^Library/).waitFor({timeout:45000});
    await page.addLocatorHandler(button("Not now").first(), async () => button("Not now").first().click());
    await page.addLocatorHandler(button("Skip tour").first(), async () => button("Skip tour").first().click());
    const pending=page.getByText("Checking your next step…",{exact:true});
    await pending.waitFor({timeout:45000});
    assert.equal(await page.locator(".wd-home .wk-hero:visible").count(),0);
    await field("Search work").fill("What should I charge?");
    await page.locator('[data-work-tool="existing:pricing_test"]').waitFor();
    await field("Search work").press("Escape");
    await pending.waitFor();
    assert.equal(await page.locator(".wd-home .wk-hero:visible").count(),0);
    releaseTask();
    await page.getByRole("button",{name:/Suggested for Cedar.*Where to find people/}).waitFor({timeout:45000});
    console.log("PASS",width,"no premature interview during delayed task read, search usable, correct Idea suggestion");
    const browse = button("Browse 35 tools");
    await browse.waitFor();
    await page.evaluate(()=>window.scrollTo(0,0));
    assert.equal(await browse.getAttribute("aria-expanded"),"false");
    assert.equal(await field("Tool group").isVisible(),false);
    assert.equal(await page.locator(".wd-groups summary:visible").count(),0);
    assert.equal(await page.locator(".wd-home .wk-hero:visible").count(),1);
    assert.equal(await page.getByRole("region",{name:"Recent",exact:true}).count(),0);
    await shot("first");
    const search=field("Search work");
    const term="Find my first customer";
    await search.fill("pricing");
    await button("Close tools").waitFor();
    assert.ok(await field("Tool group").isVisible());
    await search.press("Escape");
    await browse.waitFor();
    assert.equal(await search.inputValue(),"");
    assert.ok(await search.evaluate(el=>el===document.activeElement));
    await browse.click();
    assert.equal(await page.locator(".wd-groups summary:visible").count(),5);
    await shot("browse");
    await field("Tool group").selectOption("build");
    await search.fill(term);
    await button("Search all groups").press("Enter");
    assert.equal(await search.inputValue(),term);
    assert.ok(await search.evaluate(el=>el===document.activeElement));
    const row=page.locator('[data-work-tool="existing:prospects"]');
    await row.waitFor();
    const advice = page.getByRole("region",{name:"First win"});
    await advice.getByText(/Keep the source/).waitFor();
    await search.evaluate(el=>el.scrollIntoView({block:"center"}));
    await shot("prospects");
    let warned=false;
    page.once("dialog",async d=>{ warned=d.message().includes("AI allowance"); await d.dismiss(); });
    await row.press("Enter");
    assert.ok(warned);
    assert.equal(await search.inputValue(),term);
    assert.ok(await row.isVisible());
    for (const [query,id] of [["validate my idea","existing:validation_kit"],["build an MVP","existing:build_plan"],
        ["What should I charge?","existing:pricing_test"],["launch my product","existing:launch_plan"],
        ["raise money","pitch_outline"],["grow my audience","content_calendar"]]) {
      await search.fill(query);
      await page.locator('[data-work-tool="'+id+'"]').waitFor();
    }
    await search.fill("What should I charge?");
    await advice.getByText(/specific price/).waitFor();
    await search.fill("launch my product");
    assert.equal(await advice.count(),0);
    await search.fill("nonexistentgoal");
    await page.getByText("No matching tools",{exact:true}).waitFor();
    await button("Show all tools").click();
    assert.equal(await page.locator("[data-work-tool]").count(),35);
    assert.equal(await page.locator(".wd-groups details[open]").count(),0);
    await button("Close tools").click();
    assert.equal(await field("Tool group").isVisible(),false);
    assert.ok(await search.evaluate(el=>el===document.activeElement));
    noProject=true;
    await page.reload({waitUntil:"domcontentloaded",timeout:60000});
    const choose=page.getByRole("link",{name:/Choose a project/});
    await choose.waitFor({timeout:45000});
    assert.equal(await choose.getAttribute("href"),"/projects");
    assert.equal(await page.locator(".wd-home button.wk-hero").count(),0);
    await page.evaluate(()=>window.scrollTo(0,0));
    await shot("choose");
    assert.deepEqual(unexpected,[]);
    console.log("PASS",width,"one suggestion, direct search, Escape, full catalogue, project selection recovery");
    console.log("PASS",width,"goal searches, mismatched group recovery, keyboard cancellation, reset, no generation");
  } finally {releaseTask(); await context.close();}
}
try {
  for(const [width,height] of [[1440,960],[820,1024],[390,844],[320,720]]) await check(width,height);
} finally {await browser.close();}
