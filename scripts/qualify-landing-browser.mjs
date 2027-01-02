import assert from "node:assert/strict";
import { chromium } from "@playwright/test";

// The qualification harness is fixture-only; production cannot be targeted.
const origin=process.argv[2];
assert.match(origin??"",/^http:\/\/(?:localhost|127\.0\.0\.1|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}):\d+$/);
const browser=await chromium.launch({...(process.env.BM_QA_CHROMIUM?{executablePath:process.env.BM_QA_CHROMIUM}:{}),headless:true,args:["--no-sandbox","--no-proxy-server","--disable-background-networking"]});
const marker="synthetic-landing-input-not-a-real-idea-qa";
let blockedAI=0,attemptedFunnelWrites=0,attemptedStats=0,leakedMarker=0;
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function contextFor(width,height,dark,js=true,motion="reduce",record=false,slow=false){
 const ctx=await browser.newContext({viewport:{width,height},deviceScaleFactor:1,isMobile:width<500,hasTouch:width<500,javaScriptEnabled:js,reducedMotion:motion,serviceWorkers:"block",acceptDownloads:true,...(record?{recordVideo:{dir:".landing-motion-recordings",size:{width,height}}}:{})});
 if(js)await ctx.addInitScript(dark=>{localStorage.setItem("bm_theme",dark?"dark":"light");localStorage.setItem("bm_qa","1");},dark);
 const assets=new Set();
 await ctx.route("**/*",async route=>{
  const req=route.request(),url=new URL(req.url());
  if(req.postData()?.includes(marker)||url.href.includes(marker))leakedMarker++;
  if(url.hostname==="fonts.googleapis.com"){await pause(3500);return route.fulfill({contentType:"text/css",body:"/* delayed optional typography */ :root{--landing-qa-font-loaded:yes}"});}
  if(url.origin===origin&&url.pathname.startsWith("/demo/product/"))assets.add(url.pathname);
  if(slow&&url.origin===origin&&url.pathname.includes("/overview/")){const n=Number(url.pathname.match(/(?:hinge|frame)-(\d+)/)?.[1]??0);await pause(url.pathname.endsWith(".mp4")?750:40+(n*17%7)*55);}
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
 await page.waitForFunction(()=>{const el=document.querySelector(".bm-hero-window img.device-responsive");return el?.complete&&el.naturalWidth>0;},{},{timeout:30000});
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
  assert.equal(s.regularMotion,false);assert.ok(await page.locator('[data-device-frame="opening"]').isHidden(),"static/no-JS uses ordinary poster");assert.match(s.image,width<=680?/overview\/phone\/frame-29\.webp$/:/overview\/desk\/hinge-23\.webp$/);
  if(js)assert.equal(s.theme.includes("light-mode"),!dark);
  const rendered=[...assets].filter(x=>/overview\/(?:desk|phone|laptop)\//.test(x));assert.ok(rendered.includes(width<=680?"/demo/product/overview/phone/frame-29.webp":"/demo/product/overview/desk/hinge-23.webp"));assert.ok(!rendered.includes(width<=680?"/demo/product/overview/desk/hinge-23.webp":"/demo/product/overview/phone/frame-29.webp"),"responsive poster only");assert.equal([...assets].filter(x=>/overview\/.*\.mp4$/.test(x)).length,0,"reduced-motion/no-JS must not fetch clips");
  assert.equal([...assets].filter(x=>/\/(today|today-mobile|work|reflect)\.png$/.test(x)).length,0,"actual original screenshots on demand only");
  assert.equal(await page.locator(".studio-story img[src]").count(),2);
  assert.equal(await page.locator(".studio-story video[src]").count(),0);
  assert.ok(await page.locator("[data-overview-controls]").isHidden());
  assert.equal(await page.locator(".narrative-decision img,.narrative-work img,.narrative-reflect img").count(),0);
  assert.equal(await page.locator('a[href="/try"]').count(),2);assert.equal(await page.locator('a[href="/auth/login?tab=signup"]').count(),3);
  assert.ok(await hero.getByText("Actual product captures · fictional café project",{exact:false}).isVisible());

  const toggle=page.getByRole("button",{name:"Dark theme",exact:true});
  assert.equal((await toggle.textContent()).trim(),"");
  const iconState=()=>toggle.evaluate(e=>{
    const r=e.getBoundingClientRect(),s=getComputedStyle(e),sun=e.querySelector(".theme-sun"),moon=e.querySelector(".theme-moon");
    return {width:r.width,height:r.height,left:r.left,right:r.right,sun:getComputedStyle(sun).display!=="none",moon:getComputedStyle(moon).display!=="none",light:document.documentElement.classList.contains("light-mode"),title:e.title,pressed:e.getAttribute("aria-pressed"),outline:s.outlineStyle,focus:document.activeElement===e};
  });
  const pre=await iconState();assert.ok(pre.width>=44&&pre.height>=44&&pre.left>=0&&pre.right<=width);
  assert.equal(pre.sun,!pre.light);assert.equal(pre.moon,pre.light);
  await page.screenshot({path:`landing-proof-${suffix}.png`,animations:"disabled"});
  if(js){
    await page.waitForFunction(d=>document.querySelector(".nav-tail .switch").getAttribute("aria-pressed")===String(d),dark);
    const before=await iconState();assert.equal(before.title,dark?"Switch to light theme":"Switch to dark theme");
    await toggle.focus();await page.keyboard.press("Shift+Tab");await page.keyboard.press("Tab");
    assert.equal((await iconState()).focus,true);
    assert.notEqual((await iconState()).outline,"none","keyboard focus visible");
    await page.keyboard.press("Enter");
    await page.waitForFunction(d=>document.querySelector(".nav-tail .switch").getAttribute("aria-pressed")===String(!d),dark);
    const next=await iconState();assert.equal(next.light,dark);assert.equal(next.sun,!dark);assert.equal(next.moon,dark);assert.equal(next.title,dark?"Switch to dark theme":"Switch to light theme");
    assert.equal(next.left,before.left);assert.equal(next.right,before.right);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
    assert.equal(await page.evaluate(()=>localStorage.getItem("bm_theme")),dark?"light":"dark");
    await page.screenshot({path:`landing-proof-${suffix}-theme-switched.png`,animations:"disabled"});
    if(width<500)await toggle.tap();else await toggle.press("Space");
    await page.waitForFunction(d=>document.querySelector(".nav-tail .switch").getAttribute("aria-pressed")===String(d),dark);
    assert.equal((await iconState()).light,!dark);
    console.log("PASS accessible icon-only theme",JSON.stringify({width,dark,hitWidth:pre.width,hitHeight:pre.height,keyboard:true,touch:width<500,stableGeometry:true}));
  }
  for(const sel of ["#how","#work",".narrative-reflect",".compare-section",".narrative-closure","#features","#break","#pricing"]){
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
    const demo=hero.getByRole("link",{name:"Try interactive demo"});await demo.scrollIntoViewIfNeeded();await demo.focus();await demo.press("Enter");await page.waitForURL("**/try**",{timeout:30000});await page.goBack({waitUntil:"domcontentloaded"});await page.locator(".bm-hero-window").waitFor();
    const signup=page.locator(".bm-hero-window").getByRole("link",{name:"Start free"});await signup.scrollIntoViewIfNeeded();await signup.focus();await signup.press("Enter");await page.waitForURL("**/auth/login?tab=signup**",{timeout:30000});
  }
  assert.equal(errors.length,0,errors.join("\n"));console.log("PASS static/interactive actual landing",JSON.stringify({width,height,dark,js,exercise,...s}));
 }finally{await ctx.close();}
}
async function motion(width,height,dark){
 const {ctx,assets}=await contextFor(width,height,dark,true,"no-preference",false);const page=await ctx.newPage(),errors=[];page.on("pageerror",e=>errors.push(e.message));
 try{
  await ready(page);await page.waitForFunction(()=>document.querySelector(".studio-story")?.dataset.motionActive==="true");
  const opening=page.locator('[data-hinge="opening"]'),main=page.locator('[data-overview="main"]'),companion=page.locator('[data-overview="companion"]'),mobile=width<=680;
  const button=page.locator("[data-play-toggle]");
  if(mobile){
    await page.waitForFunction(()=>Number(document.querySelector('[data-hinge="opening"]').dataset.current)<=1);
    assert.equal(await main.getAttribute("src"),null,"flat phone remains dark, no autoplay out of view");
    const y=await page.locator(".hero-device").evaluate(e=>Math.max(0,scrollY+e.getBoundingClientRect().bottom-innerHeight*.90));
    await page.evaluate(y=>scrollTo({top:y,behavior:"instant"}),y);
  }
  await page.waitForFunction(()=>{const v=document.querySelector('[data-overview="main"]');return v&&v.currentTime>.2&&!v.paused&&v.dataset.active==="true";},{},{timeout:30000});
  assert.equal(await opening.getAttribute("data-current"),mobile?"29":"23");assert.equal(await page.locator('[data-device-frame="opening"]').getAttribute("data-frame"),mobile?"29":"23");assert.match(await opening.evaluate(e=>e.currentSrc),mobile?/phone\/frame-29\.webp$/:/desk\/hinge-23\.webp$/);
  assert.equal(await main.evaluate(v=>v.muted&&v.playsInline),true);
  assert.match(await main.getAttribute("src"),mobile?/mobile-screen\.mp4$/:/desktop-screen\.mp4$/);
  assert.equal([...assets].some(x=>x.includes(mobile?"/overview/desk/":"/overview/phone/")),false,"no opposite hardware waterfall");
  assert.equal([...assets].filter(x=>x.endsWith(".mp4")).length,mobile?1:2);
  if(!mobile)await page.waitForFunction(()=>document.querySelector('[data-overview="companion"]').dataset.active==="true");
  if(mobile){
   await page.waitForFunction(()=>document.querySelector(".hero-device").dataset.ambientRunning==="true");
   const offsets=[];for(let i=0;i<5;i++){offsets.push(await page.locator(".hero-device").evaluate(e=>e.getBoundingClientRect().top));await pause(370);}
   assert.ok(Math.max(...offsets)-Math.min(...offsets)>6,"entire awake device continues its gentle compositor hover at unchanged scroll");
   assert.equal(await page.locator(".hero-device").evaluate(e=>getComputedStyle(e).animationPlayState),"running");
  }
  await button.click();await page.waitForFunction(()=>document.querySelector('[data-overview="main"]').paused);
  const t=await main.evaluate(v=>v.currentTime);const pausedY=await page.locator(".hero-device").evaluate(e=>e.getBoundingClientRect().top);await pause(300);assert.ok(Math.abs(await main.evaluate(v=>v.currentTime)-t)<.05);
  if(mobile){assert.equal(await page.locator(".hero-device").evaluate(e=>getComputedStyle(e).animationPlayState),"paused");assert.ok(Math.abs(await page.locator(".hero-device").evaluate(e=>e.getBoundingClientRect().top)-pausedY)<1);}
  await button.click();await page.waitForFunction(t=>{const v=document.querySelector('[data-overview="main"]');return !v.paused&&v.currentTime>t+.1;},t);
  const far=await page.locator(".compare-section").evaluate(e=>e.getBoundingClientRect().top+scrollY);
  await page.evaluate(y=>scrollTo({top:y,behavior:"instant"}),far);
  await page.waitForFunction(()=>document.querySelector('[data-overview="main"]').paused);
  if(mobile){await page.waitForFunction(()=>document.querySelector('[data-hinge="opening"]').dataset.current==="28");assert.equal(await main.getAttribute("data-active"),null,"phone sleeps offscreen");assert.equal(await page.locator(".hero-device").getAttribute("data-ambient-running"),"false");}else assert.ok(await companion.evaluate(v=>v.paused));
  const back=mobile?await page.locator(".hero-device").evaluate(e=>Math.max(0,scrollY+e.getBoundingClientRect().bottom-innerHeight*.90)):0;
  await page.evaluate(y=>scrollTo({top:y,behavior:"instant"}),back);
  await page.waitForFunction(()=>{const v=document.querySelector('[data-overview="main"]');return !v.paused&&v.dataset.active==="true";});
  // Actual playback finishes naturally; no artificial seek or browser range assumptions.
  await page.waitForFunction(()=>document.querySelector('[data-overview="main"]').ended,{},{timeout:30000});
  assert.equal(await button.innerText(),"Replay overview");
  await button.click();await page.waitForFunction(()=>{const v=document.querySelector('[data-overview="main"]');return !v.paused&&v.currentTime<2;});
  const output=page.locator(".signal-output");
  const target=await output.evaluate(e=>{let y=0,n=e;while(n){y+=n.offsetTop;n=n.offsetParent;}return y;});
  await page.evaluate(({target})=>scrollTo({top:target-innerHeight*.91,behavior:"instant"}),{target});await pause(160);
  const entering=await output.evaluate(e=>({x:parseFloat(e.style.getPropertyValue("--gentle-x")),opacity:parseFloat(getComputedStyle(e).opacity)}));assert.ok(entering.x>8&&entering.opacity<.96,"restrained visible entrance");
  await page.evaluate(({target})=>scrollTo({top:target-innerHeight*.30,behavior:"instant"}),{target});await pause(160);
  const settled=await output.evaluate(e=>({x:parseFloat(e.style.getPropertyValue("--gentle-x")),opacity:parseFloat(getComputedStyle(e).opacity)}));assert.ok(Math.abs(settled.x)<1&&settled.opacity>.99,"recommendation settles legibly");
  const close=page.locator(".closure-stage"),top=await close.evaluate(e=>{let y=0,n=e;while(n){y+=n.offsetTop;n=n.offsetParent;}return y;});
  await page.evaluate(top=>scrollTo({top:top-innerHeight*.69,behavior:"instant"}),top);
  await page.waitForFunction(n=>Number(document.querySelector('[data-hinge="closing"]').dataset.current)===n,mobile?21:23);
  await page.evaluate(top=>scrollTo({top:top-innerHeight*.45,behavior:"instant"}),top);
  await page.waitForFunction(n=>{const f=Number(document.querySelector('[data-hinge="closing"]').dataset.current);return f>0&&f<n;},mobile?21:23);
  assert.equal(await page.locator('[data-closing-black="main"]').getAttribute("data-active"),"true","closing receipt must fade to black rather than stale Today");
  await page.evaluate(top=>scrollTo({top:top-innerHeight*.16,behavior:"instant"}),top);
  await page.waitForFunction(()=>document.querySelector('[data-hinge="closing"]').dataset.current==="0");
  assert.equal(await page.locator('[data-closing-receipt="main"]').getAttribute("data-active"),null);
  await page.emulateMedia({reducedMotion:"reduce"});await pause(200);
  assert.ok(await output.evaluate(e=>getComputedStyle(e).transform==="none"&&getComputedStyle(e).opacity==="1"));
  assert.equal(await page.locator(".studio-story").getAttribute("data-motion-active"),null);
  assert.equal(await main.getAttribute("src"),null);assert.ok(await button.isHidden());assert.ok(await page.locator('[data-device-frame="opening"]').isHidden());assert.equal(await opening.evaluate(e=>getComputedStyle(e).opacity),"1");if(mobile){assert.equal(await page.locator(".hero-device").getAttribute("data-ambient"),null);assert.equal(await page.locator(".hero-device").evaluate(e=>getComputedStyle(e).animationName),"none");}
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);assert.equal(errors.length,0,errors.join("\n"));console.log("PASS physical device, optional media, offscreen sleep, comparison, close and motion fallback",JSON.stringify({width,entering,settled,assets:[...assets].filter(x=>x.endsWith(".mp4"))}));
 }finally{await ctx.close();}
 const recording=await contextFor(width,height,dark,true,"no-preference",true);const pg=await recording.ctx.newPage(),clip=pg.video(),errors2=[];pg.on("pageerror",e=>errors2.push(e.message));
 try{
  await ready(pg);await pg.waitForFunction(()=>document.querySelector(".studio-story")?.dataset.motionActive==="true");
  if(width<=680){
    const y=await pg.locator(".hero-device").evaluate(e=>Math.round(Math.max(0,scrollY+e.getBoundingClientRect().bottom-innerHeight*.83)));
    await pg.evaluate(async y=>{const from=scrollY,start=performance.now();await new Promise(resolve=>{const step=t=>{const p=Math.min(1,(t-start)/2100);scrollTo({top:from+(y-from)*p,behavior:"instant"});if(p<1)requestAnimationFrame(step);else resolve();};requestAnimationFrame(step);});},y);
  }
  await pg.waitForFunction(()=>{const v=document.querySelector('[data-overview="main"]');return !v.paused&&v.currentTime>.05;},{},{timeout:30000});
  await pg.waitForFunction(()=>document.querySelector('[data-overview="main"]').ended,{},{timeout:30000});
  const end=await pg.locator(".closure-stage").evaluate(e=>Math.round(e.getBoundingClientRect().top+scrollY-innerHeight*.16));
  await pg.evaluate(async end=>{const from=scrollY,start=performance.now();await new Promise(resolve=>{const step=t=>{const p=Math.min(1,(t-start)/13000);scrollTo({top:from+(end-from)*p,behavior:"instant"});if(p<1)requestAnimationFrame(step);else resolve();};requestAnimationFrame(step);});},end);
  await pg.waitForFunction(()=>document.querySelector('[data-hinge="closing"]').dataset.current==="0");
  await pg.waitForTimeout(650);assert.equal(await pg.evaluate(()=>document.documentElement.scrollWidth),width);assert.equal(errors2.length,0,errors2.join("\n"));
 }finally{await recording.ctx.close();if(clip)await clip.saveAs(`landing-proof-${width}-real-scroll.webm`);}
}

async function continuity(width,height,dark){
 const {ctx}=await contextFor(width,height,dark,true,"no-preference",false,true),page=await ctx.newPage(),errors=[];page.on("pageerror",e=>errors.push(e.message));
 try{
  await ready(page);
  const mobile=width<=680,poster=await page.locator('[data-hinge="opening"]').evaluate(e=>e.currentSrc);
  if(mobile){const y=await page.locator(".hero-device").evaluate(e=>Math.max(0,scrollY+e.getBoundingClientRect().bottom-innerHeight*.90));await page.evaluate(y=>scrollTo({top:y,behavior:"instant"}),y);}
  const states=await page.evaluate(async()=>{const rows=[],started=performance.now();while(performance.now()-started<15000){
   const img=document.querySelector('[data-hinge="opening"]'),canvas=document.querySelector('[data-device-frame="opening"]'),v=document.querySelector('[data-overview="main"]');
   let opaque=0;if(!canvas.hidden){const pixels=canvas.getContext("2d").getImageData(0,0,canvas.width,canvas.height).data;for(let i=3;i<pixels.length;i+=4*61)if(pixels[i]>20)opaque++;}
   rows.push({src:img.currentSrc,loaded:img.complete&&img.naturalWidth>0,opacity:getComputedStyle(img).opacity,canvasHidden:canvas.hidden,opaque,frame:img.dataset.current??null,painted:canvas.dataset.frame??null,active:v.dataset.active??null,time:v.currentTime});
   if(v.dataset.active==="true"&&v.currentTime>2)break;await new Promise(r=>setTimeout(r,85));
  }return rows;});
  const valid=states.filter(x=>x.loaded);assert.ok(valid.length>4);assert.ok(valid.every(x=>x.src===poster),"visible responsive poster URL never changes");
  for(const x of valid){if(x.canvasHidden)assert.equal(x.opacity,"1","poster visible until decoded canvas");else{assert.equal(x.opacity,"0");assert.ok(x.opaque>100,"no empty device bitmap");assert.equal(x.frame,x.painted,"projected screen matches presented physical frame");}}
  const frames=valid.filter(x=>!x.canvasHidden).map(x=>Number(x.frame));assert.ok(new Set(frames).size>=2);assert.equal(Math.max(...frames),mobile?29:23);assert.ok(valid.some(x=>x.active==="true"&&x.time>2),"video only appears when ready under delayed media");
  assert.equal(errors.length,0);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
  console.log("PASS slow decoded continuity",JSON.stringify({width,samples:valid.length,distinctFrames:new Set(frames).size,stablePoster:true,blankFrames:0}));
 }finally{await ctx.close();}
}
try{
 for(const [w,h,d,js,exercise] of [[320,720,false,false,false],[320,720,true,true,false],[320,720,false,true,false],[390,844,true,true,true],[390,844,false,true,false],[1440,900,true,true,false],[1440,900,false,true,true]])await visit(w,h,d,js,exercise);
 {
   const {ctx,assets}=await contextFor(390,844,true,true,"no-preference",false);
   await ctx.addInitScript(()=>{try{Object.defineProperty(navigator,"connection",{configurable:true,value:{saveData:true}});}catch{}});
   const pg=await ctx.newPage();try{await ready(pg);await pause(300);assert.ok(await pg.locator("[data-overview-controls]").isHidden());assert.equal(await pg.locator('[data-overview="main"]').getAttribute("src"),null);assert.equal([...assets].filter(x=>x.endsWith(".mp4")).length,0);console.log("PASS data-saving static poster");}finally{await ctx.close();}
 }
 await continuity(390,844,true);await continuity(1440,900,false);
 await motion(390,844,true);await motion(1440,900,false);
 assert.equal(attemptedStats,0);assert.equal(attemptedFunnelWrites,0);assert.equal(blockedAI,0);assert.equal(leakedMarker,0);
 console.log("PASS privacy/no new provider requests",JSON.stringify({attemptedStats,attemptedFunnelWrites,blockedAI,leakedMarker}));
}finally{await browser.close();}
