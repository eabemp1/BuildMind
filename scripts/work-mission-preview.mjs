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
    await page.screenshot({path:"work-mission-preview-"+width+"-"+name+".png", animations:"disabled"});
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "horizontal overflow");
  };
  const blocked = [];
  page.on("pageerror", e => console.log("Browser error", e.message.slice(0,160)));
  await context.grantPermissions(["clipboard-read","clipboard-write"],{origin:app});
  await context.route("**/*", route => {
    const req = route.request(), url = new URL(req.url());
    if (![app,db].includes(url.origin)) return route.abort();
    if (url.pathname === "/api/user/behavior-state" && req.method() === "GET" && url.search.includes("install_prompt_shown"))
      return route.fulfill({json:{ok:true, values:{install_prompt_shown:true}}});
    if (/^\/api\/(ai\/|work\/missions|agents\/)/.test(url.pathname)) {
      if (new URL(page.url()).pathname === "/work") blocked.push(url.pathname);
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
    await page.goto(app+"/work",{waitUntil:"domcontentloaded",timeout:60000});
    await tab(/^Library/).waitFor({timeout:45000});
    await page.addLocatorHandler(button("Not now").first(), async () => button("Not now").first().click());
    await page.addLocatorHandler(button("Skip tour").first(), async () => button("Skip tour").first().click());
    const summary = name => page.locator("summary").filter({hasText:name});
    const see = text => page.getByText(text,{exact:true}).first().waitFor();
    const click = async name => button(name).click();
    const approve = page.getByRole("checkbox",{name:/I approve this scope/});
    const begin = async () => {
      await approve.check();
      await click("Start mission preview");
      await click("Preview preparation");
      await click("Show sample result");
    };
    await tab("Missions").waitFor();
    await field("Target audience").waitFor();
    await page.getByRole("tab",{name:"Missions"}).evaluate(el => el.focus());
    await shot("start");
    assert.ok(await button("Start mission preview").isDisabled());
    await tab("Missions").press("ArrowRight");
    assert.equal(await tab(/^New$/).getAttribute("aria-selected"),"true");
    await tab(/^New$/).press("ArrowLeft");
    await summary("Explore all 35 tools").press("Enter");
    const tools = page.locator("[data-mission-tool]");
    assert.equal(new Set(await tools.evaluateAll(nodes=>nodes.map(n=>n.dataset.missionTool))).size,35);
    assert.equal(await tools.locator("summary small").count(),3);
    await field("Search mission tools").fill("screenshot");
    await summary("Screenshot review").click();
    await click("Find in New");
    await button("Screenshot review").waitFor();
    await tab("Missions").click();
    await field("Search mission tools").fill("");
    await summary("Explore all 35 tools").evaluate(el=>el.scrollIntoView({block:"start"}));
    await shot("catalogue");
    await summary("Explore all 35 tools").click();
    await summary("Mission history").click();
    await see("No finished examples in this session.");
    await summary("Mission history").click();
    await approve.check();
    await field("Draft channel").selectOption("whatsapp");
    assert.ok(!await approve.isChecked());
    await approve.check();
    await click("Start mission preview");
    await click("Preview preparation");
    await click("Pause");
    assert.ok(await button("Show sample result").isDisabled());
    await summary("Activity").click();
    await shot("paused");
    await click("Resume");
    await click("Show sample result");
    await summary("Activity").click();
    await field("Sample prospects").selectOption("1");
    await click("Try shorter version");
    const message = field("Short message");
    const draft = "Hello Pine Goods, how did you handle your last restock?";
    await message.fill(draft);
    await click("Copy message");
    await see("Copied");
    assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),draft);
    await tab(/^Library/).click();
    await tab("Missions").click();
    assert.equal(await message.inputValue(),draft);
    await field("Sample prospects").evaluate(el=>el.scrollIntoView({block:"center"}));
    await shot("packet");
    await message.evaluate(el=>el.scrollIntoView({block:"center"}));
    await shot("editor");
    await click("Pause");
    assert.ok(!await message.isVisible());
    await click("Resume");
    assert.equal(await message.inputValue(),draft);
    const reviewed = page.getByRole("checkbox",{name:/I reviewed the source/});
    await reviewed.check();
    await field("Questions for the conversation").fill("What happened the last time?");
    const accept = "Approve example for manual use";
    assert.ok(await button(accept).isDisabled());
    await reviewed.check();
    await click(accept);
    await click("Simulate a manual send report");
    await see("Independent evidence · No receipt.");
    await click("Show a sample verified reply");
    await see("Business outcome · No customer or revenue confirmed.");
    await button("Plan another mission").evaluate(el=>el.scrollIntoView({block:"end"}));
    await shot("receipt");
    await click("Plan another mission");
    await summary("Mission history · 1").click();
    await summary(/Reviewed · Independent/).click();
    await see(draft);
    await see("Sample reply receipt R-01. No sale confirmed.");
    await shot("history");
    await summary("Mission history · 1").click();
    await summary("Sample conditions").click();
    await field("Example source state").selectOption("error");
    await see("Couldn’t read mission status.");
    await shot("unknown");
    await click("Retry preview");
    await context.setOffline(true);
    await see("Offline. The preview is on hold.");
    assert.ok(await button("Retry preview").isDisabled());
    await context.setOffline(false);
    await approve.waitFor();
    await field("Example source state").selectOption("missing");
    await begin();
    await see("Waiting for a source");
    await shot("missing");
    await click("Cancel mission");
    await click("Keep mission");
    await click("Cancel mission");
    await click("Confirm cancel");
    await see("Canceled");
    await click("Plan another mission");
    await summary("Sample conditions").click();
    await field("Example source state").selectOption("expired");
    await begin();
    await see("Expired");
    await click("Plan another mission");
    await summary("Mission history · 3").waitFor();
    page.once("dialog", d=>d.accept());
    await field("Sample founder").selectOption("1");
    await summary("Mission history · 0").waitFor();
    await begin();
    assert.equal(await field("Sample prospects").locator("option").first().textContent(),"Orchid Tutors");
    assert.ok(!(await page.locator(".mi").first().textContent()).includes("Pine Goods"));
    console.log("PASS",width,"35 IDs, keyboard/manual handoff, scope, pause/resume, edits, clipboard, re-entry, review, receipt, error, offline, missing, cancel, expiry, separate examples");
    assert.deepEqual(blocked, []);
    console.log("PASS", width, height, "Work interaction, no overflow, no mission / AI / agent requests");
  } catch (error) {
    await page.screenshot({path:"work-mission-preview-"+width+"-failure.png"}).catch(()=>{});
    console.log(page.url(), (await page.locator("body").innerText()).slice(0,1000), blocked);
    throw error;
  } finally { await context.close(); }
}
try {
  for (const [width,height] of [[1440,960],[390,844],[320,720]]) await check(width,height);
} finally { await browser.close(); }
