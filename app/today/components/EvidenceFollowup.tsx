"use client";
import React,{useEffect,useRef,useState} from "react";
import {cleanId} from "@/lib/experiments";
import {localDayKey} from "@/lib/actionId";
import type {EvidenceCue} from "@/lib/evidenceCue";

function readCue(raw:unknown):EvidenceCue|null{
  const r=raw as {cue?:EvidenceCue|null}|null;
  return r?.cue&&cleanId(r.cue.evidenceId)&&cleanId(r.cue.experimentId)&&Number.isFinite(Date.parse(r.cue.recordedAt))?r.cue:null;
}
/** An optional compact continuation after the main check-in. The GET is
 * read-only; only clicking Dismiss can write scoped cooldown state. */
export function EvidenceFollowup({projectId}:{projectId:string}){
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
      fetch(`/api/progress/milestones/cue?projectId=${encodeURIComponent(projectId)}&dayKey=${localDayKey()}`,{cache:"no-store",signal})
        .then(async r=>r.ok?readCue(await r.json()):null)
        .then(result=>{if(active&&!signal.aborted&&token===version.current)setCue(result);})
        .catch(()=>{if(active&&!signal.aborted&&token===version.current)setCue(null);});
    };
    load();
    window.addEventListener("focus",load);
    return ()=>{active=false;controller?.abort();window.removeEventListener("focus",load);};
  },[projectId]);
  const dismiss=async()=>{
    if(!cue||busy.current)return;
    busy.current=true;version.current++;setPending(true);setFailed(false);
    try{
      const r=await fetch("/api/progress/milestones/cue",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"dismiss",projectId,evidenceId:cue.evidenceId,dayKey:localDayKey()})});
      const data=await r.json();
      if(r.status===409&&data?.stale===true){setCue(null);return;}
      if(!r.ok||data?.dismissed!==true)throw Error("Dismissal unconfirmed");
      setCue(null);
    }catch{setFailed(true);}finally{busy.current=false;setPending(false);}
  };
  if(!cue)return null;
  return <div style={{borderTop:"1px solid var(--bm-border)",marginTop:12,paddingTop:12,display:"flex",gap:8,alignItems:"flex-start",flexWrap:"wrap"}}>
    <p style={{flex:"1 1 180px",margin:"4px 0",color:"var(--bm-text2)",fontSize:14,lineHeight:1.55}}><strong style={{color:"var(--bm-text)"}}>Next, if you have time:</strong> use the latest recorded interview to decide whether to keep, change or stop the experiment.</p>
    <button type="button" className="bm-readable-control" onClick={()=>void dismiss()} disabled={pending} style={{minHeight:44}}>{pending?"Dismissing…":"Dismiss follow-up"}</button>
    {failed&&<p role="status" style={{flexBasis:"100%",fontSize:14,color:"var(--bm-text2)",margin:0}}>Dismissal wasn't saved. Try again.</p>}
  </div>;
}
