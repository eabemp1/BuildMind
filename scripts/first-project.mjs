import { chromium } from "@playwright/test";
import assert from "node:assert/strict";

const ip = process.argv[2];
assert.match(ip, /^\d+\.\d+\.\d+\.\d+$/);
const app = "https://fixture-supabase:38445", db = "https://bm-auth-fixture-20270101.supabase.co";
const browser = await chromium.launch({args: ["--no-proxy-server",
  "--host-resolver-rules=MAP fixture-supabase " + ip + ", MAP bm-auth-fixture-20270101.supabase.co " + ip + ", MAP * ~NOTFOUND"]});

async function check(width, height, dark = false, submit = false) {
  const context = await browser.newContext({viewport: {width, height}, isMobile: width < 760,
    hasTouch: width < 760, ignoreHTTPSErrors: true, serviceWorkers: "block", reducedMotion: "reduce"});
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const button = name => page.getByRole("button", {name, exact:true});
  await page.addInitScript(mode=>localStorage.setItem("bm_theme",mode),dark?"dark":"light");
  const field = name => page.getByLabel(name, {exact:true});
  const shot = async name => {
    await page.waitForTimeout(500);
    await page.screenshot({path:"first-project-"+width+(dark?"-dark":"")+"-"+name+".png", fullPage:true, animations:"disabled"});
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "horizontal overflow");
  };
  const blocked = [], errors=[], requests=[];
  page.on("pageerror", e=>errors.push(e.message));
  await context.route("**/*", route=>{
    const req=route.request(), url=new URL(req.url());
    if (![app,db].includes(url.origin)) return route.abort();
    if(url.origin===app && url.pathname.startsWith("/api/") && ["/onboarding","/today"].includes(new URL(page.url()).pathname)) {
      // No server API execution or provider/network side effects in this browser journey.
      requests.push({path:url.pathname, method:req.method()});
      if(/^\/api\/(ai|projects|onboarding|user\/welcome-email)\//.test(url.pathname) || url.pathname==="/api/user/welcome-email") blocked.push(url.pathname);
      return route.fulfill({json:{ok:true}});
    }
    return route.continue();
  });
  const name = page.locator("#setup-first"), startup = page.locator("#setup-startup");
  const idea = page.locator("#setup-idea"), note = page.locator("#setup-note");
  const next = () => button("Continue").press("Enter");
  const back = () => page.getByRole("button",{name:/Back/}).first().press("Enter");
  const stage = button("Building the first version");
  const details = "Cedar helps independent tutors reschedule missed lessons.";
  const checkScreen = async (step, screen) => {
    await page.getByRole("status").filter({hasText:step+" of 3"}).waitFor();
    await page.evaluate(()=>window.scrollTo(0,0));
    await shot(screen);
    assert.ok(await page.evaluate(() => {
      const root = document.querySelector(".onb-setup");
      return Array.from(root.querySelectorAll("label,p,button,input,textarea")).every(el=>{
        const r=el.getBoundingClientRect();
        if(!r.width) return true;
        return r.left >= -1 && r.right <= innerWidth+1 && parseFloat(getComputedStyle(el).fontSize)>=13 &&
          (!el.matches("button") || r.height>=44) && (!el.matches("input,textarea") || parseFloat(getComputedStyle(el).fontSize)>=16);
      });
    }), "readable labels, touch targets and screen bounds");
  };
  try {
    await page.goto(app+"/auth/login", {waitUntil:"domcontentloaded", timeout:60000});
    await field(/^Email$/i).fill("qa@fixture.invalid");
    await field(/^Password$/i).fill("fixture-password-not-real");
    await button("Sign In").click();
    await page.waitForURL(/\/onboarding(\?|$)/,{waitUntil:"domcontentloaded",timeout:60000});
    await name.waitFor({timeout:45000});
    await page.waitForFunction(()=>document.documentElement.classList.contains("light-mode")===!localStorage.getItem("bm_theme")?.includes("dark"));
    assert.ok(await button("Continue").isDisabled());
    await checkScreen(1,"welcome");
    await field("Your first name").fill("Ama");
    await field("Your startup name").fill("Cedar");
    await next();
    await idea.waitFor();
    await idea.fill(details);
    assert.ok(await button("Continue").isDisabled());
    await stage.press("Enter");
    assert.equal(await stage.getAttribute("aria-pressed"),"true");
    await checkScreen(2,"startup");
    await next();
    await note.waitFor();
    const concern=button("I need customers");
    assert.equal(await page.locator(".onb-chips button").count(),4);
    await button("More options").click();
    assert.equal(await page.locator(".onb-chips button").count(),13);
    await checkScreen(3,"expanded");
    // The original 1440px failure showed an install modal intercepting the toggle.
    // No forced click or unrelated overlay dismissal: prove pointer hit-testing.
    const collapse = button("Show fewer options");
    await collapse.scrollIntoViewIfNeeded();
    assert.ok(await collapse.evaluate(el=>{
      const r=el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
    }), "expanded options toggle receives pointer");
    await collapse.click();
    assert.equal(await page.locator(".onb-chips button").count(),4);
    await button("More options").press("Enter");
    assert.equal(await page.locator(".onb-chips button").count(),13);
    await collapse.press("Enter");
    assert.equal(await page.locator(".onb-chips button").count(),4);
    await concern.press("Enter");
    await note.fill("I can test with one tutor tomorrow.");
    await button("Start with Find Customers").waitFor();
    await page.getByText(/Shortlist one plausible customer/).waitFor();
    await checkScreen(3,"goal");
    await back(); await idea.waitFor();
    assert.equal(await idea.inputValue(),details);
    assert.equal(await stage.getAttribute("aria-pressed"),"true");
    await back(); await startup.waitFor();
    assert.equal(await startup.inputValue(),"Cedar");
    assert.equal(await name.inputValue(),"Ama");
    await next(); await idea.waitFor(); await next(); await note.waitFor();
    assert.equal(await note.inputValue(),"I can test with one tutor tomorrow.");
    assert.equal(await concern.getAttribute("aria-pressed"),"true");
    await button("A competitor is ahead of me").press("Enter");
    await button("Start with Today").waitFor();
    assert.equal(await page.locator(".onb-suggestion").count(),0);
    await checkScreen(3,"competing");
    assert.deepEqual(errors,[]);
    assert.deepEqual(blocked,[]);
    assert.equal(await page.getByText("Install BuildMind for daily reminders", {exact:true}).count(),0);
    console.log("PASS",width,dark?"dark":"light","zero-project routing, labels, bounds, back twice, all concerns, one vs competing goals, no AI or project submission");
    if(submit){
      assert.equal(await page.evaluate(()=>sessionStorage.getItem("bm_first_step")),null);
      await button("Start with Today").click();
      await page.waitForURL(/\/today\?first_session=true/,{waitUntil:"domcontentloaded",timeout:90000});
      const evidence=await page.evaluate(async origin=>{
        const r=await fetch(origin+"/fixture/audit");if(!r.ok)throw Error("fixture audit unavailable");return r.json();
      },db);
      assert.equal(evidence.created,1);
      assert.equal(evidence.project.name,"Cedar");
      assert.equal(evidence.project.description,details);
      assert.equal(evidence.project.biggest_blocker,null);
      assert.equal(evidence.completed,true);
      assert.equal(evidence.userUpdates,1);
      assert.ok(evidence.authUpdates>=2);
      assert.equal(evidence.deniedMutation,0);
      assert.equal(await page.evaluate(({user_id,id})=>localStorage.getItem("bm_u:"+user_id+":buildmind_active_project_id")===id,evidence.project),true);
      assert.equal(await page.evaluate(()=>sessionStorage.getItem("bm_first_step")),null);
      assert.equal(requests.filter(x=>x.path==="/api/ai/generate-roadmap"&&x.method==="POST").length,1);
      assert.ok(!requests.some(x=>x.path==="/api/ai/reflexion-strike"));
      await shot("today-handoff");
      console.log("PASS synthetic owner project creation, competing goals -> actual Today route, no fabricated blocker or first step, existing roadmap request intercepted, no provider egress or unexpected DB mutation");
    }
  } catch(e) {
    console.log("Failure path",new URL(page.url()).pathname,errors);
    await page.screenshot({path:"first-project-"+width+"-failure.png",fullPage:true}).catch(()=>{});
    throw e;
  } finally { await context.close(); }
}
try {
  for(const dims of [[1440,960],[390,844],[320,720],[390,844,true,true]]) await check(...dims);
} finally {await browser.close();}
