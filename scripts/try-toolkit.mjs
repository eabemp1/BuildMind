import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "@playwright/test";

const ip = process.argv[2];
assert.match(ip, /^\d+\.\d+\.\d+\.\d+$/);
const base = "http://" + ip + ":3000";
const browser = await chromium.launch({args:["--no-proxy-server"]});
const markers = ["PrivateAudience88", "PrivateGoal77", "EditOnly66"];
const stages = ["Idea", "Validation", "Launch", "Growth", "Revenue"];
const titles = ["Customer interview guide","One-person trial test","Launch invitation","Channel experiment","Pricing conversation"];
const bounded = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
  [...document.querySelectorAll("main button,main input,main textarea,header a")].every(el=>{
    const r=el.getBoundingClientRect();
    return r.left>=-1 && r.right<=innerWidth+1;
  }));

async function check(width, height, dark=false) {
  const mobile = width < 768, name = width + (dark ? "-dark" : "");
  const context = await browser.newContext({viewport:{width,height}, hasTouch:mobile, isMobile:mobile,
    acceptDownloads:true, serviceWorkers:"block"});
  const requests=[], events=[], errors=[];
  const page=await context.newPage();
  page.on("pageerror", e => errors.push(e.message));
  await page.addInitScript(theme => {
    localStorage.setItem("bm_theme",theme);
    Object.defineProperty(navigator,"clipboard",{configurable:true,value:{
      writeText: async text => {window.syntheticClip=text;}
    }});
  },dark?"dark":"light");
  await context.route("**/*",async route => {
    const req=route.request(), url=new URL(req.url());
    requests.push(req.url()+" "+(req.postData()||""));
    if(url.origin!==base) return route.abort();
    if(url.pathname.startsWith("/api/")) {
      if(url.pathname==="/api/analytics/funnel-event" && req.method()==="POST") events.push(req.postDataJSON());
      return route.fulfill({json:{ok:true}});
    }
    return route.continue();
  });
  const shot = suffix => page.screenshot({path:"try-"+name+"-"+suffix+".png",fullPage:true,animations:"disabled"});
  const button = name => page.getByRole("button",{name,exact:true});
  const draft=page.locator("#sample-draft"), audience=page.locator("#kit-audience"), goal=page.locator("#kit-goal");
  const route = base+"/try?utm_source=fixture&utm_medium=private&utm_campaign=sample";
  try {
    const start=Date.now();
    await page.goto(route,{waitUntil:"domcontentloaded",timeout:60000});
    await draft.waitFor();
    await page.waitForFunction(()=>document.querySelector("#sample-draft")?.value.includes("Walk me through"));
    const ready=Date.now()-start;
    assert.ok(ready<60000);
    await page.waitForFunction(()=>document.documentElement.classList.contains("light-mode")===!localStorage.getItem("bm_theme")?.includes("dark"));
    // The first-touch fixture event doubles as a check that React is mounted.
    for(let i=0; i<100 && !events.some(e=>e.step==="action_preview_view"); i++) await page.waitForTimeout(100);
    assert.ok(events.some(e=>e.step==="action_preview_view"));
    const copyBottom=await button("Copy draft").evaluate(el=>Math.ceil(el.getBoundingClientRect().bottom));
    assert.ok(copyBottom<=height,"Initial copy button below the viewport at "+name+" bottom "+copyBottom);
    console.log("PASS",name,"initial copy bottom",copyBottom,"viewport height",height);
    await shot("idea");
    for(const [i,stage] of stages.entries()){
      await button(stage).click();
      assert.equal(await button(stage).getAttribute("aria-pressed"),"true");
      assert.equal(await page.locator("#draft-label").innerText(),titles[i]);
      assert.ok(await bounded(page),stage+" overflows at "+width);
      const value=await draft.inputValue();
      assert.ok(value.length>200);
      await button("Copy draft").click();
      assert.equal(await page.evaluate(()=>window.syntheticClip),value);
      if (i===1) console.log("PASS",name,"usable default ms",ready,"stage + copy within two clicks");
    }
    await button("Idea").press("Enter");
    await audience.fill("   ");
    await goal.fill("   ");
    assert.ok((await draft.inputValue()).includes("Independent tutors"));
    await audience.fill("X".repeat(900));
    await goal.fill("Q".repeat(900));
    assert.equal((await audience.inputValue()).length,80);
    assert.equal((await goal.inputValue()).length,140);
    assert.ok(await bounded(page));
    await audience.fill('PrivateAudience88 <img src=x onerror=alert(1)> 🥭');
    await goal.fill("PrivateGoal77 • 了解需求");
    await button("Launch").press("Enter");
    assert.ok((await draft.inputValue()).includes("PrivateGoal77 • 了解需求"));
    assert.equal(await page.locator('img[src="x"]').count(),0);
    assert.ok(await page.evaluate(()=>document.activeElement.textContent.includes("Launch")));
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(()=>document.activeElement.textContent.trim()),"Growth");
    const edit="EditOnly66 🌻\n"+await draft.inputValue();
    await draft.fill(edit);
    await button("Growth").click();
    await button("Launch").click();
    await goal.fill("PrivateGoal77 updated");
    assert.equal(await draft.inputValue(),edit);
    await button("Use updated draft").click();
    assert.ok((await draft.inputValue()).includes("updated"));
    await button("Undo reset").click();
    assert.equal(await draft.inputValue(),edit);
    await button("Copy draft").click();
    assert.equal(await page.evaluate(()=>window.syntheticClip),edit);
    const downloaded=page.waitForEvent("download");
    await button("Save .txt").click();
    const file=await downloaded;
    assert.equal(file.suggestedFilename(),"buildmind-launch.txt");
    assert.equal(await readFile(await file.path(),"utf8"),edit);
    await page.evaluate(()=>{navigator.clipboard.writeText=async()=>{throw Error("denied");};});
    await button("Copy draft").click();
    await page.getByText(/Couldn’t copy automatically/).waitFor();
    assert.ok(await draft.evaluate(el=>el===document.activeElement && el.selectionStart===0 && el.selectionEnd===el.value.length));
    await draft.fill("   ");
    assert.ok(await button("Copy draft").isDisabled() && await button("Save .txt").isDisabled());
    await button("Idea").click();
    await audience.fill("Independent bookshops");
    await goal.fill("How do staff handle special orders?");
    await button("Growth").click();
    await shot("growth");
    assert.ok(await bounded(page));
    const signup=page.locator('a[href="/auth/login?tab=signup"]');
    assert.equal(await signup.count(),2);
    assert.equal(page.url(),route);
    const local=await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage,document.cookie,
      [...document.links].map(a=>a.href)]));
    // Keep the signup navigation on this page. Exercise the existing click
    // handler while preventing navigation to a real account flow.
    await signup.first().evaluate(el=>el.addEventListener("click",e=>e.preventDefault(),{once:true}));
    await signup.first().click();
    for(let i=0; i<50 && !events.some(e=>e.step==="action_preview_signup_click");i++) await page.waitForTimeout(100);
    const funnel=events.filter(e=>e.step?.startsWith("action_preview_"));
    assert.deepEqual(funnel.map(e=>e.step),["action_preview_view","action_preview_copy","action_preview_signup_click"]);
    assert.ok(funnel.every(e=>e.vid===funnel[0].vid && e.source==="fixture" && e.campaign==="sample"));
    const traffic=JSON.stringify(requests)+local;
    assert.ok(markers.every(m=>!traffic.includes(m)));
    assert.ok(!requests.some(r=>r.includes("/api/ai/")));
    assert.deepEqual(errors,[]);
    console.log("PASS",name,"5 templates, bounds, blanks, Unicode, literal HTML, keyboard, edits, undo, exact text download, clipboard mock + denial, privacy and signup attribution");
  } catch(error) {
    await shot("failure").catch(()=>{});
    console.error("Observed events",events.map(e=>e.step),"browser errors",errors);
    throw error;
  } finally {await context.close();}
}
try {
  for(const [w,h,dark] of [[1440,960,false],[390,844,false],[320,740,false],[390,844,true]])
    await check(w,h,dark);
} finally {await browser.close();}
