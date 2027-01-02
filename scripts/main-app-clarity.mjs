import { chromium, devices } from "@playwright/test";
import assert from "node:assert/strict";

const local = process.env.BM_MAIN_UI_LOCAL === "1";
const baseline = process.env.BM_MAIN_UI_BASELINE === "1";
const ip = process.argv[2];
assert.match(ip, /^\d+\.\d+\.\d+\.\d+$/);
const app = local ? "https://127.0.0.1:38445" : "https://fixture-supabase:38445";
const db = local ? "https://127.0.0.1:38446" : "https://bm-auth-fixture-20270101.supabase.co";
const browser = await chromium.launch({ ...(process.env.BM_QA_CHROMIUM ? { executablePath: process.env.BM_QA_CHROMIUM } : {}), args: ["--no-proxy-server", ...(local ? [] : ["--host-resolver-rules=MAP fixture-supabase " + ip + ", MAP bm-auth-fixture-20270101.supabase.co " + ip + ", MAP * ~NOTFOUND"])] });
const projectName = "Cedar Scheduling";
const peerName = "Field Notes";

async function check(label, width, height, theme, device) {
  const context = await browser.newContext({ viewport:{width,height}, userAgent:device&&devices[device].userAgent, isMobile:!!device, hasTouch:!!device, ignoreHTTPSErrors:true, serviceWorkers:"block", reducedMotion:"reduce" });
  const page = await context.newPage();
  page.setDefaultTimeout(25000);
  const errors=[], blocked=[], writes=[];
  page.on("pageerror",error=>errors.push(error.message));
  await page.addInitScript(mode=>{try{localStorage.setItem("bm_theme",mode);localStorage.setItem("bm_qa","1");}catch{}},theme);
  await context.route("**/*", route => {
    const req=route.request(), url=new URL(req.url());
    if (![app,db].includes(url.origin)) {blocked.push(url.origin);return route.abort();}
    if (/^\/api\/(ai\/|work\/missions|agents\/)/.test(url.pathname)) {blocked.push(url.pathname);return route.abort();}
    // Observe the underlying dashboard for a returning founder who already dismissed
    // this day’s briefing. This read-only fixture state avoids an unrelated modal.
    if(req.method()==="GET"&&url.pathname==="/api/founder-memory") return route.fulfill({json:{data:{briefing_dismissed_date:new Date().toISOString().slice(0,10)}}});
    if(url.pathname==="/api/progress/recorded") {
      return route.fulfill({json:{checkins:[{day:"2027-01-01",recordedAt:"2027-01-01T12:00:00Z",title:"Asked a shop owner about missed bookings",label:"Partial",suggestedStep:"Try one more customer conversation."}],reflections:[{id:"10000000-0000-4000-8000-000000000001",day:"2027-01-01",recordedAt:"2027-01-01T12:30:00Z",title:"Recorded what the shop owner tried",label:"Reflection recorded",note:{label:"Learning",text:"The shop owner used a paper calendar. This is illustrative fixture data."},suggestedStep:"Ask another shop owner about their workaround."}]}});
    }
    if (!['GET','HEAD','OPTIONS'].includes(req.method()) && url.origin===app && url.pathname.startsWith('/api/')) {writes.push({method:req.method(),path:url.pathname});return route.abort();}
    if (!['GET','HEAD','OPTIONS'].includes(req.method()) && url.origin===db && !url.pathname.startsWith('/auth/v1/')) {writes.push({method:req.method(),path:url.pathname});return route.abort();}
    return route.continue();
  });
  const button = name => page.getByRole("button", {name,exact:true});
  const top = () => page.locator('main').evaluate(el=>el.scrollTop=0);
  const shot = async name => {
    await page.waitForTimeout(350);
    const path=`main-app-clarity-${baseline?'before':'after'}-${label}-${theme}-${name}.png`;
    await page.screenshot({path,animations:"disabled"});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`overflow ${name}`);
    console.log('SCREEN',path);
  };
  const hit = async locator => {
    await locator.scrollIntoViewIfNeeded();
    return locator.evaluate(el=>{const r=el.getBoundingClientRect();return r.height>=44&&r.left>=-1&&r.right<=innerWidth+1&&el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));});
  };
  try {
    await page.goto(app+"/auth/login",{waitUntil:"domcontentloaded",timeout:60000});
    await page.getByLabel(/^Email$/i).fill("qa@fixture.invalid");
    await page.getByLabel(/^Password$/i).fill("fixture-password-not-real");
    await page.getByLabel(/^Password$/i).press("Enter");
    await page.waitForURL(app+"/today",{waitUntil:"domcontentloaded",timeout:60000});
    const task=page.locator('[data-tour="today-task"]').first();
    await task.waitFor({timeout:90000});
    await page.waitForTimeout(900);
    await top();await shot("today-guided");
    const expand = button("Show full dashboard");
    if(await expand.isVisible()) await expand.press("Enter");
    const start=task.locator('[data-tour="today-start"]');
    await start.waitFor({timeout:30000});
    await top();await shot("today-full");
    assert.match(await task.innerText(),/Ask 3 founders/);
    if(!baseline){
      const disclosure=task.getByText("Recommendation context",{exact:true});
      const contextDetails=task.locator('.today-clarity-context');
      assert.equal(await contextDetails.getAttribute('open'),null);
      const actionBox=await start.boundingBox(), detailBox=await disclosure.boundingBox();
      assert.ok(actionBox.y < detailBox.y,'focus control must precede supporting context');
      assert.ok(actionBox.height>=44,'focus control touch target');
      const primaryContrast=await start.evaluate(el=>{
        const rgb=(value)=>value.match(/[\d.]+/g).slice(0,3).map(Number);
        const lum=(v)=>v.map(n=>{const c=n/255;return c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4;}).reduce((a,b,i)=>a+b*[.2126,.7152,.0722][i],0);
        const c=getComputedStyle(el),l1=lum(rgb(c.color)),l2=lum(rgb(c.backgroundColor));
        return (Math.max(l1,l2)+.05)/(Math.min(l1,l2)+.05);
      });
      assert.ok(primaryContrast>=4.5,'focus control text contrast: '+primaryContrast);
      await disclosure.press("Enter");
      assert.notEqual(await contextDetails.getAttribute('open'),null);
      assert.match(await contextDetails.innerText(),/Before building a new reminder/);
      await shot("today-context-open");
      await disclosure.press("Enter");
      assert.equal(await contextDetails.getAttribute('open'),null);
      // The native brief opens the original detail content without moving the task.
      const initialBrief = width < 950
        ? page.getByRole('button',{name:/Founder brief.*View/}).first()
        : page.getByRole('button',{name:'See details',exact:true});
      const briefId=await initialBrief.getAttribute('aria-controls');
      assert.ok(briefId);
      // Identify the same visible toggle after its View/Hide accessible name changes.
      const brief=page.locator('button[aria-controls='+JSON.stringify(briefId)+']:visible');
      assert.ok(await hit(brief),'Founder brief must be an accessible touch target');
      await brief.press('Enter');
      assert.equal(await brief.getAttribute('aria-expanded'),'true');
      await page.getByRole('heading',{name:'Founder brief details',exact:true}).waitFor();
      if(width<950) {
        const close=page.getByRole('button',{name:'Close',exact:true}).first();
        await close.press('Enter');
        assert.ok(await brief.evaluate(el=>document.activeElement===el));
      } else await brief.press('Enter');
      assert.equal(await brief.getAttribute('aria-expanded'),'false');
      // A preset is real timer state, not a decorative chip.
      const presets=task.getByRole('group',{name:'Block length'});
      const ten=presets.getByRole('button',{name:'10m',exact:true});
      assert.ok(await hit(ten),'Focus preset touch target');
      await ten.press('Enter');
      assert.equal(await ten.getAttribute('aria-pressed'),'true');
      assert.match(await start.innerText(),/10-minute focus block/);
      await start.press("Enter");
      await task.getByRole('timer').waitFor();
      await top();await shot("today-focusing");
      await task.getByRole('button',{name:"Pause",exact:true}).press("Enter");
      await task.getByRole('button',{name:"Resume",exact:true}).waitFor();
      await top();await shot("today-paused");
      await task.getByRole('button',{name:"Resume",exact:true}).press("Enter");
      await task.getByRole('button',{name:"Pause",exact:true}).waitFor();
      await task.getByRole('button',{name:"Stop",exact:true}).press("Enter");
      await start.waitFor();
    }
    // Use the actual navigation drawer or rail, not a test-only route switch.
    if(width<768) {
      const toggle=button("Toggle navigation");
      await toggle.click();
      const projects=page.locator('nav:visible a[href="/projects"]').first();
      await projects.waitFor();
      await shot("navigation");
      await projects.click();
      await page.waitForURL(app+"/projects");
    } else {
      const projects=page.locator('nav:visible a[href="/projects"]').first();
      await projects.waitFor();await projects.press("Enter");
      await page.waitForURL(app+"/projects");
    }
    await page.getByRole('heading',{name:projectName,exact:true}).waitFor({timeout:60000});
    await page.getByRole('heading',{name:peerName,exact:true}).waitFor();
    await top();await shot("projects");
    if(!baseline){
      const peer=page.locator('.projects-clarity-card').filter({has:page.getByRole('heading',{name:peerName,exact:true})});
      const current=page.locator('.projects-clarity-card').filter({has:page.getByRole('heading',{name:projectName,exact:true})});
      assert.match(await current.innerText(),/0 of 2 tasks done/);
      assert.match(await peer.innerText(),/1 of 2 tasks done/);
      assert.ok(await hit(current.getByRole('link',{name:'Open project'})));
      assert.ok(await current.getByRole('link',{name:'Open project'}).getAttribute('href').then(h=>h.startsWith('/projects/')));
      const filter=page.getByRole('tab',{name:'Idea',exact:true});
      await filter.press('Enter');await peer.waitFor();assert.equal(await current.count(),0);
      await page.getByRole('tab',{name:'All',exact:true}).press('Enter');await current.waitFor();
      const more=button(`More options for ${peerName}`);
      await more.press('Enter');
      const remove=button('Delete project');
      await remove.waitFor();
      assert.ok(await hit(remove),'unclipped menu item');
      await shot('projects-menu');
      const set=button('Make this the current project');assert.ok(await hit(set),'unclipped current-project menu');
      await remove.press('Escape');assert.equal(await more.getAttribute('aria-expanded'),'false');assert.ok(await more.evaluate(el=>document.activeElement===el));
      await more.press('Enter');await remove.press('Enter');await page.getByText(/Delete "Field Notes"\?/).waitFor();await button('Cancel').press('Enter');
      await button('Show progress chart').press('Enter');await button('Hide progress chart').waitFor();await button('Hide progress chart').press('Enter');
    }
    await page.goto(app+"/progress",{waitUntil:"domcontentloaded",timeout:60000});
    await page.getByRole('heading',{name:"Progress",exact:true}).waitFor();
    await page.getByText('Asked a shop owner about missed bookings',{exact:true}).waitFor({timeout:60000});
    await top();await shot('progress');
    if(!baseline){
      const group=page.getByRole('group',{name:'Progress views'});
      const choices=group.getByRole('button');assert.equal(await choices.count(),5);
      for(const choice of await choices.all()){assert.ok(await hit(choice),'tab touch/bounds/pointer');}
      await group.getByRole('button',{name:'Patterns',exact:true}).press('Enter');
      assert.equal(await group.getByRole('button',{name:'Patterns',exact:true}).getAttribute('aria-pressed'),'true');
      await group.getByRole('button',{name:'This week',exact:true}).press('Enter');
      await page.getByText('Asked a shop owner about missed bookings',{exact:true}).waitFor();
      const reflection=page.getByRole('link',{name:'Open saved reflection'});
      assert.match(await reflection.getAttribute('href'),/\/reflect\?project=.*reflectionId=/);
      await page.goto(app+"/progress?tab=patterns",{waitUntil:'domcontentloaded'});
      assert.equal(await page.getByRole('group',{name:'Progress views'}).getByRole('button',{name:'Patterns',exact:true}).getAttribute('aria-pressed'),'true');
    }
    assert.equal(errors.length,0,errors.join('; '));
    console.log('PASS',label,theme,baseline?'baseline observation':'task/control/evidence, project menu/filter/route/chart, progress views/deep-link, navigation',`blocked side effects ${writes.length}, external requests ${blocked.length}`);
  } catch(error) {
    await page.screenshot({path:`main-app-clarity-${baseline?'before':'after'}-${label}-${theme}-failure.png`}).catch(()=>{});
    console.log('URL',page.url(),'body',(await page.locator('body').innerText()).slice(0,1800),'errors',errors);
    throw error;
  } finally {await context.close();}
}
try {
  for(const [label,width,height,device] of [['desktop',1440,960,undefined],['mobile',390,844,'iPhone 13'],['compact',320,740,'Pixel 5']]){
    if(baseline && label==='compact')continue;
    for(const theme of ['light','dark']) await check(label,width,height,theme,device);
  }
} finally { await browser.close(); }
