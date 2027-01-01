"use client";
import React,{useEffect,useRef,useState} from "react";
import {cleanId} from "@/lib/experiments";
import type {EvidenceCue} from "@/lib/evidenceCue";

type Scope={userId:string;projectId:string;dayKey:string};
function readCue(raw:unknown,scope:Scope):EvidenceCue|null{
  const r=raw as {scope?:{ownerId:string;projectId:string;dayKey:string};cue?:EvidenceCue|null}|null;
  return r?.scope?.ownerId===scope.userId&&r.scope.projectId===scope.projectId&&r.scope.dayKey===scope.dayKey&&
    r.cue&&["booked","interview_completed"].includes(r.cue.kind)&&cleanId(r.cue.evidenceId)&&cleanId(r.cue.experimentId)&&
    Number.isFinite(Date.parse(r.cue.recordedAt))?r.cue:null;
}
/** An optional compact continuation after the main check-in. The GET is
 * read-only; only clicking Dismiss can write scoped cooldown state. */
export function EvidenceFollowup(scope:Scope){
  return <ScopedEvidenceFollowup key={JSON.stringify([scope.userId,scope.projectId,scope.dayKey])} {...scope}/>;
}
function ScopedEvidenceFollowup({userId,projectId,dayKey}:Scope){
  const [cue,setCue]=useState<EvidenceCue|null>(null);
  const [pending,setPending]=useState(false);
  const [failed,setFailed]=useState(false);
  const version=useRef(0);
  const busy=useRef(false);
  useEffect(()=>{
    let active=true,controller:AbortController|undefined;
    const load=()=>{
      if(busy.current)return;
      controller?.abort();controller=new AbortController();
      const {signal}=controller, token=++version.current;
      setCue(null);
      fetch(`/api/progress/milestones/cue?${new URLSearchParams({projectId,dayKey,expectedOwner:userId})}`,{cache:"no-store",signal})
        .then(async r=>r.ok?readCue(await r.json(),{userId,projectId,dayKey}):null)
        .then(result=>{if(active&&!signal.aborted&&token===version.current)setCue(result);})
        .catch(()=>{if(active&&!signal.aborted&&token===version.current)setCue(null);});
    };
    load();
    window.addEventListener("focus",load);
    return ()=>{active=false;controller?.abort();window.removeEventListener("focus",load);};
  },[userId,projectId,dayKey]);
  const dismiss=async()=>{
    if(!cue||busy.current)return;
    busy.current=true;version.current++;setPending(true);setFailed(false);
    try{
      const r=await fetch("/api/progress/milestones/cue",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"dismiss",projectId,evidenceId:cue.evidenceId,dayKey,expectedOwner:userId})});
      const data=await r.json();
      if(r.status===409&&data?.stale===true){setCue(null);return;}
      if(!r.ok||data?.dismissed!==true)throw Error("Dismissal unconfirmed");
      setCue(null);
    }catch{setFailed(true);}finally{busy.current=false;setPending(false);}
  };
  if(!cue)return null;
  return <div style={{borderTop:"1px solid var(--bm-border)",marginTop:12,paddingTop:12,display:"flex",gap:8,alignItems:"flex-start",flexWrap:"wrap"}}>
    <div style={{flex:"1 1 220px",minWidth:0}}>
      <p style={{margin:"4px 0",color:"var(--bm-text2)",fontSize:14,lineHeight:1.55}}>
        <strong style={{color:"var(--bm-text)"}}>Next, if you have time:</strong>{" "}
        {cue.kind==="booked"
          ? "You recorded a booked call. If it is still ahead, write three questions about their last experience. If it has happened, record what you actually learned."
          : "Review the interview you recorded. Compare what they actually did with your hypothesis and decide whether to keep, change or stop the experiment."}
      </p>
      <p style={{margin:"4px 0",color:"var(--bm-text3)",fontSize:12,lineHeight:1.55}}>
        {cue.kind==="booked"?"Booking reported":"Interview reported"} on <time dateTime={cue.recordedAt}>{new Intl.DateTimeFormat(undefined,{day:"numeric",month:"short",hour:"numeric",minute:"2-digit",timeZone:"UTC"}).format(new Date(cue.recordedAt))} UTC</time>.
        {cue.kind==="booked"?" This is when you recorded it, not a scheduled call time or completed interview.":""}
      </p>
      <a href={`/experiments#experiment-${cue.experimentId}`} style={{color:"var(--bm-text)",fontSize:14,fontWeight:600,minHeight:44,display:"inline-flex",alignItems:"center"}}>Open this experiment →</a>
    </div>
    <button type="button" className="bm-readable-control" onClick={()=>void dismiss()} disabled={pending} style={{minHeight:44}}>{pending?"Dismissing…":"Dismiss follow-up"}</button>
    {failed&&<p role="status" style={{flexBasis:"100%",fontSize:14,color:"var(--bm-text2)",margin:0}}>Dismissal wasn't saved. Try again.</p>}
  </div>;
}
