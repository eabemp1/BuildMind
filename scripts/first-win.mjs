// Same synthetic proxy and compiled app as the existing isolated browser job.
import { chromium, devices } from "@playwright/test";
import assert from "node:assert/strict";

const ip = process.argv[2];
assert.match(ip, /^\d+\.\d+\.\d+\.\d+$/);
const app = "https://fixture-supabase:38445";
const db = "https://bm-auth-fixture-20270101.supabase.co";
const browser = await chromium.launch({args: ["--no-proxy-server",
  "--host-resolver-rules=MAP fixture-supabase " + ip + ", MAP bm-auth-fixture-20270101.supabase.co " + ip + ", MAP * ~NOTFOUND"]});

async function check(label, width, height, device) {
  const context = await browser.newContext({
    viewport: {width, height}, userAgent: device && devices[device].userAgent,
    isMobile: !!device, hasTouch: !!device, ignoreHTTPSErrors: true, serviceWorkers: "block"
  });
  const page = await context.newPage();
  const writes = [];
  await context.route("**/*", route => {
    const req = route.request(), url = new URL(req.url());
    if (![app,db].includes(url.origin) || url.pathname.startsWith("/api/ai/")) return route.abort();
    if (url.pathname === "/api/user/behavior-state" && req.method() === "PATCH") {
      const values = req.postDataJSON()?.values ?? {};
      writes.push(...Object.keys(values));
    }
    return route.continue();
  });
  const account = page.getByRole("button",{name:"Account menu"});
  const tour = page.getByRole("button",{name:"Product tour",exact:true});
  const screenshot = name => page.screenshot({path:"first-win-"+label+"-"+name+".png", animations:"disabled"});
  const quiet = async name => {
    await page.locator('[data-tour="today-task"]').first().waitFor({timeout:90000});
    await page.waitForTimeout(1800);
    assert.equal(await page.locator("[data-tour-ui]").count(),0);
    assert.equal(await page.getByText("Install BuildMind for daily reminders",{exact:true}).count(),0);
    assert.ok(!writes.includes("install_prompt_shown") && !writes.includes("tour_state"));
    await screenshot(name);
    console.log("PASS",label,width,name,"task visible, no automatic overlay or passive prompt write");
  };
  try {
    await page.goto(app+"/auth/login",{waitUntil:"domcontentloaded",timeout:60000});
    await page.getByLabel(/^Email$/i).fill("qa@fixture.invalid");
    await page.getByLabel(/^Password$/i).fill("fixture-password-not-real");
    await page.getByLabel(/^Password$/i).press("Enter");
    await page.waitForURL(app+"/today",{waitUntil:"domcontentloaded",timeout:60000});
    await quiet("fresh");
    page.setDefaultTimeout(16000);
    const btn = name => page.getByRole("button",{name,exact:true});
    const task = page.locator('[data-first-win="task"]');
    await task.waitFor();
    assert.equal(await page.getByText("Change task or audience",{exact:true}).count(),1);
    assert.match(await task.locator('[data-tour="today-work"]').innerText(),/interview guide/i);
    assert.equal(await task.locator('[data-tour="today-work"]').count(),1);
    assert.equal(await page.locator('[data-tour="today-start"]').count(),0);
    assert.equal(await page.locator("#checkin").isVisible(),false);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await btn("Why this").waitFor();
    if(width>=768){
      const rail = page.locator('nav:visible').filter({has:btn("More tools")}).first();
      await rail.waitFor();
      assert.equal(await rail.locator('a[href="/customers"]').count(),0);
      await btn("More tools").press("Enter");
      await page.locator('nav:visible a[href="/customers"]').first().waitFor();
      await btn("Fewer tools").press("Enter");
    }
    await btn("Show full dashboard").press("Enter");
    await page.locator('[data-tour="today-start"]').waitFor();
    await screenshot("expanded");
    await btn("Simplify dashboard").press("Enter");
    await task.waitFor();
    await task.getByRole("button",{name:"Check in",exact:true}).press("Enter");
    await page.locator("#checkin").waitFor();
    await page.waitForFunction(()=>document.activeElement?.id==="checkin");
    await screenshot("outcome");
    assert.ok(!writes.includes("tour_state"));
    console.log("PASS",width,"one action, contextual tool, reveal and restore, outcome keyboard focus");
    await account.press("Enter");
    await tour.waitFor();
    if (label === "ios") {
      const help = page.locator("summary").filter({hasText:"Install BuildMind"});
      await help.press("Enter");
      await page.getByText(/In Safari, tap Share/).waitFor();
      await screenshot("instructions");
      await help.press("Escape");
    } else {
      await tour.press("Escape");
    }
    assert.ok(await account.evaluate(el => el === document.activeElement));
    await page.keyboard.press("Enter");
    await tour.waitFor();
    for (let i=0; i<8 && !(await tour.evaluate(el => el === document.activeElement)); i++)
      await page.keyboard.press("Tab");
    assert.ok(await tour.evaluate(el => el === document.activeElement));
    await page.keyboard.press("Enter");
    const start = page.getByRole("button",{name:"Start the tour",exact:true});
    await start.waitFor();
    await page.waitForFunction(()=>document.activeElement?.textContent?.includes("Start the tour"));
    await page.keyboard.press("Tab");
    assert.ok(await page.evaluate(()=>document.activeElement?.textContent?.includes("Skip tour")));
    await page.keyboard.press("Escape");
    await start.waitFor({state:"detached"});
    assert.ok(await account.evaluate(el => el === document.activeElement));
    console.log("PASS",label,"keyboard menu, tour focus loop, escape and focus return");
    await page.reload({waitUntil:"domcontentloaded",timeout:60000});
    writes.length=0;
    await quiet("return");
    await account.click();
    await page.getByRole("button",{name:"Logout",exact:true}).click();
    await page.waitForURL(app+"/auth/login",{waitUntil:"domcontentloaded",timeout:60000});
    assert.ok(!(await context.cookies(app)).some(c=>c.name.includes("-auth-token")&&!c.name.includes("code-verifier")));
    console.log("PASS",label,"logout");
  } catch (error) {
    console.log((await page.locator("body").innerText()).slice(0,1100));
    await screenshot("failure").catch(()=>{});
    throw error;
  } finally {
    await context.close();
  }
}
try {
  await check("desktop",1440,900);
  await check("tablet",820,1024);
  await check("ios",390,844,"iPhone 13");
  await check("android",320,740,"Pixel 5");
} finally { await browser.close(); }
