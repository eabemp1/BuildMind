"use client";
import {useEffect,useRef,useState} from "react";
import {PILOT_FALLBACK,PILOT_REASON_LABEL,SKIP_REASONS,type SkipReason,type PilotArm,type EvidenceWindow} from "@/lib/recoverySkipPilot";
type Enrollment={projectId:string;consentAt:string;arm:PilotArm|null;assignedAt:string|null;offerReason:SkipReason|null;dismissedAt:string|null;withdrawnAt:string|null};
type Action={taskTitle:string;stage:string;dayKey:string;logRowId:string;recommendationId:string};
type Props={projectId:string;action:Action|null};
type Status={ok:boolean;enabled:boolean;elsewhere?:boolean;withdrawn?:boolean;enrollment?:Enrollment|null;window?:EvidenceWindow};
function PilotBody({projectId,action}:Props){
 const [status,setStatus]=useState<Status|null>(null);
 const [reason,setReason]=useState<SkipReason|"">("");
 const [busy,setBusy]=useState(false),[notice,setNotice]=useState(""),[failed,setFailed]=useState(false);
 const op=useRef<{key:string;id:string}|null>(null);
 const live=useRef(true);
 useEffect(()=>{
   live.current=true;const controller=new AbortController();
   fetch("/api/recovery-pilot?projectId="+encodeURIComponent(projectId),{cache:"no-store",signal:controller.signal})
    .then(async r=>{if(!r.ok)throw Error();return r.json()})
    .then(d=>{if(!controller.signal.aborted)setStatus(d)})
    .catch(()=>{if(!controller.signal.aborted){setFailed(true);setNotice("Pilot status unavailable. Reload to retry.");}});
   return()=>{live.current=false;controller.abort();};
 },[projectId]);
 const send=async(kind:"enroll"|"skip"|"dismiss"|"withdraw")=>{
   if(busy||(kind==="skip"&&(!action||!reason)))return;
   let payload:Record<string,unknown>={kind,projectId};
   if(kind==="enroll")payload.consent=true;
   if(kind==="skip"&&action&&reason){
     const key=JSON.stringify([projectId,action,reason]);
     if(op.current?.key!==key)op.current={key,id:crypto.randomUUID()};
     payload={...payload,...action,reason,operationId:op.current.id};
   }
   setBusy(true);setNotice("");setFailed(false);
   try{
    const r=await fetch("/api/recovery-pilot",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
    const d=await r.json();
    if(!r.ok||!d.ok||(kind==="withdraw"?d.withdrawn!==true:d.enrollment?.projectId!==projectId))throw Error(d.error??"Pilot action not confirmed.");
    if(!live.current)return;
    setStatus(v=>({...v,ok:true,enabled:true,enrollment:d.enrollment??null,withdrawn:d.withdrawn===true,window:d.withdrawn?"withdrawn":v?.window??"pending"}));
    if(kind==="skip")setNotice("Your explicit skip is recorded. No completion, XP or momentum was awarded.");
    if(kind==="withdraw")setNotice("You left the pilot. No further evidence will be collected.");
   }catch(e){if(live.current){setFailed(true);setNotice(e instanceof Error?e.message:"Pilot action not confirmed. Retry.");}}
   finally{if(live.current)setBusy(false);}
 };
 if(status?.enabled===false)return null;
 const e=status?.enrollment;
 if(e?.withdrawnAt||status?.withdrawn)return <p role="status" className="text-[var(--text-sm)] text-[var(--bm-text3)]">Recovery pilot: opted out.</p>;
 return <details className="mb-3 rounded-lg border border-[var(--bm-border)] bg-[var(--bm-bg2)] p-3 text-[var(--text-sm)] text-[var(--bm-text2)]">
  <summary className="cursor-pointer font-semibold">Optional recovery pilot</summary>
  <div className="mt-2 space-y-3">
   {!status&&!failed?<p role="status">Loading pilot status…</p>:status?.elsewhere?<div><p>This pilot belongs to the original project you selected.</p><button type="button" disabled={busy} onClick={()=>send("withdraw")} className="bm-readable-control rounded-md border border-[var(--bm-border2)] px-3">Leave pilot</button></div>:status&&!e?<><p>If you opt in, you may explicitly record when you skip a displayed action. After skips on two separate days in seven days, BuildMind will assign you either a smaller-action offer or your usual workflow. It compares explicit contact evidence logged in the following seven days. Participation is optional; leave at any time. Nothing is sent automatically.</p><button type="button" disabled={busy} onClick={()=>send("enroll")} className="bm-readable-control rounded-md border border-[var(--bm-border2)] px-3">Join private pilot</button></>:e?<>
    {!e.arm?<>{action?<><p>Not doing this exact task today? Recording a skip does not complete or replace it.</p><label className="block">Reason for this skip<select value={reason} onChange={ev=>setReason(ev.target.value as SkipReason|"")} className="ml-2 min-h-11 rounded-md border border-[var(--bm-border2)] bg-[var(--bm-bg)] px-2">
    <option value="">Choose a reason</option>{SKIP_REASONS.map(v=><option key={v} value={v}>{PILOT_REASON_LABEL[v]}</option>)}</select></label><button type="button" disabled={busy||!reason} onClick={()=>send("skip")} className="bm-readable-control rounded-md border border-[var(--bm-border2)] px-3">Record this explicit skip</button></>:<p>This task has no confirmed recommendation binding. You can keep using Today normally; no skip will be guessed.</p>}</>:e.arm==="holdout"?<p>Thank you for joining. Keep using Today as usual during the seven-day pilot window.</p>:e.dismissedAt?<p>Offer dismissed. Keep working in the way that fits.</p>:e.offerReason?<><p className="font-semibold">A smaller next action</p><p>{PILOT_FALLBACK[e.offerReason]}</p><button type="button" disabled={busy} onClick={()=>send("dismiss")} className="bm-readable-control rounded-md border border-[var(--bm-border2)] px-3">Dismiss offer</button></>:null}
    {e.assignedAt&&<p role="status">{status?.window==="evidence"?"A qualifying explicit contact evidence event was recorded in your seven-day window.":status?.window==="no_evidence"?"No qualifying explicit contact evidence was recorded in the complete seven-day history.":status?.window==="unknown"?"Complete evidence history unavailable; result is unknown.":"Evidence window not complete."}</p>}
    <button type="button" disabled={busy} onClick={()=>send("withdraw")} className="bm-readable-control rounded-md border border-[var(--bm-border2)] px-3">Leave pilot</button>
   </>:null}
   {notice&&<p role={failed?"alert":"status"}>{notice}</p>}
  </div>
 </details>;
}
export default function RecoverySkipPilot(props:Props){
 if(process.env.NEXT_PUBLIC_RECOVERY_SKIP_PILOT!=="1")return null;
 return <PilotBody key={props.projectId} {...props}/>;
}
