import assert from "node:assert/strict";
import { chromium } from "@playwright/test";

// Only loopback or an explicitly isolated RFC1918 Docker bridge is allowed.
// Never point this QA harness at a production or hosted app.
const origin = process.argv[2];
assert.match(origin ?? "", /^http:\/\/(?:localhost|127\.0\.0\.1|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}):\d+$/);
const browser = await chromium.launch({
  ...(process.env.BM_QA_CHROMIUM ? { executablePath: process.env.BM_QA_CHROMIUM } : {}),
  headless: true, args: ["--no-sandbox", "--no-proxy-server", "--disable-background-networking"],
});
const marker = "synthetic-landing-input-not-a-real-idea-qa";
let blockedAI = 0, attemptedFunnelWrites = 0, attemptedStats = 0, leakedMarker = 0;
const capture = (page, name) => page.screenshot({ path: `landing-proof-${name}.png`, animations: "disabled" });
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

async function visit({ width, height, dark, javascript = true, exercise = false }) {
  const suffix = `${width}-${dark ? "dark" : "light"}${javascript ? "" : "-noscript"}`;
  const context = await browser.newContext({ viewport: {width,height}, deviceScaleFactor: 1,
    isMobile: width < 500, hasTouch: width < 500, javaScriptEnabled: javascript,
    reducedMotion: "reduce", serviceWorkers: "block", acceptDownloads: true });
  if (javascript) await context.addInitScript(dark => {
    localStorage.setItem("bm_theme", dark ? "dark" : "light");
    localStorage.setItem("bm_qa", "1");
  }, dark);
  const todayAssets = new Set();
  await context.route("**/*", async route => {
    const req = route.request(), url = new URL(req.url());
    if (req.postData()?.includes(marker) || url.href.includes(marker)) leakedMarker++;
    if (url.hostname === "fonts.googleapis.com") {
      await pause(3500);
      return route.fulfill({contentType:"text/css",body:"/* controlled late optional typography */ :root{--landing-qa-font-loaded:yes}"});
    }
    if (url.origin === origin && /^\/demo\/product\/today(?:-mobile)?\.png$/.test(url.pathname)) todayAssets.add(url.pathname);
    if (url.origin === origin && !url.pathname.startsWith("/api/") && req.method() === "GET") return route.continue();
    if (url.pathname.startsWith("/api/ai/") && req.method() !== "GET") blockedAI++;
    if (url.pathname === "/api/analytics/funnel-event") attemptedFunnelWrites++;
    if (url.pathname === "/api/public/stats") attemptedStats++;
    return route.abort();
  });
  const page = await context.newPage();
  try {
    const response = await page.goto(origin + "/?qa=1", {waitUntil:"commit",timeout:60000});
    assert.equal(response.status(),200);
    const hero = page.locator(".bm-hero-window");
    const headline = hero.getByRole("heading", {level:1});
    const demo = hero.getByRole("link",{name:"Try interactive demo"});
    const signup = hero.getByRole("link",{name:"Start free",exact:true});
    const sample = hero.locator("figure[aria-labelledby='landing-proof-title']");
    const task = sample.getByRole("heading",{name:"Interview three independent café owners."});
    const reason = sample.getByText("Confirm real behavior, not just interest.",{exact:true});
    await headline.waitFor({state:"visible",timeout:30000});
    await demo.waitFor({state:"visible"});
    await signup.waitFor({state:"visible"});
    await sample.waitFor({state:"visible"});
    await task.waitFor({state:"visible"});
    await reason.waitFor({state:"visible"});
    // Wait only for the critical CSS to apply, not the deliberately delayed optional fonts.
    // Playwright's in-document RAF polling is disabled in some true
    // no-JavaScript Chromium contexts; poll computed CSS from the host.
    let cssReady=false;
    for(let attempt=0;attempt<75;attempt++){
      cssReady=await page.evaluate(()=>{const a=document.querySelector('.bm-hero-window a[href="/try"]');return a&&getComputedStyle(a).backgroundColor!=="rgba(0, 0, 0, 0)"&&getComputedStyle(a).backgroundColor!=="transparent";});
      if(cssReady)break;
      await pause(200);
    }
    assert.ok(cssReady,"critical landing CSS did not apply");
    assert.ok(await sample.getByText("Illustrative sample",{exact:true}).isVisible());
    assert.ok(await sample.getByText("Sample project, not a live workspace.",{exact:false}).isVisible());
    assert.equal(await sample.locator("a, input, [role=button]").count(),0);
    assert.equal(await sample.getByRole("button",{name:"View actual Today screen"}).count(),1);
    assert.equal(await sample.locator('[data-native-product="today"]').count(),1);
    assert.equal(await sample.locator('[data-hero-phone] [data-native-product="reflect"]').count(),1);
    assert.ok(await sample.getByText("Fictional observation",{exact:true}).isVisible());
    assert.ok(await sample.getByText("Ask one owner how they handled their last booking.",{exact:true}).isVisible());
    assert.equal(await sample.locator("img").count(),0,"native illustration is not a pasted screenshot");
    assert.equal(await sample.locator("[data-native-product] button, [data-native-product] input, [data-native-product] a").count(),0,"no simulated clickable app controls");
    assert.deepEqual([...todayAssets],[],"no screenshot request before explicit actual-screen inspection");
    assert.equal(await demo.getAttribute("href"),"/try");
    assert.equal(await signup.getAttribute("href"),"/auth/login?tab=signup");
    assert.equal(await demo.locator("button").count(),0);
    assert.equal(await signup.locator("button").count(),0);
    assert.equal(await hero.getByText("Founders signed up",{exact:true}).count(),0);
    const state=await page.evaluate(()=>{
      const hero=document.querySelector(".bm-hero-window"), figure=hero.querySelector("figure"), primary=hero.querySelector('a[href="/try"]');
      const task=figure.querySelector("h2"), reason=Array.from(figure.querySelectorAll("p")).find(el=>el.textContent==="Confirm real behavior, not just interest.");
      const panel=task.parentElement;
      // Parse resolved CSS sRGB values directly. Canvas readback is not reliable
      // in a JavaScript-disabled document; explicitly composite alpha instead.
      function parse(value){
        const parts=(value.match(/-?\d+(?:\.\d+)?/g)||[]).map(Number);
        if(value.startsWith("color(srgb "))return [...parts.slice(0,3).map(v=>v*255),parts[3]??1];
        if(value.startsWith("rgb(")||value.startsWith("rgba("))return [...parts.slice(0,3),parts[3]??1];
        throw Error("Unresolved CSS color: "+value);
      }
      function pixel(...layers){
        let r=0,g=0,b=0,a=0;
        for(const value of layers){const [nr,ng,nb,na]=parse(value);const alpha=na+a*(1-na);if(alpha){r=(nr*na+r*a*(1-na))/alpha;g=(ng*na+g*a*(1-na))/alpha;b=(nb*na+b*a*(1-na))/alpha;}a=alpha;}
        if(a<.999)throw Error("Contrast requires opaque computed colors, got "+layers.join(" + "));
        return [r,g,b];
      }
      function lum(c){return c.map(v=>v/255).map(v=>v<=0.04045?v/12.92:((v+.055)/1.055)**2.4).reduce((a,v,i)=>a+v*[.2126,.7152,.0722][i],0);}
      function contrast(a,b){const colors=[lum(a),lum(b)].sort((a,b)=>b-a);return (colors[0]+.05)/(colors[1]+.05);}
      const fbg=getComputedStyle(figure).backgroundColor,pbg=getComputedStyle(panel).backgroundColor;
      const pb=pixel(fbg,pbg), tb=pixel(getComputedStyle(primary).backgroundColor);
      const fr=figure.getBoundingClientRect(), dr=primary.getBoundingClientRect(), tr=task.getBoundingClientRect(), rr=reason.getBoundingClientRect();
      const move=figure.querySelector("[data-native-product=today] .bm-ui-next").getBoundingClientRect(), phone=figure.querySelector("[data-hero-phone] [data-native-product=reflect]").getBoundingClientRect();
      const primaryClear=phone.left>=move.right-1||phone.top>=move.bottom-1||phone.right<=move.left+1||phone.bottom<=move.top+1;
      if(!primaryClear)throw Error("Phone obscures the primary first move.");
      return {viewport:innerWidth, scrollWidth:document.documentElement.scrollWidth, proofTop:Math.round(fr.top),proofLeft:Math.round(fr.left),proofRight:Math.round(fr.right),taskTop:Math.round(tr.top),taskBottom:Math.round(tr.bottom),reasonBottom:Math.round(rr.bottom),demoBottom:Math.round(dr.bottom),theme:document.documentElement.className, contrast:contrast(tb,pixel(getComputedStyle(primary).color)),taskContrast:contrast(pb,pixel(getComputedStyle(task).color)),reasonContrast:contrast(pb,pixel(getComputedStyle(reason).color)),taskFont:parseFloat(getComputedStyle(task).fontSize),
        colors:{cta:getComputedStyle(primary).color,ctaBackground:getComputedStyle(primary).backgroundColor,figure:fbg,panel:pbg}, navBackground:getComputedStyle(document.querySelector(".bm-landing-skin nav")).backgroundColor, fontMedia:document.getElementById("bm-webfonts")?.media, fcp:Math.round(performance.getEntriesByName("first-contentful-paint")[0]?.startTime??0)};
    });
    await capture(page,suffix);
    assert.equal(state.scrollWidth,state.viewport);
    assert.ok(state.proofLeft>=0 && state.proofRight<=state.viewport);
    assert.ok(state.contrast>=4.5, `CTA contrast ${state.contrast}`);
    assert.ok(state.taskContrast>=4.5 && state.reasonContrast>=4.5, `preview contrast ${JSON.stringify(state)}`);
    assert.ok(state.taskFont>=18,`preview headline not readable: ${state.taskFont}`);
    assert.ok(state.proofTop < height*.9, `product proof below first viewport: ${state.proofTop}`);
    assert.ok(state.demoBottom < height);
    assert.ok(state.taskBottom < height && state.reasonBottom < height, `example task or reason below first viewport: ${JSON.stringify(state)}`);
    assert.equal(state.navBackground,dark&&javascript?"rgba(9, 9, 10, 0.75)":"rgba(255, 252, 246, 0.72)");
    if(javascript) assert.equal(state.theme.includes("light-mode"),!dark);
    else assert.ok(state.theme.includes("light-mode"));
    console.log("PASS",suffix,JSON.stringify(state));
    // Full page review: every essential section exists and is readable before
    // hydration. Scroll through the actual compiled page, not isolated mocks.
    const sections=[
      ["how","#how","Turn uncertainty into the next decision."],
      ["work","#work","Start with something ready to use."],
      ["features","#features","Less scattered work. More evidence."],
      ["break","#break","Find the assumption worth testing."],
      ["feedback",'section[aria-labelledby="landing-feedback-title"]',"What people who tried it told us."],
      ["pricing","#pricing","Start free. Upgrade when it helps."],
      ["final",'section[aria-labelledby="landing-final-title"]',"Make the next decision count."],
    ];
    for(const [key,selector,label] of sections){
      const section=page.locator(selector);
      assert.equal(await section.count(),1,key);
      const heading=section.getByRole("heading",{name:label,exact:true});
      await heading.waitFor({state:"visible"});
      await heading.scrollIntoViewIfNeeded();
      assert.ok(await heading.evaluate(el=>{for(let p=el;p&&p.tagName!=="BODY";p=p.parentElement){const s=getComputedStyle(p);if(s.opacity==="0"||s.visibility==="hidden"||s.display==="none")return false;}return true;}),key+" hidden");
      if(javascript&&(width===1440||width===390)&&["how","work","break","pricing"].includes(key)){
        for(const image of await section.locator('img').all()){await image.scrollIntoViewIfNeeded(); await image.evaluate(async el=>{await el.decode(); if(!el.complete||!el.naturalWidth)throw Error("Section capture did not decode");});}
        await section.screenshot({path:`landing-proof-${suffix}-section-${key}.png`,animations:"disabled"});
      }
    }
    if(javascript){
      await page.locator("#how").getByRole("button",{name:"Reflect",exact:true}).click();
      await page.locator('#how [data-native-product="reflect"]').waitFor();
    }
    for(const scene of javascript?["work","reflect"]:["work"]){
      const native=page.locator(scene==="reflect"?`#how [data-native-product="${scene}"]`:`#work [data-native-product="${scene}"]`);
      await native.scrollIntoViewIfNeeded();
      assert.equal(await native.locator("img,button,input,textarea,a").count(),0,"illustration is readable native content rather than a false interactive screenshot");
    }
    const geometry=await page.evaluate(()=>{
      const devices=[...document.querySelectorAll("[data-landing-device]")];
      return devices.map(el=>{
        const r=el.getBoundingClientRect(), figure=el.closest("figure"), f=figure.getBoundingClientRect();
        return {scene:el.getAttribute("data-landing-device"),transform:getComputedStyle(el).transform,
          width:Math.round(r.width),height:Math.round(r.height),left:Math.round(r.left),right:Math.round(r.right),
          frameFits:r.left>=f.left-1&&r.right<=f.right+1&&r.top>=f.top-1&&r.bottom<=f.bottom+1,
          captionUntransformed:getComputedStyle(figure.querySelector("figcaption")).transform==="none"};
      });
    });
    assert.equal(geometry.length,javascript?4:3);
    for(const g of geometry){
      assert.notEqual(g.transform,"none","device has perspective "+g.scene);
      assert.ok(g.width>120&&g.height>95&&g.left>=0&&g.right<=width&&g.frameFits&&g.captionUntransformed,JSON.stringify(g));
    }
    const workNative=page.locator("#work [data-native-product='work']");
    assert.ok(await workNative.getByText("Start a customer interview",{exact:true}).isVisible());
    assert.ok(await workNative.getByText("Independent café owners",{exact:true}).isVisible());
    assert.ok(await page.locator("#work [data-story-note]").getByText("Ask about the last booking.",{exact:true}).isVisible());
    const nativeReadable=await workNative.locator(".bm-ui-fields dd").evaluateAll(els=>els.every(el=>parseFloat(getComputedStyle(el).fontSize)>=14));
    assert.ok(nativeReadable,"native mobile story text remains readable without pinching");
    assert.equal(await page.locator('[data-native-product] img').count(),0);
    assert.equal(await demo.evaluate(el=>getComputedStyle(el).transform),"none");
    assert.equal(await headline.evaluate(el=>getComputedStyle(el).transform),"none");
    assert.equal(await page.locator("[data-product-motion]").evaluateAll(els=>els.every(el=>getComputedStyle(el).animationName==="none"&&getComputedStyle(el).opacity==="1")),true,"reduced-motion and no-script screenshots are static and legible");
    console.log("PASS native device perspective and readable content",suffix,JSON.stringify(geometry));
    const footer=page.locator(".bm-landing-skin > footer");
    await footer.scrollIntoViewIfNeeded();
    assert.equal(await footer.getByRole("link",{name:"Privacy",exact:true}).getAttribute("href"),"/legal/privacy");
    assert.equal(await footer.getByRole("link",{name:"Terms",exact:true}).getAttribute("href"),"/legal/terms");
    assert.equal(await footer.getByRole("link",{name:"LinkedIn"}).count(),1);
    assert.equal(await page.locator("#break form").getAttribute("action"),"/break");
    assert.equal(await page.locator("#break form").getAttribute("method"),"get");
    assert.equal(await page.locator("#landing-idea").getAttribute("name"),"idea");
    assert.ok(await page.getByText("Feedback from friends and family",{exact:true}).isVisible());
    assert.equal(await page.getByText("Most popular",{exact:true}).count(),0);
    assert.ok(await page.getByRole("link",{name:"Compare plans and payment options"}).isVisible());
    assert.equal(await page.locator('a[href="/try"]').count(),2,"one beginning and one closing preview entry");
    assert.equal(await page.locator('a[href="/auth/login?tab=signup"]').count(),3,"navigation, hero, and free plan");
    assert.equal(await page.locator("#break form").count(),1);
    assert.equal(await page.locator("#break input, #break textarea").count(),1);
    assert.equal(await page.locator('a[href="/break"]').count(),0,"full stress-test form is the only idea entry");
    assert.equal(await page.locator('a[href="/pricing"]').count(),1,"direct pricing link is not duplicated");
    const whole=await page.evaluate(()=>{
      const shell=document.querySelector(".bm-landing-skin"),hero=shell.querySelector(".bm-hero-window"),sample=hero.querySelector("figure"),panel=sample.querySelector("h2").parentElement;
      const overflows=[...shell.querySelectorAll("section h1,section h2,section h3,section p,section button,section a,section input,section textarea,footer a")].flatMap(e=>{const r=e.getBoundingClientRect();if(r.width<=0||r.height<=0)return [];return r.left<-.5||r.right>innerWidth+.5?[e.tagName+" "+(e.textContent||e.getAttribute("aria-label")||"").slice(0,40)]:[];});
      return {height:document.documentElement.scrollHeight,viewport:innerWidth,scrollWidth:document.documentElement.scrollWidth,overflows,heroBorder:parseFloat(getComputedStyle(hero).borderTopWidth),sampleBorder:parseFloat(getComputedStyle(sample).borderTopWidth),panelBorder:parseFloat(getComputedStyle(panel).borderTopWidth)};
    });
    assert.deepEqual(whole.overflows,[],"content control or heading extends beyond viewport");
    assert.equal(whole.scrollWidth,whole.viewport);
    if(width<=390){assert.equal(whole.heroBorder,0,"mobile must not have nested hero frame");assert.equal(whole.panelBorder,0,"mobile sample must not have nested task border");assert.equal(whole.sampleBorder,0,"device frame rather than nested surface borders");}
    assert.ok(whole.height<(width===1440?7739:width===390?11252:12502),"full landing should be shorter than the cluttered baseline");
    await page.evaluate(()=>scrollTo(0,0));
    await page.screenshot({path:`landing-proof-${suffix}-full.png`,animations:"disabled",fullPage:true});
    console.log("PASS full landing",suffix,JSON.stringify(whole));
    if(javascript&&width===390&&dark){
      const inspect=sample.getByRole("button",{name:"View actual Today screen"});
      await inspect.scrollIntoViewIfNeeded(); await inspect.click();
      const dialog=page.getByRole("dialog",{name:"Actual today product screen"});await dialog.waitFor({state:"visible"});
      const photo=dialog.locator("img");await photo.evaluate(async el=>{await el.decode();if(el.naturalWidth!==390)throw Error("Viewport-specific real mobile capture missing");});
      assert.deepEqual([...todayAssets],["/demo/product/today-mobile.png"]);
      await page.keyboard.press("Escape");await dialog.waitFor({state:"detached"});
    }
    if (exercise) {
      const journey=page.locator("#how"),details=journey.locator("#landing-timeline-detail");
      const enlarge=hero.getByRole("button",{name:"View actual Today screen"});
      await enlarge.scrollIntoViewIfNeeded(); await enlarge.focus(); await enlarge.press("Enter");
      const screen=page.getByRole("dialog",{name:"Actual today product screen"});
      await screen.waitFor({state:"visible"});
      assert.ok(await screen.getByText(/not an active workspace/).isVisible());
      await screen.locator("img").evaluate(async el=>{await el.decode();if(el.naturalWidth!==1440)throw Error("Actual desktop capture missing");});
      assert.deepEqual([...todayAssets],["/demo/product/today.png"]);
      assert.ok(await screen.getByRole("button",{name:"Close",exact:true}).evaluate(el=>el===document.activeElement));
      await screen.getByRole("button",{name:"Actual size"}).click();
      assert.equal(await screen.getByRole("button",{name:"Fit screen"}).getAttribute("aria-pressed"),"true");
      await page.keyboard.press("Escape");
      await screen.waitFor({state:"detached"});
      assert.ok(await enlarge.evaluate(el=>el===document.activeElement));
      for(const [label,heading] of [["Action","Choose one useful task."],["Reflect","Record what actually happened."],["Adapt","Let the next test follow the evidence."],["Context","Start with the real question."]]){
        const step=journey.getByRole("button",{name:new RegExp("^"+label)});
        await step.scrollIntoViewIfNeeded();await step.focus();await step.press("Enter");
        assert.equal(await step.getAttribute("aria-pressed"),"true");
        await details.getByRole("heading",{name:heading,exact:true}).waitFor();
        if(label==="Action"||label==="Reflect"){
          const kind=label==="Action"?"work":"reflect", named=label==="Action"?"Work":"Reflect";
          const native=journey.locator(`[data-native-product="${kind}"]`);await native.waitFor();
          assert.ok(await native.getByText(label==="Action"?"Start a customer interview":"Close the loop",{exact:true}).isVisible());
          const actual=journey.getByRole("button",{name:`View actual ${named} screen`});
          await actual.click();const dialog=page.getByRole("dialog",{name:`Actual ${kind} product screen`});await dialog.waitFor({state:"visible"});
          const photo=dialog.locator("img");await photo.evaluate(async el=>{await el.decode();if(!el.complete||!el.naturalWidth)throw Error("Actual evidence capture not decoded");});
          assert.equal(await photo.getAttribute("src"),`/demo/product/${kind}.png`);
          await page.keyboard.press("Escape");await dialog.waitFor({state:"detached"});
        }
        if(label==="Adapt") assert.ok(await journey.getByRole("figure").getByText("Observe how the booking log is used.",{exact:true}).isVisible());
        if(label==="Context") assert.ok(await journey.getByRole("figure").getByText("Café booking tool",{exact:true}).isVisible());
        await journey.screenshot({path:`landing-proof-journey-${label.toLowerCase()}.png`,animations:"disabled"});
      }
      console.log("PASS four-stage illustrative journey keyboard controls");
      const watch=journey.getByRole("button",{name:"Watch the 30-second walkthrough"});
      await watch.scrollIntoViewIfNeeded();
      await watch.focus();
      await watch.press("Enter");
      const dialog=page.getByRole("dialog",{name:"30-second demo"});
      await dialog.waitFor({state:"visible"});
      assert.equal(await dialog.getByRole("button",{name:"Close demo"}).evaluate(el=>el===document.activeElement),true);
      const downloadLink=dialog.getByRole("link",{name:"Download walkthrough"});
      assert.equal(await downloadLink.getAttribute("href"),"/demo/buildmind_demo_30s.mp4");
      const transfer=page.waitForEvent("download",{timeout:30000});
      await downloadLink.click();
      const download=await transfer;
      assert.match(download.suggestedFilename(),/buildmind_demo_30s\.mp4$/);
      assert.equal(await download.failure(),null);
      assert.equal(await dialog.getByRole("link",{name:"Start free",exact:true}).getAttribute("href"),"/auth/login?tab=signup");
      await page.keyboard.press("Escape");
      await dialog.waitFor({state:"detached"});
      assert.equal(await watch.evaluate(el=>el===document.activeElement),true);
      const stressInput=page.locator("#landing-idea");
      await stressInput.scrollIntoViewIfNeeded();
      await stressInput.fill(marker);
      await stressInput.blur();
      assert.ok(await stressInput.evaluate(el=>el.classList.contains("ph-ignore-input")&&!!el.closest(".ph-no-capture")));
      // No duplicate field or model-powered preview remains on the landing.
      // The explicit full stress-test form is not submitted in QA.
      await page.waitForTimeout(500);
      await demo.scrollIntoViewIfNeeded();await demo.focus();await demo.press("Enter");
      await page.waitForURL(url=>url.pathname==="/try",{timeout:30000});
      await page.getByRole("heading",{name:"What should you do next?",exact:true}).waitFor({timeout:30000});
      assert.ok(await page.getByText("Reflexion demo · No signup",{exact:true}).isVisible());
      assert.ok(await page.getByRole("button",{name:"Use sample startup"}).isVisible());
      await page.goto(origin+"/?qa=1",{waitUntil:"domcontentloaded",timeout:60000});
      await signup.focus();await signup.press("Enter");
      await page.waitForURL(url=>url.pathname==="/auth/login"&&url.searchParams.get("tab")==="signup",{timeout:30000});
      await page.getByRole("heading",{name:"Create your account"}).waitFor({timeout:30000});
      console.log("PASS keyboard preview, video download, Escape/focus return, signup and masked input (no submission)");
    }
  } finally { await context.close(); }
}
try {
  await visit({width:1440,height:900,dark:true,exercise:true});
  await visit({width:1440,height:900,dark:false});
  await visit({width:390,height:844,dark:true});
  await visit({width:390,height:844,dark:false});
  await visit({width:320,height:720,dark:false});
  await visit({width:320,height:720,dark:true});
  await visit({width:320,height:720,dark:false,javascript:false});
  // Normal-motion native story: independent choreography for decision orbit,
  // pitch-led Work lift, and yaw-led Reflect/evidence reveal.
  async function motionContext(width,height,record=false){
    const context=await browser.newContext({viewport:{width,height},reducedMotion:"no-preference",serviceWorkers:"block",
      ...(record?{recordVideo:{dir:".landing-motion-recordings",size:{width,height}}}:{})});
    await context.addInitScript(dark=>{localStorage.setItem("bm_qa","1");localStorage.setItem("bm_theme",dark?"dark":"light");},record&&width<640);
    await context.route("**/*",route=>{
      const req=route.request(), url=new URL(req.url());
      if(url.origin===origin&&!url.pathname.startsWith("/api/")&&req.method()==="GET") return route.continue();
      if(url.pathname.startsWith("/api/ai/")&&req.method()!=="GET")blockedAI++;
      if(url.pathname==="/api/analytics/funnel-event")attemptedFunnelWrites++;
      if(url.pathname==="/api/public/stats")attemptedStats++;
      return route.abort();
    });
    return context;
  }
  const position=async(wrapper,distance)=>{
    const r=await wrapper.evaluate(el=>{const r=el.getBoundingClientRect();return {centre:r.top+r.height/2+scrollY,span:(innerHeight+r.height)/2,vh:innerHeight};});
    return Math.max(0,r.centre-r.vh/2-r.span*distance);
  };
  async function readMotion(wrapper){
    return wrapper.evaluate(el=>{
      const layer=el.querySelector("[data-product-layer]"), css=getComputedStyle(layer), matrix=new DOMMatrixReadOnly(css.transform);
      const viewport=el.querySelector(".bm-story-viewport"), note=el.querySelector("[data-story-note]"), signal=el.querySelector("[data-story-orbit]");
      const r=el.getBoundingClientRect(), v=viewport.getBoundingClientRect(), lr=layer.getBoundingClientRect(), nr=note?.getBoundingClientRect();
      const native=layer.querySelector("[data-native-product]"), tr=native.querySelector(".bm-ui-title").getBoundingClientRect();
      const phone=el.querySelector("[data-hero-phone]"), phoneCss=phone&&getComputedStyle(phone), phoneRect=phone?.getBoundingClientRect();
      return {y:matrix.m42,x:matrix.m41,yaw:Number.parseFloat(css.getPropertyValue("--product-depth")),pitch:Number.parseFloat(css.getPropertyValue("--product-pitch")),opacity:Number(css.opacity),scale:Number.parseFloat(css.getPropertyValue("--product-scale")),left:r.left,right:r.right,layerLeft:lr.left,layerRight:lr.right,
        stageLeft:v.left,stageRight:v.right,clipped:["clip","hidden"].includes(getComputedStyle(viewport).overflowX),scroll:scrollY,viewport:innerWidth,pageWidth:document.documentElement.scrollWidth,
        titleFits:tr.left>=v.left-1&&tr.right<=v.right+1,
        noteLeft:nr?.left??0,noteRight:nr?.right??0,noteOpacity:note?Number(getComputedStyle(note).opacity):1,noteY:note?Number.parseFloat(getComputedStyle(note).getPropertyValue("--note-y")):0,
        orbit:signal?Number.parseFloat(getComputedStyle(signal).getPropertyValue("--story-turn")):0, phoneY:phoneCss?Number.parseFloat(phoneCss.getPropertyValue("--hero-phone-y")):0, phoneLeft:phoneRect?.left??0,phoneRight:phoneRect?.right??0};
    });
  }
  async function sampleMotion(page,wrapper,width,distance,name){
    await page.evaluate(top=>scrollTo({top,behavior:"instant"}),await position(wrapper,distance));
    await wrapper.evaluate(el=>new Promise(resolve=>{
      const check=()=>el.hasAttribute("data-motion-active")?requestAnimationFrame(()=>requestAnimationFrame(resolve)):requestAnimationFrame(check);
      check();
    }));
    await page.waitForTimeout(100);
    const state=await readMotion(wrapper);
    assert.ok(state.opacity>=.49&&state.opacity<=1,"device remains visible while entering");
    assert.ok(state.clipped&&state.left>=0&&state.right<=width&&state.pageWidth===state.viewport,"reveal stage never creates viewport overflow");
    assert.ok(state.noteOpacity>=.74&&state.noteLeft>=0&&state.noteRight<=width,"native sample note remains readable and in viewport");
    if(name)await capture(page,`${width}-motion-${name}`);
    return state;
  }
  async function assertScene(page,wrapper,width,scene){
    const entering=await sampleMotion(page,wrapper,width,.72,`${scene}-enter`);
    const middle=await sampleMotion(page,wrapper,width,0,`${scene}-centre`);
    const leaving=await sampleMotion(page,wrapper,width,-.72,`${scene}-exit`);
    const reverse=await sampleMotion(page,wrapper,width,.72,`${scene}-reverse`);
    const readingZone=await sampleMotion(page,wrapper,width,.08);
    if(scene==="work"){
      assert.ok(entering.y>(width===390?125:165)&&entering.pitch>55&&Math.abs(entering.yaw)<9,"Work elevates through space on its pitch axis");
    }else{
      assert.ok(entering.yaw< -60&&entering.x< -(width===390?80:150)&&Math.abs(entering.pitch)<6,"Reflect unfolds horizontally from left, unlike Work");
    }
    assert.ok(entering.opacity<.56&&entering.scale<.74&&leaving.y< -60,"strong arrival, gentler exit");
    assert.ok(Math.abs(middle.y)<1.5&&Math.abs(middle.yaw)<1&&Math.abs(middle.pitch)<1&&middle.opacity>.99&&middle.scale>.99&&middle.titleFits&&middle.noteOpacity>.99,"full readable native device and output at centre");
    assert.ok(Math.abs(readingZone.y)<1.5&&readingZone.opacity>.99&&readingZone.scale>.99&&readingZone.noteOpacity>.99,"settled reading zone");
    assert.ok(Math.abs(reverse.y-entering.y)<2&&Math.abs(reverse.yaw-entering.yaw)<2,"reverse scroll recreates the same scene");
    console.log("PASS distinct continuous native story",JSON.stringify({width,scene,entering,middle,leaving,reverse,readingZone}));
  }
  async function readyHero(page){
    await page.goto(origin+"/?qa=1",{waitUntil:"domcontentloaded"});
    await page.waitForFunction(()=>document.querySelector(".bm-hero-window [data-product-motion]")?.getAttribute("data-motion-active")==="true");
    return page.locator(".bm-hero-window [data-product-motion]");
  }
  for(const [width,height] of [[390,844],[1440,900]]){
    const context=await motionContext(width,height);
    try {
      const page=await context.newPage(),hero=await readyHero(page);
      const first=await readMotion(hero);
      await page.evaluate(top=>scrollTo({top,behavior:"instant"}),width===390?360:420);
      await page.waitForTimeout(120);
      const turned=await readMotion(hero);
      assert.ok(first.orbit<2&&turned.orbit>=350&&turned.pageWidth===width,"only the decorative decision signal completes a full scroll-linked turn");
      assert.ok(turned.opacity>=.79,"hero value remains visible");
      assert.ok(turned.phoneY>12&&turned.phoneLeft>=0&&turned.phoneRight<=width,"companion device moves in its own reserved space");
      await capture(page,`${width}-motion-today-orbit`);
      const work=page.locator("#work [data-product-motion]"), layer=work.locator("[data-product-layer]");
      assert.notEqual(await work.getAttribute("data-motion-active"),"true","offscreen scene not animated prematurely");
      await assertScene(page,work,width,"work");
      const how=page.locator("#how");
      await how.getByRole("button",{name:"Reflect",exact:true}).click();
      const scene=how.locator('[data-journey-scene="reflect"]');
      await scene.waitFor();
      assert.equal(await scene.getAttribute("data-scene-transition"),"true");
      assert.equal(await scene.evaluate(el=>getComputedStyle(el).animationName),"bm-journey-swap");
      await page.waitForTimeout(600);
      const reflect=scene.locator("[data-product-motion]");
      await assertScene(page,reflect,width,"reflect");
      await page.emulateMedia({reducedMotion:"reduce"});
      await page.waitForFunction(()=>{
        const wrapper=document.querySelector("#work [data-product-motion]"), el=wrapper?.querySelector("[data-product-layer]"), note=wrapper?.querySelector("[data-story-note]");
        return window.matchMedia("(prefers-reduced-motion: reduce)").matches && !wrapper?.hasAttribute("data-motion-active") && !!el && !!note && getComputedStyle(el).opacity==="1" && getComputedStyle(el).transform==="none" && getComputedStyle(note).opacity==="1" && getComputedStyle(note).transform==="none";
      });
      assert.deepEqual(await layer.evaluate(el=>({opacity:getComputedStyle(el).opacity,transform:getComputedStyle(el).transform})),{opacity:"1",transform:"none"});
      assert.equal(await scene.evaluate(el=>getComputedStyle(el).animationName),"none");
      console.log("PASS orbit and live reduced-motion change",JSON.stringify({width,first,turned}));
    } finally {await context.close();}
  }
  // Actual browser recordings of the entire coherent story, not generated
  // frames. Mobile dark and desktop light each include the hero, local-stage
  // context/action/reflect/adapt transitions, and the distinct Work lift.
  for(const [width,height] of [[390,844],[1440,900]]){
    const recording=await motionContext(width,height,true);
    let video;
    try {
      const page=await recording.newPage();video=page.video();
      const hero=await readyHero(page);
      await page.waitForTimeout(350);
      async function glide(top,duration){
        await page.evaluate(async({top,duration})=>{
          const start=scrollY;
          await new Promise(resolve=>{
            const now=performance.now();
            const step=t=>{const p=Math.min(1,(t-now)/duration);const eased=p*p*(3-2*p);scrollTo({top:start+(top-start)*eased,behavior:"instant"});if(p<1)requestAnimationFrame(step);else resolve();};
            requestAnimationFrame(step);
          });
        },{top,duration});
      }
      const how=page.locator("#how"),nav=how.locator("ol").first();
      async function toNav(duration){
        const top=await nav.evaluate(e=>e.getBoundingClientRect().top+scrollY-90);
        await glide(top,duration);
      }
      async function choose(label,duration){
        await toNav(duration);
        const button=how.getByRole("button",{name:label,exact:true});
        await button.click();
        await page.waitForFunction(label=>document.querySelector(`#how [data-journey-scene="${label.toLowerCase()}"]`)!==null,label);
        assert.equal(await button.getAttribute("aria-pressed"),"true");
      }
      const clipStarted=Date.now();
      await glide(width===390?530:450,2000);await page.waitForTimeout(350);
      await toNav(1200);await page.waitForTimeout(250);
      await choose("Action",150);
      const action=how.locator('[data-journey-scene="action"] [data-product-motion]');
      await glide(await position(action,0),1100);await page.waitForTimeout(650);
      await choose("Reflect",650);
      const reflect=how.locator('[data-journey-scene="reflect"] [data-product-motion]');
      await glide(await position(reflect,0),1500);await page.waitForTimeout(850);
      const reflected=await readMotion(reflect);
      assert.ok(reflected.opacity>.99&&reflected.scale>.99&&reflected.noteOpacity>.99,"recorded Reflect illustration and evidence settled");
      await choose("Adapt",650);
      const adapt=how.locator('[data-journey-scene="adapt"]');
      await glide(await position(adapt,0),700);await page.waitForTimeout(600);
      assert.ok(await adapt.getByText("Observe how the booking log is used.",{exact:true}).isVisible());
      const work=page.locator("#work [data-product-motion]");
      await glide(await position(work,.65),1050);
      await glide(await position(work,0),1650);await page.waitForTimeout(950);
      const prepared=await readMotion(work);
      assert.ok(prepared.opacity>.99&&prepared.scale>.99&&prepared.noteOpacity>.99,"recorded Work illustration and prepared kit settled");
      console.log("PASS complete actual native landing story",JSON.stringify({width,elapsedMs:Date.now()-clipStarted,reflected,prepared}));
    } finally {
      await recording.close();
      if(video)await video.saveAs(`landing-proof-${width}-real-scroll.webm`);
    }
  }
  assert.equal(attemptedStats,0,"landing must not fetch public stats");
  assert.equal(attemptedFunnelWrites,0,"QA browser must never write acquisition events");
  assert.equal(blockedAI,0,"public landing and navigation must not invoke AI");
  assert.equal(leakedMarker,0,"unsubmitted idea must never leave browser");
  console.log("PASS privacy and no new provider requests",JSON.stringify({attemptedStats,attemptedFunnelWrites,blockedAI,leakedMarker}));
} finally {await browser.close();}
