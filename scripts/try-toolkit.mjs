import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "@playwright/test";

const ip = process.argv[2];
assert.match(ip, /^\d+\.\d+\.\d+\.\d+$/);
const base = "http://" + ip + ":3000";
const browser = await chromium.launch({args:["--no-proxy-server"]});
const markers = ["45.17","160.22","PrivateDescription55","PrivateNote44","PrivateAudience88", "PrivateGoal77", "EditOnly66"];
const stages = ["Idea", "Validation", "Launch", "Growth", "Revenue"];
const titles = ["Problem interview guide","One-person trial test","First-use QA checklist","Channel experiment","Pricing worksheet"];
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
    page.setDefaultTimeout(12000);
    await page.goto(route,{waitUntil:"domcontentloaded",timeout:60000});
    await button("Use sample startup").waitFor();
    for(let i=0; i<100 && !events.some(e=>e.step==="action_preview_view");i++) await page.waitForTimeout(100);
    assert.ok(events.some(e=>e.step==="action_preview_view"));
    await page.waitForFunction(()=>document.documentElement.classList.contains("light-mode")===!localStorage.getItem("bm_theme")?.includes("dark"));
    const click = async label=> button(label).click();
    const description = page.locator("#kit-description"), note=page.locator("#observation"), next=page.locator("#adapted-action");
    assert.ok(await bounded(page));
    for(const stage of stages) {
      assert.ok(await button(stage).evaluate(el=>{
        const label = document.createRange();
        label.selectNodeContents(el);
        return label.getClientRects().length===1 && el.scrollWidth<=el.clientWidth;
      }), stage+" must fit without splitting or clipping");
    }
    if (mobile) assert.equal(await page.getByText("Try LessonLoop").isVisible(),false);
    await shot("context");
    await button("Use sample startup").press("Enter");
    await draft.waitFor();
    const ready=Date.now()-start;
    assert.ok(ready<60000);
    await page.waitForFunction(()=>document.activeElement?.tagName==="H1");
    await shot("sample");
    console.log("PASS",name,"sample ready in ms",ready);
    await click("Edit context");
    await description.fill("   ");
    await click("Show my action");
    assert.equal(await description.getAttribute("aria-invalid"),"true");
    await description.fill("Duka helps independent shops to check inventory.");
    await goal.fill("Find out why shops abandon their first stock count");
    await page.locator("summary").first().click();
    await audience.fill("Independent shops");
    await page.locator("#kit-task").fill("review stock levels");
    await click("Show my action");
    assert.ok((await draft.inputValue()).includes("review stock levels"));
    await click("Edit context");
    await page.locator("#kit-task").fill("");
    const journeyStart = requests.length;
    const actions = new Set();
    for(const [i,stage] of stages.entries()){
      await button(stage).press("Enter");
      assert.equal(await button(stage).getAttribute("aria-pressed"),"true");
      if(i===0) {
        await page.keyboard.press("Tab");
        assert.equal(await page.evaluate(()=>document.activeElement.textContent.trim()),"Validation");
      }
      if(stage==="Launch")await shot("brief");
      await click("Show my action");
      await draft.waitFor();
      assert.equal(await page.locator("#draft-label").innerText(),titles[i]);
      assert.ok(await bounded(page));
      const value=await draft.inputValue();
      assert.ok(value.includes("Duka")&&value.includes("Independent shops")&&value.includes("first stock count"));
      const action=await page.locator("#sample-action").textContent();
      assert.ok(action.includes("check inventory") && !action.includes("inventory. without"));
      if(stage==="Launch"||stage==="Revenue") await shot(stage.toLowerCase());
      await click("Copy draft");
      await page.getByText(/Copied\. Paste/).waitFor();
      assert.equal(await page.evaluate(()=>window.syntheticClip),value);
      await click("Reflect and adapt");
      if (mobile) {
        const back = await button("Back to worksheet").boundingBox();
        const first = await button("Completed").boundingBox();
        assert.ok(back && first && back.y < first.y && back.y + back.height <= height);
      }
      assert.equal(await next.count(),0);
      assert.equal(await note.inputValue(),"");
      assert.equal(await button("Copy reflection").count(),0);
      await note.fill("   ");
      assert.equal(await button("Save worksheet and note").count(),0);
      const observation="A shop owner asked for more time before trying this.";
      await note.fill(observation);
      await click("Copy reflection");
      const noteOnly=await page.evaluate(()=>window.syntheticClip);
      assert.equal(noteOnly,[value,"","Reflexion demo · Illustrative only",action,"No result selected","Observation · "+observation].join("\n"));
      assert.equal(await next.count(),0);
      const noteFile=page.waitForEvent("download");
      await click("Save worksheet and note");
      assert.equal(await readFile(await (await noteFile).path(),"utf8"),noteOnly);
      assert.ok(await bounded(page));
      if(stage==="Idea") await shot("note-only");
      await note.fill("");
      for(const state of ["No reply","Positive response","Completed","Partly done","Blocked","Learned something"]){
        await click(state);
        await next.waitFor();
        actions.add(await next.textContent());
        assert.ok(await bounded(page));
        if(stage==="Launch"&&(state==="No reply"||state==="Partly done")){
          await note.fill(state==="No reply"?"Nobody answered the invitation.":"A tester stopped at the unit selector.");
          await shot(state==="No reply"?"silence":"partial");
        }
      }
      await note.fill("PrivateNote44");
      if(stage==="Launch"){
        const report=page.waitForEvent("download");
        await click("Save worksheet, note and next step");
        const file=await report;
        assert.equal(file.suggestedFilename(),"buildmind-launch-reflection.txt");
        const saved=await readFile(await file.path(),"utf8");
        assert.ok(saved.startsWith(value) && saved.includes("PrivateNote44") && saved.includes(await next.textContent()));
      }
      const names = ["Check interview evidence","Check the trial result","Locate the first obstacle","Calculate conversion","Compare costs"];
      const field = label => page.getByLabel(label, {exact:true});
      await button(names[i]).press("Enter");
      assert.equal(await next.count(),0);
      assert.equal(await button("Completed").count(),0);
      const quick = button("Back to quick results");
      assert.equal(await quick.getAttribute("aria-expanded"),"true");
      await quick.press("Enter");
      await next.waitFor();
      assert.equal(await button("Learned something").getAttribute("aria-pressed"),"true");
      assert.equal(await note.inputValue(),"PrivateNote44");
      await click(names[i]);
      assert.equal(await next.count(),0);
      if (i < 3) {
        await click(["A recent workaround","Tried a sample only","Finished with help"][i]);
        assert.ok((await next.innerText()).includes(["Time one","own example","Remove one hint"][i]));
      } else if (stage==="Growth") {
        await field("Reached").fill("8");
        await field("Started").fill("9");
        await field("Finished").fill("2");
        await page.getByText(/Started cannot exceed/).waitFor();
        assert.equal(await next.count(),0);
        await click("Copy reflection");
        assert.ok((await page.evaluate(()=>window.syntheticClip)).endsWith("No result selected\nObservation · PrivateNote44"));
        await field("Started").fill("3");
        assert.ok((await next.innerText()).includes("invitation"));
        await field("Started").fill("7");
        await page.getByText(/2 of 8 finished · 25%/).waitFor();
        assert.ok((await next.innerText()).includes("first pause"));
        await quick.press("Enter");
        await click("Completed");
        await click(names[i]);
        assert.equal(await field("Started").inputValue(),"7");
      } else {
        await field("Cost per use").fill("45.17");
        await field("Uses per month").fill("3");
        await field("Monthly price").fill("125.77");
        await page.getByText(/Current monthly cost 135.51/).waitFor();
        const before = await next.innerText();
        await field("Monthly price").fill("160.22");
        assert.notEqual(await next.innerText(),before);
        await field("Monthly price").fill("10.009");
        assert.equal(await next.count(),0);
        await field("Monthly price").fill("160.22");
      }
      assert.ok(await bounded(page));
      await shot("check-"+stage);
      const download = page.waitForEvent("download");
      await click("Save worksheet, note and next step");
      const receipt = await readFile(await (await download).path(),"utf8");
      assert.ok(receipt.includes(await next.innerText()) && receipt.includes("PrivateNote44"));
      await click("Copy reflection");
      assert.equal(await page.evaluate(()=>window.syntheticClip),receipt);
      if(stage==="Revenue") {
        await page.evaluate(()=>{navigator.clipboard.writeText=async()=>{throw Error("denied")};});
        await click("Copy reflection");
        const manual=page.getByLabel("Reflection to copy");
        await manual.waitFor();
        assert.equal(await manual.inputValue(),receipt);
        assert.ok(await manual.evaluate(el=>el===document.activeElement && el.readOnly && el.selectionEnd===el.value.length));
        await note.fill("Another note");
        assert.equal(await manual.count(),0);
        await page.evaluate(()=>{navigator.clipboard.writeText=async text=>{window.syntheticClip=text};});
      }
      if(stage==="Growth") assert.ok(receipt.includes("8 / 7 / 2"));
      if(stage==="Revenue") assert.ok(receipt.includes("135.51"));
      await click("Back to worksheet");
      assert.equal(await draft.inputValue(),value);
      await click("Reflect and adapt");
      assert.equal(await quick.getAttribute("aria-expanded"),"true");
      await click("Edit context");
    }
    console.log("PASS",name,"five local checks, outcome switching, counts, price comparison, exact report and untouched worksheet");
    console.log("PASS",name,"five note-only exports, no invented action, partial counts excluded, clipboard parity and manual fallback");
    console.log("PASS",name,"single feedback mode, prior selection restored, no stale result, mobile back control above options");
    assert.equal(actions.size,30);
    const during=requests.slice(journeyStart).filter(r=>r.includes("/api/")&&!r.includes("/api/analytics/funnel-event"));
    assert.deepEqual(during,[]);
    await page.waitForFunction(()=>document.activeElement?.tagName==="H1");
    // Exercise a real select-all replacement with a populated field, including
    // native maxLength enforcement on the entire replacement.
    for(const [field,char] of [[description,"X"],[audience,"Y"],[goal,"Q"]]){
      await field.focus();
      await field.selectText();
      await page.keyboard.insertText(char.repeat(900));
    }
    assert.equal((await description.inputValue()).length,200);
    assert.equal(await audience.inputValue(),"Y".repeat(80));
    assert.equal((await goal.inputValue()).length,140);
    assert.ok(await bounded(page));
    await description.fill("PrivateDescription55 inventory for shops");
    await audience.fill('PrivateAudience88 <img src=x onerror=alert(1)> 🥭');
    await goal.fill("PrivateGoal77 • 了解需求");
    await click("Launch"); await click("Show my action");
    assert.ok((await draft.inputValue()).includes("PrivateGoal77 • 了解需求"));
    assert.equal(await page.locator('img[src="x"]').count(),0);
    const edit="EditOnly66 🌻\n"+await draft.inputValue();
    await draft.fill(edit);
    await click("Edit context"); await click("Growth"); await click("Show my action");
    await click("Edit context"); await click("Launch"); await goal.fill("PrivateGoal77 updated");
    await click("Show my action");
    assert.equal(await draft.inputValue(),edit);
    assert.ok(await button("Reflect and adapt").isDisabled());
    await click("Use updated draft"); await click("Keep edits");
    assert.equal(await draft.inputValue(),edit);
    await click("Use updated draft"); await click("Replace edits");
    assert.ok((await draft.inputValue()).includes("updated"));
    await click("Undo reset"); assert.equal(await draft.inputValue(),edit);
    await click("Copy draft");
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
    const beforeReset=await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage,document.cookie,
      [...document.links].map(a=>a.href)]));
    await click("Start over"); await click("Keep working");
    assert.equal(await draft.inputValue(),"   ");
    await click("Start over"); await click("Clear everything");
    assert.equal(await description.inputValue(),"");
    await click("Use sample startup");
    assert.ok(!(await draft.inputValue()).includes("Private"));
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
    const traffic=JSON.stringify(requests)+local+beforeReset;
    assert.ok(markers.every(m=>!traffic.includes(m)));
    assert.ok(!requests.some(r=>r.includes("/api/ai/")));
    assert.deepEqual(errors,[]);
    console.log("PASS",name,"5 stages, 30 unique next actions, bounds, blanks, Unicode, literal HTML, keyboard, edits, undo, exact text download, clipboard mock + denial, privacy and signup attribution");
  } catch(error) {
    await shot("failure").catch(()=>{});
    console.error("Observed events",events.map(e=>e.step),"browser errors",errors);
    throw error;
  } finally {await context.close();}
}
try {
  const plain=await browser.newContext({javaScriptEnabled:false,serviceWorkers:"block"});
  await plain.route("**/*",r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  const fallback=await plain.newPage();
  await fallback.goto(base+"/try",{timeout:60000,waitUntil:"domcontentloaded"});
  await fallback.screenshot({path:"try-nojs.png",fullPage:true});
  assert.ok((await fallback.locator("body").innerText()).includes("Walk me through"));
  await plain.close();
  console.log("PASS no-JS example");
  for(const [w,h,dark] of [[1440,960,false],[390,844,false],[320,740,false],[390,844,true]])
    await check(w,h,dark);
} finally {await browser.close();}
