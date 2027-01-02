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
    await page.screenshot({path:"layout-review-"+width+"-"+name+".png", animations:"disabled"});
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "horizontal overflow");
  };
  const blocked = [];
  page.on("pageerror", e => console.log("Browser error", e.message.slice(0,160)));
  await context.route("**/*", route => {
    const req = route.request(), url = new URL(req.url());
    if (![app,db].includes(url.origin)) return route.abort();
    if (url.pathname === "/api/reflections/saved") return route.fulfill({json:{ok:true,reflection:null,checkin:{action:"Interview a shop owner about reordering",outcome:"partial"}}});
    if (url.pathname === "/api/user/behavior-state" && req.method() === "GET" && url.search.includes("install_prompt_shown"))
      return route.fulfill({json:{ok:true, values:{install_prompt_shown:true}}});
    if (/^\/api\/(ai\/|work\/missions|agents\/)/.test(url.pathname)) {
      blocked.push(url.pathname);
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
    await page.addLocatorHandler(button("Not now").first(), async () => button("Not now").first().click());
    await page.addLocatorHandler(button("Skip tour").first(), async () => button("Skip tour").first().click());
    const compare = async (left,right) => {
      const first = await left.boundingBox(), second = await right.boundingBox();
      if (width === 1440) assert.ok(second.x >= first.x + first.width - 1);
      else assert.ok(second.y >= first.y + first.height - 1);
      for (const box of [first,second]) assert.ok(box.x >= 0 && box.x + box.width <= width + 1);
    };
    await page.goto(app+"/reflect",{waitUntil:"domcontentloaded",timeout:60000});
    const notes = page.locator(".reflection-main");
    await notes.waitFor({timeout:40000});
    await compare(notes,page.locator(".reflection-review"));
    const evidence = page.locator(".reflection-attachments summary");
    await evidence.press("Enter");
    await page.locator("#reflect-file-input").waitFor({state:"attached"});
    await page.getByRole("button",{name:/Upload markdown/}).waitFor();
    await evidence.press("Enter");
    await page.locator("main").evaluate(el=>el.scrollTop=0);
    await shot("reflect");
    await page.goto(app+"/insights",{waitUntil:"domcontentloaded",timeout:60000});
    await button("Trends").click();
    const cards = page.locator(".patterns-grid").last().locator(":scope > div");
    await page.getByText("When you build",{exact:true}).first().waitFor();
    await compare(cards.nth(0),cards.nth(1));
    await shot("trends");
    await button("Patterns").click();
    await shot("patterns");
    console.log("PASS",width,"layout, attachment disclosure, trends and patterns, calls blocked at fixture",blocked.length);
  } catch (error) {
    await page.screenshot({path:"layout-review-"+width+"-failure.png"}).catch(()=>{});
    console.log(page.url(), (await page.locator("body").innerText()).slice(0,1000), blocked);
    throw error;
  } finally { await context.close(); }
}
try {
  for (const [width,height] of [[1440,960],[820,1024],[390,844],[320,720]]) await check(width,height);
} finally { await browser.close(); }
