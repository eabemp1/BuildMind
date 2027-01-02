"use client";
import React from "react";
import {createClient} from "@/lib/supabase/client";
import {getActiveProjectId} from "@/lib/api";
import {UUID} from "@/lib/work/missions/contract";
import {buildAction,buildStart,isOpen,readMissions,submitMission,type Action,type View} from "@/lib/work/missions/client";
import type {CatalogEntry} from "@/lib/work/registry";
import MissionTools from "./MissionTools";
import {channels} from "./model";
import "./preview.css";

const labels:Record<View["state"],string>={queued:"Queued",running:"Preparing",needs_input:"Needs input",ready_for_review:"Ready for review",reviewed:"Reviewed",canceled:"Canceled",expired:"Expired"};
const date=(value:string)=>Number.isFinite(Date.parse(value))?new Date(value).toLocaleString():"Unavailable";
function CopyDraft({text,label}:{text:string;label:string}){
 const [status,setStatus]=React.useState("");
 return <div className="mi-row"><button type="button" onClick={async()=>{try{await navigator.clipboard.writeText(text);setStatus("Copied for manual use.")}catch{setStatus("Copy the text manually.")}}}>Copy {label}</button><small role="status">{status}</small></div>;
}
function PacketView({mission}:{mission:View}){
 const packet=mission.artifact;if(!packet)return null;
 return <div className="mi-stack" key={mission.id+":"+mission.revision}>
  <div className="mi-callout"><strong>Prepared packet · test only</strong><p>{packet.note}</p><p>{packet.sourceState==="bounded_sample"?"Bounded sample of saved sources. Not exhaustive.":packet.sourceState==="missing_context"?"Project context is incomplete.":"Saved project sources only."}</p></div>
  {packet.candidates.map(c=><section className="mi-callout mi-stack" key={c.id}><h3>{c.name}</h3><small>{c.source==="tracker"?"Saved tracker record":"Saved lead"}</small><p>{c.evidence}</p><p style={{overflowWrap:"anywhere"}}>Saved source: {c.sourceUrl}</p><p style={{whiteSpace:"pre-wrap"}}>{c.draft}</p><CopyDraft text={c.draft} label={"draft for "+c.name}/></section>)}
  {packet.questions.length>0&&<section className="mi-callout mi-stack"><h3>Interview questions</h3><ol>{packet.questions.map((q,i)=><li key={i}>{q}</li>)}</ol><CopyDraft text={packet.questions.join("\n")} label="interview questions"/></section>}
  <h3>{packet.state==="needs_input"?"What is missing":"Next manual steps"}</h3><ol>{packet.steps.map((s,i)=><li key={i}>{s}</li>)}</ol>
  <p>No message, reply, customer, revenue or independently verified outcome is recorded by this packet.</p>
 </div>
}
export default function MissionPilot({ownerId,projectId,projectName,entries,onFind}:{ownerId:string;projectId:string|null;projectName?:string|null;entries:CatalogEntry[];onFind:(entry:CatalogEntry)=>void}){
 const [rows,setRows]=React.useState<View[]>([]),[readState,setReadState]=React.useState<"loading"|"ready"|"unavailable">("loading");
 const [audience,setAudience]=React.useState(""),[channel,setChannel]=React.useState<View["request"]["channel"]>("email"),[consent,setConsent]=React.useState(false);
 const [reviewed,setReviewed]=React.useState(false),[cancel,setCancel]=React.useState(false),[busy,setBusy]=React.useState(false),[notice,setNotice]=React.useState("");
 const [pending,setPending]=React.useState<Action|null>(null),[conflict,setConflict]=React.useState(false);
 const opRef=React.useRef<Action|null>(null),running=React.useRef(false),version=React.useRef(0),controller=React.useRef<AbortController|null>(null),mounted=React.useRef(false);
 const current=rows.find(x=>isOpen(x.state))??rows[0],open=current&&isOpen(current.state);
 const valid=UUID.safeParse(projectId).success;
 const io=React.useCallback((id:number)=>({
   fetch:window.fetch.bind(window),
   active:()=>mounted.current&&version.current===id&&getActiveProjectId()===projectId,
   verify:async()=>{try{const r=await createClient().auth.getUser();return !r.error&&r.data.user?.id===ownerId}catch{return false}}
 }),[ownerId,projectId]);
 const execute=React.useCallback(async(act?:Action)=>{
  if(!valid||!projectId||running.current||!mounted.current)return;
  running.current=true;setBusy(true);setNotice("");
  const id=++version.current,c=new AbortController();controller.current=c;
  const timer=setTimeout(()=>c.abort(),15000);
  const transport=io(id);
  try{
   if(act){
    const r=await submitMission(transport,act,c.signal);
    if(!transport.active())return;
    if(!r.ok){
     setReadState("unavailable");setRows([]);setConflict(r.reason==="conflict");
     setNotice(r.reason==="conflict"?"Mission changed or another mission is open. Refresh status before deciding.":"The request outcome is unknown. Refresh status before retrying the same request.");
     return;
    }
    opRef.current=null;setPending(null);setConflict(false);setConsent(false);setReviewed(false);setCancel(false);
    // After a confirmed action fetch current authoritative server state, not a guessed transition.
    setNotice(r.value.state==="reviewed"?"Packet acknowledged. Nothing sent.":r.value.state==="canceled"?"Cancellation confirmed.": "Mission accepted.");
   }
   setReadState("loading");
   const r=await readMissions(transport,projectId,c.signal);
   if(!transport.active())return;
   if(!r.ok){setRows([]);setReadState("unavailable");setNotice("Mission status unavailable. Refresh before another action.");return;}
   setRows(r.value);setReadState("ready");
   if(!act) setNotice(opRef.current?"Server status refreshed. Resolve the pending request before taking another action.":"");
  }finally{
   clearTimeout(timer);
   if(transport.active()){running.current=false;setBusy(false);}
  }
 },[io,projectId,valid]);
 React.useEffect(()=>{mounted.current=true;void execute();return()=>{mounted.current=false;version.current++;controller.current?.abort();running.current=false}},[execute]);
 React.useEffect(()=>{setReviewed(false);setCancel(false)},[current?.id,current?.revision]);
 function dispatch(action:Action|null){
  if(!action||running.current||opRef.current||readState!=="ready")return;
  opRef.current=action;setPending(action);setConflict(false);void execute(action);
 }
 function begin(){
  if(!consent||!projectId||open||!audience.trim())return;
  dispatch(buildStart(projectId,crypto.randomUUID(),audience,channel));
 }
 function operate(kind:"review"|"cancel"){
  if(!projectId||!current||(kind==="review"&&!reviewed)||(kind==="cancel"&&!cancel))return;
  dispatch(buildAction(projectId,crypto.randomUUID(),current,kind));
 }
 function clearAfterRead(){
  if(readState!=="ready"||running.current)return;
  opRef.current=null;setPending(null);setConflict(false);setNotice("Using the current server status. No further action was submitted.");
 }
 if(!valid)return <div className="mi mi-stack"><section className="mi-hero"><h2>Select an owned project</h2><p>This isolated test pilot never falls back to another project or account.</p></section></div>;
 const blocked=busy||readState!=="ready"||!!pending;
 return <div className="mi">
  <div className="mi-layout"><section className="mi-hero mi-stack" aria-labelledby="mission-test-title">
   <div className="mi-row mi-ends"><span className="mi-tag">Isolated test-only mission</span><small>{projectName||"Selected project"}</small></div>
   <h2 id="mission-test-title">Start a first-customer conversation</h2>
   <p>Actual persisted test mission and owned saved-source packet. No live outreach, model calls, spend or automatic scheduler. Test worker is run separately.</p>
   <button type="button" onClick={()=>void execute()} disabled={busy}>Refresh mission status</button>
   {notice&&<p role="status">{notice}</p>}
   {readState==="loading"&&<p role="status">Checking exact project status…</p>}
   {readState==="unavailable"&&<div role="alert" className="mi-callout">Mission status unavailable. No new request will start until a successful refresh. This is not an empty mission list.</div>}
   {pending&&<div className="mi-callout mi-stack"><strong>Pending request · {pending.action}</strong>
    <p>Resolve server status before new work. An ambiguous response does not mean success or failure.</p>
    {readState==="ready"&&<div className="mi-row">
     {!conflict&&<button type="button" disabled={busy} onClick={()=>void execute(pending)}>Retry identical request</button>}
     <button type="button" disabled={busy} onClick={clearAfterRead}>Use current server status</button>
    </div>}
   </div>}
   {readState==="ready"&&current&&<div className="mi-stack">
    <div className="mi-row mi-ends"><strong role="status">{labels[current.state]}</strong><small>Revision {current.revision} · attempts {current.attempts}</small></div>
    <p>{current.request.audience||"Project audience"} · {channels[current.request.channel]} · $0 · Expires {date(current.expires_at)}</p>
    {current.state==="queued"&&<p>Scope accepted. Waiting for the separately controlled test worker.</p>}
    {current.state==="running"&&<p>Preparation is running. The server owns lease and retry state; refresh to check.</p>}
    {current.reason&&<p>Server result: {current.reason.replaceAll("_"," ")}.</p>}
    {["ready_for_review","needs_input","reviewed"].includes(current.state)&&<PacketView key={current.id+":"+current.revision} mission={current}/> }
    {current.state==="reviewed"&&<p>Packet reviewed. No outcome, reply or customer confirmed.</p>}
    {current.state==="ready_for_review"&&<div className="mi-stack"><label className="mi-check"><input type="checkbox" checked={reviewed} disabled={blocked} onChange={e=>setReviewed(e.target.checked)}/>I reviewed this prepared packet. This acknowledges it only.</label><button type="button" className="mi-main" disabled={blocked||!reviewed} onClick={()=>operate("review")}>Acknowledge packet</button></div>}
    {open&&<div className="mi-stack"><label className="mi-check"><input type="checkbox" checked={cancel} disabled={blocked} onChange={e=>setCancel(e.target.checked)}/>I want to cancel this mission.</label><button type="button" disabled={blocked||!cancel} onClick={()=>operate("cancel")}>Cancel mission</button></div>}
   </div>}
   {readState==="ready"&&!open&&<div className="mi-stack">
    <h3>{current?"Start another test mission":"Prepare a first-customer packet"}</h3>
    <div className="mi-fields"><label>Target audience<input value={audience} maxLength={160} disabled={blocked} onChange={e=>{setAudience(e.target.value);setConsent(false)}}/></label>
     <label>Draft channel<select aria-label="Draft channel" value={channel} disabled={blocked} onChange={e=>{setChannel(e.target.value as View["request"]["channel"]);setConsent(false)}}>{Object.entries(channels).map(([key,name])=><option key={key} value={key}>{name}</option>)}</select></label></div>
    <div className="mi-callout">Prepare only from the selected project's saved tracker records and leads. No independent contact verification or customer claim.</div>
    <label className="mi-check"><input type="checkbox" checked={consent} disabled={blocked} onChange={e=>setConsent(e.target.checked)}/>I approve the exact project, audience and channel for test-only preparation.</label>
    <button className="mi-main" type="button" disabled={blocked||!consent||!audience.trim()} onClick={begin}>Start test mission</button>
   </div>}
  </section><aside aria-label="Mission plan"><section className="mi-hero mi-stack">
   <span className="mi-tag">Mission history</span><h3>Latest ten in this project</h3>
   {readState==="ready"?rows.length?rows.map(r=><div className="mi-callout" key={r.id}><strong>{labels[r.state]}</strong><p>{r.request.audience||"Project audience"} · {date(r.updated_at)}</p></div>):<p>No missions in this project.</p>:<p>History unavailable.</p>}
   <p>Pause, resume, per-step activity, editing saved artifacts and independent receipts are not implemented in this pilot.</p>
  </section></aside></div>
  <MissionTools entries={entries} onFind={onFind} pilot/>
 </div>;
}
