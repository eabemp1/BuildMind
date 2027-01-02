import assert from "node:assert/strict";
import { chromium } from "@playwright/test";

// The qualification harness is fixture-only; production cannot be targeted.
const origin=process.argv[2];
assert.match(origin??"",/^http:\/\/(?:localhost|127\.0\.0\.1|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}):\d+$/);
const browser=await chromium.launch({...(process.env.BM_QA_CHROMIUM?{executablePath:process.env.BM_QA_CHROMIUM}:{}),headless:true,args:["--no-sandbox","--no-proxy-server","--disable-background-networking"]});
const marker="synthetic-landing-input-not-a-real-idea-qa";
let blockedAI=0,attemptedFunnelWrites=0,attemptedStats=0,leakedMarker=0;
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function contextFor(width,height,dark,js=true,motion="reduce",record=false){
 const ctx=await browser.newContext({viewport:{width,height},deviceScaleFactor:1,isMobile:width<500,hasTouch:width<500,javaScriptEnabled:js,reducedMotion:motion,serviceWorkers:"block",acceptDownloads:true,...(record?{recordVideo:{dir:".landing-motion-recordings",size:{width,height}}}:{})});
 if(js)await ctx.addInitScript(dark=>{localStorage.setItem("bm_theme",dark?"dark":"light");localStorage.setItem("bm_qa","1");},dark);
 const assets=new Set();
 await ctx.route("**/*",async route=>{
  const req=route.request(),url=new URL(req.url());
  if(req.postData()?.includes(marker)||url.href.includes(marker))leakedMarker++;
  if(url.hostname==="fonts.googleapis.com"){await pause(3500);return route.fulfill({contentType:"text/css",body:"/* delayed optional typography */ :root{--landing-qa-font-loaded:yes}"});}
  if(url.origin===origin&&url.pathname.startsWith("/demo/product/"))assets.add(url.pathname);
  if(url.origin===origin&&!url.pathname.startsWith("/api/")&&req.method()==="GET")return route.continue();
  if(url.pathname.startsWith("/api/ai/")&&req.method()!=="GET")blockedAI++;
  if(url.pathname==="/api/analytics/funnel-event")attemptedFunnelWrites++;
  if(url.pathname==="/api/public/stats")attemptedStats++;
  return route.abort();
 });
 return {ctx,assets};
}
async function ready(page){
 const r=await page.goto(origin+"/?qa=1",{waitUntil:"commit",timeout:60000});assert.equal(r.status(),200);
 const hero=page.locator(".bm-hero-window"),cta=hero.getByRole("link",{name:"Try interactive demo"});
 await cta.waitFor({state:"visible",timeout:30000});
 let cssReady=false;
 for(let i=0;i<75;i++){cssReady=await page.evaluate(()=>{const e=document.querySelector('.bm-hero-window a[href="/try"]');return e&&getComputedStyle(e).backgroundColor!=="rgba(0, 0, 0, 0)"&&getComputedStyle(e).backgroundColor!=="transparent"});if(cssReady)break;await pause(200);}
 assert.ok(cssReady,"critical landing CSS applied independently of late optional fonts");
 await hero.locator("img.device-responsive").evaluate(async el=>{await el.decode();assertImage(el);function assertImage(e){if(!e.complete||!e.naturalWidth)throw Error("actual responsive render missing");}});
 await pause(180); // allow decoded pixels to composite before capture
 return hero;
}
const state=page=>page.evaluate(()=>{
 const hero=document.querySelector(".bm-hero-window"),c=hero.querySelector('a[href="/try"]'),img=hero.querySelector("img"),fr=hero.querySelector("figure").getBoundingClientRect(),r=c.getBoundingClientRect(),h=hero.querySelector("h1");
 function rgb(value){return(value.match(/\d+(?:\.\d+)?/g)||[]).slice(0,3).map(Number);}
 const L=([r,g,b])=>[r,g,b].map(x=>x/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4).reduce((s,n,i)=>s+n*[.2126,.7152,.0722][i],0);
 const a=L(rgb(getComputedStyle(c).color)),b=L(rgb(getComputedStyle(c).backgroundColor));
 return {viewport:innerWidth,scrollWidth:document.documentElement.scrollWidth,ctaBottom:r.bottom,ctaWidth:r.width,figureTop:fr.top,figureLeft:fr.left,figureRight:fr.right,contrast:(Math.max(a,b)+.05)/(Math.min(a,b)+.05),heading:h.textContent,image:img.currentSrc,theme:document.documentElement.className,regularMotion:!!document.querySelector(".studio-story")?.dataset.motionActive};
});
async function inspect(page,kind){
 const name=kind[0].toUpperCase()+kind.slice(1);
 const btn=page.getByRole("button",{name:`View actual ${name} screen`});
 await btn.scrollIntoViewIfNeeded();await btn.focus();await btn.press("Enter");
 const dialog=page.getByRole("dialog",{name:`Actual ${kind} product screen`});await dialog.waitFor({state:"visible"});
 await dialog.locator("img").evaluate(async el=>{await el.decode();if(!el.naturalWidth)throw Error("actual image absent")});
 await dialog.getByRole("button",{name:"Actual size"}).click();
 assert.equal(await dialog.getByRole("button",{name:"Fit screen"}).getAttribute("aria-pressed"),"true");
 await page.keyboard.press("Escape");await dialog.waitFor({state:"hidden"});assert.equal(await btn.evaluate(e=>document.activeElement===e),true);
}
async function visit(width,height,dark,js=true,exercise=false){
 const suffix=`${width}-${dark?"dark":"light"}${js?"":"-noscript"}`;
 const {ctx,assets}=await contextFor(width,height,dark,js);
 const page=await ctx.newPage(),errors=[];page.on("pageerror",e=>errors.push(e.message));
 try{
  const hero=await ready(page),s=await state(page);assert.equal(s.scrollWidth,width);assert.ok(s.ctaBottom<height,"primary value in first viewport");assert.ok(s.ctaWidth>100&&s.contrast>=4.5);assert.ok(s.figureTop<height*.92);assert.ok(s.heading.includes("Stop guessing.")&&s.heading.includes("Find your next move."));
  assert.equal(s.regularMotion,false);assert.match(s.image,width<=680?/studio-phone\.webp$/:/studio-hero\.webp$/);
  if(js)assert.equal(s.theme.includes("light-mode"),!dark);
  const rendered=[...assets].filter(x=>/studio-(?:hero|phone)\.webp$/.test(x));assert.ok(rendered.includes(width<=680?"/demo/product/studio-phone.webp":"/demo/product/studio-hero.webp"));assert.ok(!rendered.includes(width<=680?"/demo/product/studio-hero.webp":"/demo/product/studio-phone.webp"),"only the responsive device asset downloaded");
  assert.equal([...assets].filter(x=>/\/(today|today-mobile|work|reflect)\.png$/.test(x)).length,0,"actual original screenshots on demand only");
  assert.equal(await page.locator(".studio-story img").count(),1);
  assert.equal(await page.locator(".narrative-decision img,.narrative-work img,.narrative-reflect img").count(),0);
  assert.equal(await page.locator('a[href="/try"]').count(),2);assert.equal(await page.locator('a[href="/auth/login?tab=signup"]').count(),3);
  assert.ok(await hero.getByText("Actual product captures · fictional café project",{exact:false}).isVisible());
  await page.screenshot({path:`landing-proof-${suffix}.png`,animations:"disabled"});
  for(const sel of ["#how","#work",".narrative-reflect","#features","#break","#pricing"]){
    const section=page.locator(sel);await section.scrollIntoViewIfNeeded();assert.ok(await section.locator("h2").isVisible());
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
    if(width!==320)await section.screenshot({path:`landing-proof-${suffix}-section-${sel.replace(/^[#.]/,"")}.png`,animations:"disabled"});
  }
  const stationary=await page.locator(".hero-device,.signal-input,.signal-output,.question-illustration,.observation,.adapt-output").evaluateAll(els=>els.every(x=>getComputedStyle(x).transform==="none"&&getComputedStyle(x).opacity==="1"));
  assert.ok(stationary,"no-JS and reduced motion always readable");
  if(js&&exercise){
    for(const kind of ["today","work","reflect"])await inspect(page,kind);
    const guide=page.locator("#work"),btn=guide.getByRole("button",{name:"Workflow"});
    await btn.scrollIntoViewIfNeeded();await btn.focus();await btn.press("Enter");assert.equal(await btn.getAttribute("aria-pressed"),"true");
    assert.equal(await guide.locator("#question-title").textContent(),"Where did you record it, and who checked it?");
    const missed=guide.getByRole("button",{name:"Missed booking"});await missed.click();assert.equal(await missed.getAttribute("aria-pressed"),"true");
    assert.equal(await guide.locator("#question-title").textContent(),"What happened the last time a booking was missed?");
    await guide.getByRole("button",{name:"Last booking"}).click();
    const watch=page.getByRole("button",{name:"Watch the 30-second walkthrough"});await watch.scrollIntoViewIfNeeded();await watch.focus();await watch.press("Enter");
    const video=page.getByRole("dialog",{name:"30-second demo"});await video.waitFor({state:"visible"});
    const dl=video.getByRole("link",{name:"Download walkthrough"});assert.equal(await dl.getAttribute("href"),"/demo/buildmind_demo_30s.mp4");
    const transfer=page.waitForEvent("download",{timeout:30000});await dl.click();const download=await transfer;assert.match(download.suggestedFilename(),/buildmind_demo_30s\.mp4$/);assert.equal(await download.failure(),null);
    await page.keyboard.press("Escape");await video.waitFor({state:"hidden"});assert.equal(await watch.evaluate(e=>document.activeElement===e),true);
    const stress=page.locator("#landing-idea");await stress.scrollIntoViewIfNeeded();await stress.fill(marker);await stress.blur();
    assert.ok(await stress.evaluate(e=>e.classList.contains("ph-ignore-input")&&!!e.closest(".ph-no-capture")&&e.closest("form").method==="get"&&e.closest("form").getAttribute("action")==="/break"));
    const toggle=page.getByRole("button",{name:"Toggle light or dark theme"});await toggle.scrollIntoViewIfNeeded();await toggle.click();assert.equal(await page.evaluate(()=>document.documentElement.classList.contains("light-mode")),dark);await toggle.click();
    const demo=hero.getByRole("link",{name:"Try interactive demo"});await demo.scrollIntoViewIfNeeded();await demo.focus();await demo.press("Enter");await page.waitForURL("**/try**",{timeout:30000});await page.goBack({waitUntil:"domcontentloaded"});await page.locator(".bm-hero-window").waitFor();
    const signup=page.locator(".bm-hero-window").getByRole("link",{name:"Start free"});await signup.scrollIntoViewIfNeeded();await signup.focus();await signup.press("Enter");await page.waitForURL("**/auth/login?tab=signup**",{timeout:30000});
  }
  assert.equal(errors.length,0,errors.join("\n"));console.log("PASS static/interactive actual landing",JSON.stringify({width,height,dark,js,exercise,...s}));
 }finally{await ctx.close();}
}
async function motion(width,height,dark){
 const {ctx}=await contextFor(width,height,dark,true,"no-preference",false);const page=await ctx.newPage(),errors=[];page.on("pageerror",e=>errors.push(e.message));
 try{
  await ready(page);await page.waitForFunction(()=>document.querySelector(".studio-story")?.dataset.motionActive==="true");
  const hero=page.locator(".hero-device"),initial=await hero.evaluate(e=>getComputedStyle(e).transform);
  await page.evaluate(y=>scrollTo({top:y,behavior:"instant"}),width===390?360:420);
  await page.waitForTimeout(100);const mid=await hero.evaluate(e=>getComputedStyle(e).transform);assert.notEqual(initial,mid,"hardware actually moves");
  const output=page.locator(".signal-output");
  const target=await output.evaluate(e=>{let y=0,n=e;while(n){y+=n.offsetTop;n=n.offsetParent;}return y;});
  await page.evaluate(({target})=>scrollTo({top:target-innerHeight*.88,behavior:"instant"}),{target});await page.waitForTimeout(100);
  const entering=await output.evaluate(e=>({x:parseFloat(e.style.getPropertyValue("--dx")),opacity:parseFloat(getComputedStyle(e).opacity)}));assert.ok(entering.x>50&&entering.opacity<.95,"visible off-axis recommendation entrance");
  await page.evaluate(({target})=>scrollTo({top:target-innerHeight*.30,behavior:"instant"}),{target});await page.waitForTimeout(100);
  const settled=await output.evaluate(e=>({x:parseFloat(e.style.getPropertyValue("--dx")),opacity:parseFloat(getComputedStyle(e).opacity)}));assert.ok(Math.abs(settled.x)<1&&settled.opacity>.99,"recommendation settles legibly");
  await page.evaluate(({target})=>scrollTo({top:target-innerHeight*.88,behavior:"instant"}),{target});await page.waitForTimeout(100);
  const reversed=await output.evaluate(e=>parseFloat(e.style.getPropertyValue("--dx")));assert.ok(Math.abs(reversed-entering.x)<2,"reverses naturally");
  await page.emulateMedia({reducedMotion:"reduce"});await page.waitForTimeout(75);
  assert.ok(await output.evaluate(e=>getComputedStyle(e).transform==="none"&&getComputedStyle(e).opacity==="1"));
  assert.equal(await page.locator(".studio-story").getAttribute("data-motion-active"),null);
  await page.emulateMedia({reducedMotion:"no-preference"});await page.evaluate(()=>scrollTo({top:0,behavior:"instant"}));await page.waitForTimeout(250);
  // Use a new recording for the continuous scene (the preceding motion checks
  // run in a separate context below; keep only the actual walkthrough artifact).
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);assert.equal(errors.length,0,errors.join("\n"));console.log("PASS native motion",JSON.stringify({width,initial,mid,entering,settled,reversed}));
 }finally{await ctx.close();}
 const recording=await contextFor(width,height,dark,true,"no-preference",true);const pg=await recording.ctx.newPage(),clip=pg.video(),errors2=[];pg.on("pageerror",e=>errors2.push(e.message));
 try{
  await ready(pg);await pg.waitForFunction(()=>document.querySelector(".studio-story")?.dataset.motionActive==="true");
  await pg.waitForTimeout(400);
  const end=await pg.locator(".learning-path").evaluate(e=>{let y=0,n=e;while(n){y+=n.offsetTop;n=n.offsetParent;}return Math.round(y+e.offsetHeight-innerHeight*.60);});
  await pg.evaluate(async({end})=>{const start=performance.now();await new Promise(resolve=>{const step=t=>{const p=Math.min(1,(t-start)/14000);scrollTo({top:end*p,behavior:"instant"});if(p<1)requestAnimationFrame(step);else resolve();};requestAnimationFrame(step);});},{end});
  await pg.waitForTimeout(650);assert.ok(await pg.locator(".adapt-task").isVisible());assert.equal(await pg.evaluate(()=>document.documentElement.scrollWidth),width);assert.equal(errors2.length,0,errors2.join("\n"));
 }finally{await recording.ctx.close();if(clip)await clip.saveAs(`landing-proof-${width}-real-scroll.webm`);}
}
try{
 for(const [w,h,d,js,exercise] of [[320,720,false,false,false],[390,844,true,true,true],[390,844,false,true,false],[1440,900,true,true,false],[1440,900,false,true,true]])await visit(w,h,d,js,exercise);
 await motion(390,844,true);await motion(1440,900,false);
 assert.equal(attemptedStats,0);assert.equal(attemptedFunnelWrites,0);assert.equal(blockedAI,0);assert.equal(leakedMarker,0);
 console.log("PASS privacy/no new provider requests",JSON.stringify({attemptedStats,attemptedFunnelWrites,blockedAI,leakedMarker}));
}finally{await browser.close();}
