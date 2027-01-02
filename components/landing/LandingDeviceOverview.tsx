"use client";
/* eslint-disable @next/next/no-img-element -- static responsive poster and local physical frame sequence */
import { useEffect, type RefObject } from "react";
import { ScreenPreviewButton } from "@/components/landing/LandingProductProof";
import geometry from "./landing-device-geometry.json";

const ROOT = "/demo/product/overview/";
const COUNTS = {desk:24,phone:30,laptop:22} as const;
type Kind = keyof typeof COUNTS;
type Plane = HTMLElement;
const frameURL = (kind:Kind,n:number) => ROOT+kind+"/"+(kind==="desk"?"hinge-":"frame-")+String(n).padStart(2,"0")+".webp";
const STAGES: readonly [number,string][] = [
  [0,"Today · Read the next task and preparation option"],
  [2.4,"Work · Open a private café interview guide"],
  [4.6,"Work · Actual draft editor, separate booking-reminder fixture"],
  [6.8,"Illustrative email handoff · Review and send yourself; not sent"],
  [9.2,"Reflect · Record a synthetic example observation"],
  [11.6,"Fixture receipt · Reported partial progress, not proof of results"],
];
const MOBILE_STAGES: readonly [number,string][] = [[0,"Today · Interview three independent café owners"],[2.6,"Today · BuildMind can draft this for you"],[4.6,"Work · Explore a real interview workspace"],[7.2,"Work · Separate saved draft example; review and copy"],[9.8,"Illustrative email · Review and send it yourself; not sent"],[12.5,"Reflect · Record what happened"],[15,"Fixture receipt · Reported partial progress, not proof of demand"]];
const clamp = (n:number) => Math.max(0,Math.min(1,n));
const smooth = (n:number) => n*n*(3-2*n);

export function LandingOpeningDevice(){
 return <figure className="hero-stage" aria-label="Actual BuildMind product overview in a physical device rendering" data-rendered-product="actual-captures">
  <div className="overview-panel" data-overview-controls hidden><span className="overview-caption" data-overview-caption role="status" aria-live="polite">{STAGES[0][1]}</span><button className="overview-toggle" type="button" data-play-toggle aria-label="Play product overview">Play overview</button></div>
  <div className="hero-device" data-scene="hero"><div className="levitation-ripples" aria-hidden="true"><i/><i/></div><picture><source data-mobile="phone" media="(max-width:680px)" srcSet={frameURL("phone",29)} width={477} height={855}/><img className="device-responsive hinge-image" data-hinge="opening" src={frameURL("desk",23)} alt="Actual BuildMind Today capture. Today recommends interviewing independent café owners, on a rendered physical device." width={855} height={550} decoding="async" loading="eager"/></picture><canvas className="device-frame-canvas" data-device-frame="opening" aria-hidden="true" hidden/><video className="screen-plane main-plane" data-overview="main" aria-hidden="true" muted playsInline preload="none"/><video className="screen-plane companion-plane" data-overview="companion" aria-hidden="true" muted playsInline preload="none"/></div>
  <figcaption className="hero-caption">Actual product captures · fictional café project<br/><ScreenPreviewButton scene="today" compact/><p className="overview-disclosure">Real BuildMind fixture captures, compact responsive mobile screens and an illustrative handoff. No messages sent or real results claimed.</p><details className="overview-transcript"><summary>Overview transcript</summary><ol><li>Today: read a sample recommendation and open the preparation path.</li><li>Work: prepare a café interview and review a saved draft.</li><li>Draft editor: actual separate private saved-draft example (booking reminder on desktop or checkout interview on mobile).</li><li>Illustrative email destination: review and send yourself. No real recipient or submission.</li><li>Reflect: return and record an example action and observation.</li><li>Fixture receipt: reported partial progress, not proof of demand or a completed real customer task.</li></ol></details></figcaption>
 </figure>;
}

export function LandingWorkflowComparison(){
 return <section className="compare-section" aria-labelledby="compare-title"><div className="shell"><div className="compare-head"><div><p className="chapter-number">A CONNECTED WORKFLOW</p><h2 id="compare-title">An answer is useful.<em>Keep the work connected.</em></h2></div><p>A general-purpose chat can help you think. BuildMind is built around a project, the next action, prepared work and what you report learning.</p></div><div className="compare-rows">
 <div className="compare-route"><div><h3>A common chat-based workflow</h3><p className="route-note">When context and records live separately</p></div><ol><li>Explain the project</li><li>Ask for guidance</li><li>Copy the draft</li><li>Record the outcome separately</li><li>Reintroduce the context</li></ol></div>
 <div className="compare-route connected"><div><h3>BuildMind’s connected path</h3><p className="route-note">One founder project and learning loop</p></div><ol><li>Project context</li><li>Today’s next task</li><li>Work draft or guide</li><li>Reflect on evidence</li><li>Next decision</li></ol></div>
 </div><p className="compare-note">Illustrative workflows, not a claim about every LLM or integration. You still review and send messages yourself, and record what actually happened. BuildMind does not automatically contact customers or guarantee outcomes.</p></div></section>;
}

export function LandingClosingDevice(){
 return <section className="narrative-closure" aria-labelledby="closure-title"><div className="shell closure-grid"><div className="closure-copy"><p className="chapter-number">04 / TAKE A BREATH</p><h2 id="closure-title">One meaningful step done.<br/><em>Go live your life.</em></h2><p className="desc">In this example, a founder followed a useful action, learned something, and knows what to test next. BuildMind helps make the work manageable. The work and the decisions are still yours.</p><div className="completion-note"><span aria-hidden="true">✓</span><strong>A clearer next move</strong></div><p className="closure-status">Illustrative founder journey, not an automated completion or guaranteed business result.</p></div><figure className="closure-stage" aria-label="Physical laptop closes as an illustrative end to the founder's work session"><div className="closure-device"><picture><source data-mobile="laptop" media="(max-width:680px)" srcSet={frameURL("laptop",0)} width={440} height={315}/><img className="hinge-image" data-hinge="closing" src={frameURL("desk",0)} alt="The physical laptop is closed, a metaphor for a meaningful step done." width={855} height={550} decoding="async" loading="lazy"/></picture><canvas className="device-frame-canvas" data-device-frame="closing" aria-hidden="true" hidden/><div className="screen-plane sleep-plane" data-closing-black="main" aria-hidden="true"/><div className="screen-plane sleep-plane" data-closing-black="phone" aria-hidden="true"/><img className="screen-plane receipt-plane" data-closing-receipt="main" alt="" aria-hidden="true"/><img className="screen-plane companion-plane" data-closing-receipt="phone" alt="" aria-hidden="true"/></div><figcaption className="closure-caption">One honest step. Then, time for what matters.</figcaption></figure></div></section>;
}

/** Project a local screenshot/video onto the four actual rendered device glass
 * corners. The homography stays attached to the physical hinge, not the page. */
function project(el:Plane, img:HTMLImageElement, quad:readonly (readonly number[])[] | undefined, W:number,H:number,kind:Kind,opacity=1){
 const hide=()=>el.removeAttribute("data-active");
 if(!quad || quad.length!==4 || (!(img.dataset.framePainted==="true")&&(!img.complete||!img.naturalWidth)) || opacity<=.03){hide();return;}
 const parent=img.closest(".hero-device,.closure-device");if(!parent){hide();return;}
 const p=img.getBoundingClientRect(),box=parent.getBoundingClientRect();if(!p.width||!p.height){hide();return;}
 const [[x0,y0],[x1,y1],[x2,y2],[x3,y3]]=quad.map(q=>[p.left-box.left+q[0]*p.width,p.top-box.top+q[1]*p.height]);
 const dx1=x1-x2,dx2=x3-x2,dx3=x0-x1+x2-x3,dy1=y1-y2,dy2=y3-y2,dy3=y0-y1+y2-y3,det=dx1*dy2-dx2*dy1;
 let g=0,h=0;if(Math.abs(det)>.000001){g=(dx3*dy2-dx2*dy3)/det;h=(dx1*dy3-dx3*dy1)/det;}
 const a=x1-x0+g*x1,b=x3-x0+h*x3,d=y1-y0+g*y1,e=y3-y0+h*y3;
 const matrix=[a/W,d/W,0,g/W,b/H,e/H,0,h/H,0,0,1,0,x0,y0,0,1];
 el.style.width=W+"px";el.style.height=H+"px";el.style.transform="matrix3d("+matrix.join(",")+")";el.style.opacity=String(opacity);el.dataset.kind=kind;el.dataset.active="true";
}

export function useLandingDeviceMotion(scope:RefObject<HTMLDivElement>){
 useEffect(()=>{
  const root=scope.current;if(!root)return;
  const opening=root.querySelector<HTMLImageElement>('[data-hinge="opening"]'),closing=root.querySelector<HTMLImageElement>('[data-hinge="closing"]'),phoneSource=root.querySelector<HTMLSourceElement>('[data-mobile="phone"]'),laptopSource=root.querySelector<HTMLSourceElement>('[data-mobile="laptop"]');
  const openingCanvas=root.querySelector<HTMLCanvasElement>('[data-device-frame="opening"]'),closingCanvas=root.querySelector<HTMLCanvasElement>('[data-device-frame="closing"]');
  const hero=root.querySelector<HTMLElement>(".hero-stage"),device=root.querySelector<HTMLElement>(".hero-device"),closure=root.querySelector<HTMLElement>(".closure-stage");
  const main=root.querySelector<HTMLVideoElement>('[data-overview="main"]'),companion=root.querySelector<HTMLVideoElement>('[data-overview="companion"]'),receipt=root.querySelector<HTMLImageElement>('[data-closing-receipt="main"]'),phoneReceipt=root.querySelector<HTMLImageElement>('[data-closing-receipt="phone"]');
  const black=root.querySelector<HTMLElement>('[data-closing-black="main"]'),phoneBlack=root.querySelector<HTMLElement>('[data-closing-black="phone"]');
  const panel=root.querySelector<HTMLElement>("[data-overview-controls]"),caption=root.querySelector<HTMLElement>("[data-overview-caption]"),toggle=root.querySelector<HTMLButtonElement>("[data-play-toggle]");
  if(!opening||!closing||!openingCanvas||!closingCanvas||!phoneSource||!laptopSource||!hero||!device||!closure||!main||!companion||!receipt||!phoneReceipt||!black||!phoneBlack||!panel||!caption||!toggle)return;
  // The guarded local references are constant for the lifetime of this effect.
  const k={opening,closing,openingCanvas,closingCanvas,phoneSource,laptopSource,hero,device,closure,main,companion,receipt,phoneReceipt,black,phoneBlack,panel,caption,toggle};
  const reduced=window.matchMedia("(prefers-reduced-motion: reduce)");
  const connection=(navigator as Navigator & {connection?:{saveData?:boolean}}).connection;
  const staticMode=()=>reduced.matches||connection?.saveData===true;
  let dead=false,task=0,mode:"mobile"|"desk"|""="",openingStart=0,ready=false,loadedVideo=false,userPaused=false,autoplayBlocked=false,playRequested=false,lastStage=-1,retries=0,requestEpoch=0;
  let assets:Partial<Record<Kind,HTMLImageElement[]>>={};
  let generation=0;
  const painted=new Map<HTMLCanvasElement,{kind:Kind,index:number}>();
  const presented=new Set<HTMLVideoElement>();
  const cancelVideoFrames=new Map<HTMLVideoElement,number>();
  const hide=(el:Plane)=>el.removeAttribute("data-active");
  const visible=(el:HTMLElement,threshold=.25)=>{const r=el.getBoundingClientRect();return !document.hidden&&Math.max(0,Math.min(r.bottom,innerHeight)-Math.max(r.top,0))/Math.max(1,r.height)>=threshold;};
  const near=(el:HTMLElement)=>{const r=el.getBoundingClientRect();return r.top<innerHeight*1.5&&r.bottom>-innerHeight*.5;};
  const layoutTop=(el:HTMLElement)=>{let y=0;let n:HTMLElement|null=el;while(n){y+=n.offsetTop;n=n.offsetParent as HTMLElement|null;}return y-scrollY;};
  function updateAmbient(){
   if(mode!=="mobile"||staticMode()){delete k.device.dataset.ambient;delete k.device.dataset.ambientRunning;return;}
   if(ready&&loadedVideo)k.device.dataset.ambient="ready";
   const running=ready&&loadedVideo&&!userPaused&&!autoplayBlocked&&visible(k.device,.55)&&(!k.main.paused||k.main.ended);
   k.device.dataset.ambientRunning=String(running);
  }
  function updateButton(){updateAmbient();k.toggle.textContent=k.main.ended?"Replay overview":k.main.paused?"Play overview":"Pause overview";k.toggle.setAttribute("aria-label",k.main.ended?"Replay product overview":k.main.paused?"Play product overview":"Pause product overview");}
  function updateCaption(){const stages=mode==="mobile"?MOBILE_STAGES:STAGES,t=k.main.currentTime||0;let i=stages.length-1;while(i>0&&t<stages[i][0])i--;if(i!==lastStage){lastStage=i;k.caption.textContent=stages[i][1];}if(mode==="desk"&&!k.companion.paused&&k.companion.readyState>=2){const drift=k.companion.currentTime-t;k.companion.playbackRate=Math.abs(drift)>.22?Math.max(.96,Math.min(1.04,1-drift*.08)):1;}}
  function pause(){requestEpoch++;playRequested=false;k.main.pause();k.companion.pause();updateButton();}
  function unload(){pause();for(const v of [k.main,k.companion]){const id=cancelVideoFrames.get(v);if(id!==undefined&&typeof v.cancelVideoFrameCallback==="function")v.cancelVideoFrameCallback(id);v.removeAttribute("src");v.preload="none";v.load();v.playbackRate=1;hide(v);}cancelVideoFrames.clear();presented.clear();loadedVideo=false;ready=false;lastStage=-1;retries=0;}
  function staticPoster(){
   generation++;assets={};openingStart=0;mode="";unload();autoplayBlocked=false;userPaused=false;k.panel.hidden=true;delete k.hero.dataset.overviewMode;delete k.device.dataset.ambient;delete k.device.dataset.ambientRunning;
   for(const [canvas,poster] of [[k.openingCanvas,k.opening],[k.closingCanvas,k.closing]] as const){canvas.hidden=true;poster.removeAttribute("data-frame-painted");painted.delete(canvas);}k.opening.removeAttribute("data-current");k.closing.removeAttribute("data-current");for(const prop of ["--phone-lift","--phone-y","--phone-pitch","--phone-scale","--hover-travel","--wave-a","--wave-b","--wave-a-opacity","--wave-b-opacity"])k.device.style.removeProperty(prop);for(const el of [k.receipt,k.phoneReceipt]){hide(el);el.removeAttribute("src");}hide(k.black);hide(k.phoneBlack);
  }
  function preload(kind:Kind){
   if(assets[kind])return;const list:HTMLImageElement[]=[];assets[kind]=list;const token=generation,N=COUNTS[kind];const order=[0,N-1,Math.round(N*.34),...Array.from({length:N},(_,i)=>i)].filter((n,i,a)=>a.indexOf(n)===i);
   for(const i of order){const img=new Image();img.decoding="async";img.src=frameURL(kind,i);const decoded=()=>{if(dead||generation!==token||!img.complete||!img.naturalWidth)return;list[i]=img;queue();};if(typeof img.decode==="function")void img.decode().then(decoded,()=>{});else if(img.complete)decoded();else img.addEventListener("load",decoded,{once:true});}
  }
  function framesReady(kind:Kind){const list=assets[kind];return !!list&&Array.from({length:COUNTS[kind]},(_,i)=>!!list[i]).every(Boolean);}
  // Keep the responsive SSR poster permanently mounted. Paint only decoded
  // source pixels into one stable canvas; never replace the displayed img URL.
  // A transparent/late image decode can no longer erase the device between frames.
  function setFrame(img:HTMLImageElement,canvas:HTMLCanvasElement,p:number,kind:Kind){
   const current=painted.get(canvas);
   if(!framesReady(kind))return current?.kind===kind?current.index:-1;
   const n=Math.round(clamp(p)*(COUNTS[kind]-1)),source=assets[kind]?.[n];if(!source)return current?.index??-1;
   const parent=img.closest(".hero-device,.closure-device");const ctx=canvas.getContext("2d");if(!parent||!ctx)return current?.index??-1;
   const r=img.getBoundingClientRect(),host=parent.getBoundingClientRect();if(!r.width||!r.height)return current?.index??-1;
   canvas.style.left=(r.left-host.left)+"px";canvas.style.top=(r.top-host.top)+"px";canvas.style.width=r.width+"px";canvas.style.height=r.height+"px";
   if(!current||current.kind!==kind||current.index!==n){
    if(canvas.width!==source.naturalWidth||canvas.height!==source.naturalHeight){canvas.width=source.naturalWidth;canvas.height=source.naturalHeight;}
    // Draw replacement including transparent pixels atomically in the same
    // rendering task. 'copy' avoids residual alpha (no screen double image).
    ctx.globalCompositeOperation="copy";ctx.drawImage(source,0,0);ctx.globalCompositeOperation="source-over";
    painted.set(canvas,{kind,index:n});canvas.dataset.frame=String(n);img.dataset.current=String(n);
   }
   canvas.hidden=false;img.dataset.framePainted="true";return n;
  }
  function awaitPresented(v:HTMLVideoElement){
   if(presented.has(v)||cancelVideoFrames.has(v))return;
   if(typeof v.requestVideoFrameCallback==="function"){const token=generation;const id=v.requestVideoFrameCallback(()=>{cancelVideoFrames.delete(v);if(!dead&&token===generation){presented.add(v);queue();}});cancelVideoFrames.set(v,id);}
   else if(v.readyState>=2)presented.add(v);
  }
  function loadVideos(mobile:boolean){
   if(loadedVideo)return;loadedVideo=true;k.main.defaultMuted=true;k.main.muted=true;k.main.preload="auto";k.main.src=ROOT+(mobile?"mobile-screen.mp4":"desktop-screen.mp4");k.main.playsInline=true;k.main.load();awaitPresented(k.main);
   if(!mobile){k.companion.defaultMuted=true;k.companion.muted=true;k.companion.playsInline=true;k.companion.preload="auto";k.companion.src=ROOT+"companion-screen.mp4";k.companion.load();awaitPresented(k.companion);}
   k.panel.hidden=false;lastStage=-1;updateCaption();
  }
  function resume(mobile:boolean){
   if(staticMode()||userPaused||autoplayBlocked||k.main.ended||!visible(k.device,.30)||!ready)return;
   loadVideos(mobile);if(k.main.readyState<2||(!mobile&&k.companion.readyState<2&&!k.companion.error))return;if(playRequested)return;if(!k.main.paused){playRequested=true;return;}playRequested=true;
   const token=generation,attempt=++requestEpoch;
   k.main.play().then(()=>{if(!dead&&token===generation&&attempt===requestEpoch)retries=0;}).catch((error:unknown)=>{
    if(dead||token!==generation||attempt!==requestEpoch)return;
    playRequested=false;const name=error instanceof DOMException?error.name:"";
    // An interrupted start while layout/frame loading settles is not a browser
    // autoplay denial. Recover only a bounded number of times, and only in view.
    if(name==="AbortError"&&retries<2&&!userPaused){retries++;queue();}
    else if(name!=="AbortError"||!userPaused)autoplayBlocked=true;
    updateButton();
   });if(!mobile&&!k.companion.error){k.companion.playbackRate=1;k.companion.play().catch(()=>{});}
  }
  function playClick(){
   if(!k.main.paused){userPaused=true;pause();return;}
   userPaused=false;autoplayBlocked=false;retries=0;if(k.main.ended){for(const v of [k.main,k.companion]){presented.delete(v);hide(v);if(v===k.main||mode==="desk"){v.currentTime=0;awaitPresented(v);}}}
   if(!visible(k.device,.35))k.device.scrollIntoView({block:"center",behavior:"instant"});
   resume(mode==="mobile");queue();
  }
  function onEnded(){playRequested=false;k.companion.pause();updateButton();}
  function onPause(){requestEpoch++;playRequested=false;updateButton();if(!userPaused&&!autoplayBlocked&&!k.main.ended&&ready&&visible(k.device,.35))queue();}
  function paint(){
   task=0;if(dead||staticMode())return;const mobile=innerWidth<=680,newMode=mobile?"mobile":"desk";
   if(mode!==newMode){staticPoster();mode=newMode;k.hero.dataset.overviewMode=newMode;}
   const heroVisible=visible(k.hero,.15),closeVisible=near(k.closure);
   if(heroVisible||openingStart||near(k.hero)){
     preload(mobile?"phone":"desk");
     const r=k.device.getBoundingClientRect();
     // A mobile phone starts flat and dark as the visitor reaches the device.
     // Begin the physical rise only when its lower edge has arrived on screen.
     const hasArrived=mobile?r.top+r.height*.50<innerHeight*.78&&r.bottom>0:heroVisible;
     if(hasArrived&&!openingStart&&framesReady(mobile?"phone":"desk"))openingStart=performance.now();
   }
   if(closeVisible){preload(mobile?"laptop":"desk");if(!k.receipt.getAttribute("src"))k.receipt.src=ROOT+"desktop-final-receipt.webp";if(!mobile&&!k.phoneReceipt.getAttribute("src"))k.phoneReceipt.src=ROOT+"mobile-final-receipt.webp";}
   const elapsed=openingStart?clamp((performance.now()-openingStart)/(mobile?2550:1450)):0;
   const timed=smooth(elapsed);
   if(mobile){
    // Two damped vertical rebounds at a fixed scroll position, synchronized
    // to the physical 30-frame flagship pose sequence. No ground surface.
    const keys:readonly [number,number][]=[[0,66],[.14,24],[.34,-88],[.55,35],[.72,-31],[.86,11],[1,0]];
    const spring=(t:number)=>{for(let i=0;i<keys.length-1;i++){const [a,x]=keys[i],[b,y]=keys[i+1];if(t<=b){const p=clamp((t-a)/(b-a));return x+(y-x)*(.5-.5*Math.cos(Math.PI*p));}}return 0;};
    const pulse=(start:number,end:number,amp:number)=>{const p=clamp((elapsed-start)/(end-start));return [.73+p*.48,amp*Math.sin(Math.PI*p)];};
    const a=pulse(.46,.92,.88),b=pulse(.57,1,.30);
    k.device.style.setProperty("--hover-travel",spring(elapsed)+"px");
    for(const [key,value] of Object.entries({"--wave-a":a[0],"--wave-a-opacity":a[1],"--wave-b":b[0],"--wave-b-opacity":b[1]}))k.device.style.setProperty(key,String(value));
   }
   const waking=visible(k.device,.55)&&elapsed>=1;
   // Only the settled, visible flagship wakes. The final frame remains the
   // useful SSR/data-saver/reduced-motion poster. Awake dwell is a single
   // compositor transform of the entire device including its video plane.
   const mobileProgress=elapsed>=1?(waking?1:28/29):Math.min(28/29,elapsed*28/29);
   const desktopProgress=Math.max(.23+.77*smooth(clamp(scrollY/165)),.23+.77*timed);
   const hFrame=setFrame(k.opening,k.openingCanvas,mobile?mobileProgress:desktopProgress,mobile?"phone":"desk");
   ready=hFrame===(mobile?29:23)&&(!mobile||waking);
   if(ready&&visible(k.device,.35))resume(mobile);else if(loadedVideo)pause();updateAmbient();
   if(loadedVideo){awaitPresented(k.main);if(!mobile)awaitPresented(k.companion);}
   if(ready&&k.main.readyState>=2&&loadedVideo&&presented.has(k.main)){
    if(mobile){project(k.main,k.opening,geometry.phone,390,844,"phone");hide(k.companion);}
    else {project(k.main,k.opening,geometry.desk[23].laptop,960,600,"desk");if(k.companion.readyState>=2&&presented.has(k.companion))project(k.companion,k.opening,geometry.desk[23].phone,390,844,"phone");else hide(k.companion);}
   }else{hide(k.main);hide(k.companion);}
   const closeP=1-smooth(clamp((innerHeight*.68-layoutTop(k.closure))/(innerHeight*.48)));
   const cFrame=setFrame(k.closing,k.closingCanvas,closeP,mobile?"laptop":"desk");
   if(visible(k.closure,.02)&&cFrame>=1){
    const mainQuad=mobile?geometry.laptop[cFrame]:geometry.desk[cFrame].laptop;
    // As the screen sleeps, fade the reported receipt into black rather
    // than revealing the unrelated Today screenshot baked into hinge frames.
    project(k.black,k.closing,mainQuad,960,600,mobile?"laptop":"desk");
    if(k.receipt.complete&&k.receipt.naturalWidth)project(k.receipt,k.closing,mainQuad,960,600,mobile?"laptop":"desk",Math.min(1,closeP*5));else hide(k.receipt);
    if(!mobile){const phoneQuad=geometry.desk[cFrame].phone;project(k.phoneBlack,k.closing,phoneQuad,390,844,"phone");if(k.phoneReceipt.complete&&k.phoneReceipt.naturalWidth)project(k.phoneReceipt,k.closing,phoneQuad,390,844,"phone",Math.min(1,closeP*4));else hide(k.phoneReceipt);}
    else {hide(k.phoneBlack);hide(k.phoneReceipt);}
   }else{hide(k.black);hide(k.phoneBlack);hide(k.receipt);hide(k.phoneReceipt);}
   if(heroVisible&&openingStart&&elapsed<1)queue();
  }
  function queue(){if(!dead&&!task&&!staticMode())task=requestAnimationFrame(paint);}
  function reset(){if(task)cancelAnimationFrame(task);task=0;staticPoster();queue();}
  function visibility(){if(document.hidden)pause();else queue();}
  function failed(){pause();autoplayBlocked=true;hide(k.main);hide(k.companion);k.panel.hidden=true;}
  const observers:IntersectionObserver[]=[];
  if(typeof IntersectionObserver!=="undefined"){const observer=new IntersectionObserver(queue,{rootMargin:"0px 0px 50% 0px",threshold:[0,.15,.3,.6]});observer.observe(k.hero);observer.observe(k.closure);observers.push(observer);}
  const events=["loadeddata","playing","seeked","canplay"] as const;
  for(const v of [k.main,k.companion])for(const ev of events)v.addEventListener(ev,queue);k.companion.addEventListener("error",queue);
  k.main.addEventListener("timeupdate",updateCaption);k.main.addEventListener("play",updateButton);k.main.addEventListener("pause",onPause);k.main.addEventListener("ended",onEnded);k.main.addEventListener("error",failed);
  for(const img of [k.opening,k.closing,k.receipt,k.phoneReceipt])img.addEventListener("load",queue);
  k.toggle.addEventListener("click",playClick);window.addEventListener("scroll",queue,{passive:true});window.addEventListener("resize",queue,{passive:true});reduced.addEventListener("change",reset);document.addEventListener("visibilitychange",visibility);
  if(!staticMode())queue();
  return()=>{dead=true;generation++;if(task)cancelAnimationFrame(task);observers.forEach(o=>o.disconnect());for(const v of [k.main,k.companion])for(const ev of events)v.removeEventListener(ev,queue);k.companion.removeEventListener("error",queue);k.main.removeEventListener("timeupdate",updateCaption);k.main.removeEventListener("play",updateButton);k.main.removeEventListener("pause",onPause);k.main.removeEventListener("ended",onEnded);k.main.removeEventListener("error",failed);for(const img of [k.opening,k.closing,k.receipt,k.phoneReceipt])img.removeEventListener("load",queue);k.toggle.removeEventListener("click",playClick);window.removeEventListener("scroll",queue);window.removeEventListener("resize",queue);reduced.removeEventListener("change",reset);document.removeEventListener("visibilitychange",visibility);staticPoster();};
 },[scope]);
}
