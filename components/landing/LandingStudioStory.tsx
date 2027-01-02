"use client";
/* eslint-disable @next/next/no-img-element -- responsive local rendered proof with original captures */
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ScreenPreviewButton } from "@/components/landing/LandingProductProof";
import { LandingOpeningDevice, LandingWorkflowComparison, LandingClosingDevice, useLandingDeviceMotion } from "./LandingDeviceOverview";

const QUESTIONS = [
  {label:"Last booking",q:"How did you handle your last reservation?",r:"Start with a real past event instead of asking whether someone might use your product."},
  {label:"Workflow",q:"Where did you record it, and who checked it?",r:"Understand the workflow, tools and people involved before proposing a new feature."},
  {label:"Missed booking",q:"What happened the last time a booking was missed?",r:"Look for the frequency and consequences of a real problem, rather than a hypothetical concern."},
] as const;

// Restrained native story transitions and one physical device overview; all primary text and actions render before hydration.
export default function LandingStudioStory({onSignup,onDemo}:{onSignup:()=>void;onDemo:()=>void}) {
  const scope = useRef<HTMLDivElement>(null);
  const questionRef = useRef<HTMLDivElement>(null);
  const [activeQuestion,setActiveQuestion] = useState(0);
  const changed = useRef(false);
  function selectQuestion(i:number) { if(i!==activeQuestion){changed.current=true;setActiveQuestion(i);} }
  useEffect(()=>{if(!changed.current)return;const el=questionRef.current;if(!el)return;el.removeAttribute("data-changed");const id=requestAnimationFrame(()=>el.setAttribute("data-changed","true"));return()=>cancelAnimationFrame(id);},[activeQuestion]);
  useLandingDeviceMotion(scope);
  useEffect(()=>{
    const root=scope.current;if(!root)return;
    const reduced=window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame=0;
    const clamp=(n:number)=>Math.max(0,Math.min(1,n));const smooth=(p:number)=>p*p*(3-2*p);
    const entrance=(el:HTMLElement|null,start=1.03,end=.48)=>{if(!el)return 1;let y=0,n:HTMLElement|null=el;while(n){y+=n.offsetTop;n=n.offsetParent as HTMLElement|null;}return smooth(clamp((innerHeight*start-(y-scrollY))/(innerHeight*(start-end))));};
    const prop=(el:HTMLElement|null,o:Record<string,string|number>)=>{if(el)Object.entries(o).forEach(([k,v])=>el.style.setProperty(k,String(v)));};
    const natural=(el:HTMLElement|null,p:number,x:number,y:number)=>{if(el)prop(el,{"--gentle-x":x*(1-p)+"px","--gentle-y":y*(1-p)+"px","--gentle-opacity":.65+.35*p});};
    const con=root.querySelector<HTMLElement>(".convergence"),guide=root.querySelector<HTMLElement>(".question-illustration"),learn=root.querySelector<HTMLElement>(".learning-path");
    const traveler=(el:SVGCircleElement|null,path:SVGPathElement|null,p:number)=>{if(!el||!path)return;const pt=path.getPointAtLength(path.getTotalLength()*p);el.setAttribute("cx",String(pt.x));el.setAttribute("cy",String(pt.y));};
    function paint(){frame=0;if(reduced.matches)return;root!.dataset.motionActive="true";const mobile=innerWidth<=680;
      con?.querySelectorAll<HTMLElement>(".signal-input").forEach((el,i)=>natural(el,entrance(el,1.02-i*.03,.55),mobile?-26:-65,0));
      const sc=con?.querySelector<HTMLElement>(".signal-center")??null,sp=entrance(sc,1.05,.42);prop(con,{"--draw":(1-sp)*100,"--spin":sp*155+"deg"});traveler(con?.querySelector<SVGCircleElement>(".signal-traveler")??null,con?.querySelector<SVGPathElement>(".signal-line:nth-of-type(2)")??null,sp);
      const output=con?.querySelector<HTMLElement>(".signal-output")??null;natural(output,entrance(output,1.04,.48),mobile?27:65,0);natural(guide,entrance(guide,1.04,.49),mobile?23:52,8);
      const obs=learn?.querySelector<HTMLElement>(".observation")??null,adapt=learn?.querySelector<HTMLElement>(".adapt-output")??null,lc=learn?.querySelector<HTMLElement>(".learn-transform")??null;
      natural(obs,entrance(obs,1.03,.5),mobile?-22:-52,0);const lp=entrance(lc,1.06,.40);prop(learn,{"--draw":(1-lp)*100,"--dash":lp*-40});traveler(learn?.querySelector<SVGCircleElement>(".learn-traveler")??null,learn?.querySelector<SVGPathElement>(".learn-line")??null,lp);natural(adapt,entrance(adapt,1.02,.48),mobile?25:52,0);
    }
    function queue(){if(!frame&&!reduced.matches)frame=requestAnimationFrame(paint);}
    function reset(){if(frame)cancelAnimationFrame(frame);frame=0;delete root!.dataset.motionActive;root!.querySelectorAll<HTMLElement>(".signal-input,.signal-output,.observation,.adapt-output,.question-illustration,.convergence,.learning-path").forEach(el=>Array.from(el.style).filter(k=>k.startsWith("--")).forEach(k=>el.style.removeProperty(k)));root!.querySelector<SVGCircleElement>(".signal-traveler")?.setAttribute("cx","145");root!.querySelector<SVGCircleElement>(".signal-traveler")?.setAttribute("cy","135");root!.querySelector<SVGCircleElement>(".learn-traveler")?.setAttribute("cx","125");root!.querySelector<SVGCircleElement>(".learn-traveler")?.setAttribute("cy","95");queue();}
    window.addEventListener("scroll",queue,{passive:true});window.addEventListener("resize",queue,{passive:true});reduced.addEventListener("change",reset);queue();
    return()=>{window.removeEventListener("scroll",queue);window.removeEventListener("resize",queue);reduced.removeEventListener("change",reset);if(frame)cancelAnimationFrame(frame);};
  },[]);
  return <div ref={scope} className="studio-story">
<section className="hero" aria-labelledby="hero-title"><div className="shell hero-grid bm-hero-window"><div className="hero-copy"><p className="markline">For founders in motion</p><h1 id="hero-title">Stop guessing.<em>Find your next move.</em></h1><p className="lede">BuildMind turns your startup context into a practical task, prepares the work, and adapts when you record what happened.</p><div className="actions"><Link className="primary" href="/try">Try interactive demo <span aria-hidden="true">→</span></Link><Link className="secondary" href="/auth/login?tab=signup" onClick={onSignup}>Start free</Link></div><p className="micro">Explore a sample without an account.</p></div><LandingOpeningDevice/></div><div className="shell hero-base"><span>One task. One action. One piece of evidence.</span><span className="arrow" aria-hidden="true">↓</span></div></section>
<section className="chapter decision narrative-decision" id="how" aria-labelledby="decision-title">
  <div className="shell">
    <div className="chapter-number">01 / DECIDE</div>
    <div className="narrative-heading"><h2 id="decision-title">Many possibilities.<br/><em>One useful move.</em></h2><p className="desc">BuildMind starts with your startup context, goal and stage, so the task points to a question worth answering.</p></div>
    <div className="convergence" data-scene="signal">
      <div className="signal-inputs">
        <p className="small-label">Sample founder context</p>
        <div className="signal-input"><span className="signal-dot"></span><div><strong>Goal</strong><p>Validate a café booking tool</p></div></div>
        <div className="signal-input"><span className="signal-dot"></span><div><strong>Audience</strong><p>Independent café owners</p></div></div>
        <div className="signal-input"><span className="signal-dot"></span><div><strong>Question</strong><p>Do they actually miss bookings?</p></div></div>
      </div>
      <div className="signal-center" aria-hidden="true">
        <svg viewBox="0 0 300 270" preserveAspectRatio="xMidYMid meet" fill="none">
          <defs><radialGradient id="studio-core"><stop offset="0%" stopColor="currentColor" stopOpacity=".28"/><stop offset="100%" stopColor="currentColor" stopOpacity="0"/></radialGradient></defs>
          <path className="signal-line" pathLength="100" d="M0 42 C80 42 80 135 145 135 S210 135 300 135"/>
          <path className="signal-line" pathLength="100" d="M0 135 H300"/>
          <path className="signal-line" pathLength="100" d="M0 228 C80 228 80 135 145 135 S210 135 300 135"/>
          <circle cx="145" cy="135" r="95" fill="url(#studio-core)"/>
          <circle cx="145" cy="135" r="42" stroke="currentColor" strokeOpacity=".35" strokeWidth="1"/>
          <circle className="signal-ring" cx="145" cy="135" r="27" stroke="currentColor" strokeWidth="1.5" strokeDasharray="3 5"/>
          <path d="m145 117 5 13 13 5-13 5-5 13-5-13-13-5 13-5z" fill="currentColor"/>
          <circle className="signal-traveler" cx="0" cy="135" r="5" fill="currentColor"/>
          <circle cx="291" cy="135" r="4" fill="currentColor"/>
        </svg>
        <span className="signal-core-label">Context → focus</span>
      </div>
      <div className="signal-output">
        <p className="small-label accent">Recommended today · Validation</p>
        <h3 className="signal-task">Interview three independent café owners about how they handle bookings.</h3>
        <div className="signal-first"><span>→</span><div><strong>First move</strong><p>Ask one owner how they handled their last booking.</p></div></div>
      </div>
    </div>
    <p className="narrative-note">Illustrative recommendation for a fictional café project. The founder&apos;s actual task depends on their recorded information.</p>
  </div>
</section>

<section className="chapter work narrative-work" id="work" aria-labelledby="work-title">
  <div className="shell field-guide">
    <div className="field-guide-intro"><div className="chapter-number">02 / PREPARE</div><h2 id="work-title">Know what to ask.<br/><em>Then get out there.</em></h2><p className="desc">Prepare an interview before the conversation. Explore these sample questions and the purpose of each.</p><p className="small-label">Illustrative guide · no live model</p><p className="studio-work-scope">Work also prepares outreach, customer discovery, surveys, offers and launch plans for you to review and use.</p></div>
    <div className="question-illustration" aria-labelledby="question-title">
      <div className="guide-top"><span className="cap">Interview field guide</span><span className="guide-count" id="question-count">{String(activeQuestion+1).padStart(2,"0")} / 03</span></div>
      <div className="guide-route" role="group" aria-label="Explore interview questions">
        {QUESTIONS.map((q,i)=><button key={q.label} type="button" className="guide-option" data-q={i} aria-pressed={activeQuestion===i} aria-controls="question-content" onClick={()=>selectQuestion(i)}><span>{String(i+1).padStart(2,"0")}</span><strong>{q.label}</strong></button>)}</div>
      <div id="question-content" className="question-content" aria-live="polite" ref={questionRef}>
        <span className="question-mark" aria-hidden="true">“</span>
        <h3 id="question-title">{QUESTIONS[activeQuestion].q}</h3>
        <div className="question-reason"><span className="accent">Why ask this?</span><p id="question-reason">{QUESTIONS[activeQuestion].r}</p></div>
      </div>
      <noscript><p className="narrative-note">Other questions: Where did you record it, and who checked it? What happened the last time a booking was missed?</p></noscript><p className="narrative-note">Sample questions to prepare, not messages sent or customer responses. <ScreenPreviewButton scene="work" compact /></p>
    </div>
  </div>
</section>

<section className="chapter reflect narrative-reflect" aria-labelledby="reflect-title">
  <div className="shell">
    <div className="chapter-number">03 / LEARN</div>
    <div className="narrative-heading"><h2 id="reflect-title">The evidence<br/><em>changes the plan.</em></h2><p className="desc">Return after the work and record what happened. Your next recommendation can adapt to the reported outcome.</p></div>
    <div className="learning-path" data-scene="learn">
      <div className="observation">
        <p className="small-label">Reported observation · example</p>
        <blockquote>“An owner kept a paper booking log.”</blockquote>
        <div className="evidence-mark"><span>01</span> What did you learn?</div>
      </div>
      <div className="learn-transform" aria-hidden="true">
        <svg viewBox="0 0 250 190" preserveAspectRatio="xMidYMid meet" fill="none">
          <defs><linearGradient id="studio-flow"><stop stopColor="currentColor" stopOpacity=".15"/><stop offset=".5" stopColor="currentColor" stopOpacity=".9"/><stop offset="1" stopColor="currentColor" stopOpacity=".35"/></linearGradient></defs>
          <path className="learn-line" pathLength="100" d="M0 95 C48 95 60 22 125 22 S202 95 250 95" stroke="url(#studio-flow)" strokeWidth="1.4"/>
          <path className="learn-line lower" pathLength="100" d="M250 95 C202 95 190 168 125 168 S48 95 0 95" stroke="url(#studio-flow)" strokeWidth="1.4" strokeDasharray="3 5"/>
          <circle cx="125" cy="95" r="46" stroke="currentColor" strokeOpacity=".22"/>
          <circle cx="125" cy="95" r="30" stroke="currentColor" strokeWidth="1.25" strokeDasharray="4 5"/>
          <path d="M115 94l7 7 13-16" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/>
          <circle className="learn-traveler" cx="0" cy="95" r="5" fill="currentColor"/>
        </svg>
        <span>Reflect → adapt</span>
      </div>
      <div className="adapt-output">
        <p className="small-label accent">Suggested next test · example</p>
        <h3 className="adapt-task">Observe how the booking log is used.</h3>
        <div className="evidence-mark"><span>02</span> Follow what changed</div>
      </div>
    </div>
    <p className="narrative-note">Fictional observation and illustrative next move. This is not market proof or a recorded customer result. <ScreenPreviewButton scene="reflect" compact /></p><div className="studio-walkthrough"><button type="button" onClick={onDemo}>Watch the 30-second walkthrough <span aria-hidden="true">→</span></button><span>Your context, your decisions. BuildMind does not watch your screen or contact people for you.</span></div>
  </div>
</section>
<LandingWorkflowComparison/>
<LandingClosingDevice/>
</div>;
}
