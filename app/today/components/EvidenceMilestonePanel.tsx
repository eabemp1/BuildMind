"use client";

import React, { useEffect, useId, useState } from "react";
import { DECISION_LABEL, DECISIONS } from "@/lib/experiments";
import type { EvidenceMilestones } from "@/lib/evidenceMilestones";
import {EvidenceFollowup} from "./EvidenceFollowup";

type View = { state:"loading" } | { state:"unavailable" } | EvidenceMilestones;
type ScopedView = { scope:string; view:View };
const text = { fontSize:14, color:"var(--bm-text2)", lineHeight:1.55 } as const;
const card = { padding:"14px 16px", border:"1px solid var(--bm-border2)", borderRadius:14, background:"var(--bm-bg2)", minWidth:0, overflowWrap:"anywhere" } as const;
const link = { color:"var(--bm-text)", fontSize:14, fontWeight:600, textUnderlineOffset:4, minHeight:44, display:"inline-flex", alignItems:"center" } as const;

function parse(value:unknown): EvidenceMilestones | null {
  if (!value || typeof value !== "object") return null;
  const v = value as EvidenceMilestones;
  if (v.state === "inactive" && v.interview === null && v.decision === null) return v;
  if (v.state !== "available") return null;
  if (v.interview !== null && (!v.interview || !Number.isFinite(Date.parse(v.interview.recordedAt)))) return null;
  if (v.decision !== null && (!v.decision || !DECISIONS.includes(v.decision.decision))) return null;
  return v;
}

/** A quiet, read-only receipt of learning, not an achievement grant.
 * Key all visible data by current owner/project and ignore outdated results. */
export function EvidenceMilestonePanel({ projectId, userId, dayKey, checkinDone=false }: { projectId:string; userId:string; dayKey?:string; checkinDone?:boolean }) {
  const scope = userId+":"+projectId;
  const titleId = useId();
  const [saved,setSaved] = useState<ScopedView>({scope,view:{state:"loading"}});
  const [retry,setRetry] = useState(0);
  const view = saved.scope === scope ? saved.view : {state:"loading"} as const;
  useEffect(()=>{
    const ctl = new AbortController();
    let active = true;
    setSaved({scope,view:{state:"loading"}});
    fetch(`/api/progress/milestones?projectId=${encodeURIComponent(projectId)}`,{cache:"no-store",signal:ctl.signal})
      .then(async r=>r.ok?parse(await r.json()):null)
      .then(result=>{if(active)setSaved({scope,view:result??{state:"unavailable"}});})
      .catch(()=>{if(active)setSaved({scope,view:{state:"unavailable"}});});
    return ()=>{active=false;ctl.abort();};
  },[projectId,scope,retry]);

  // Do not add permanent clutter while loading or for simulated projects.
  if (view.state === "loading" || view.state === "inactive") return null;
  return <section aria-labelledby={titleId} style={{...card,marginTop:16,marginBottom:16}}>
    <h2 id={titleId} style={{margin:"0 0 8px",fontSize:16,fontWeight:700,color:"var(--bm-text)"}}>What you've learned</h2>
    {view.state === "unavailable" ? <>
      <p role="status" style={{...text,margin:0}}>Couldn't load your evidence milestones.</p>
      <button type="button" className="bm-readable-control" style={{minHeight:44}} onClick={()=>setRetry(n=>n+1)}>Retry</button>
    </> : <>
      {!view.interview&&!view.decision ? <p style={{...text,margin:0}}>Your first recorded customer interview or evidence-backed decision will appear here.</p> :
        <ul style={{paddingLeft:20,margin:"0 0 8px",...text}}>
          {view.interview&&<li style={{marginBottom:8}}><strong style={{color:"var(--bm-text)"}}>First customer interview recorded.</strong> <time dateTime={view.interview.recordedAt}>{new Intl.DateTimeFormat(undefined,{month:"short",day:"numeric",year:"numeric",timeZone:"UTC"}).format(new Date(view.interview.recordedAt))} (UTC)</time>. Use what you learned.</li>}
          {view.decision&&<li><strong style={{color:"var(--bm-text)"}}>Experiment decision recorded.</strong> {DECISION_LABEL[view.decision.decision]}. Learning what to stop matters, too.</li>}
        </ul>}
      {(view.interview||view.decision)&&<p style={{...text,margin:"4px 0 0"}}>Founder-reported evidence, not independently verified traction.</p>}
      {checkinDone&&dayKey&&<EvidenceFollowup userId={userId} projectId={projectId} dayKey={dayKey}/>}
      <a href="/experiments" style={link}>Review experiments →</a>
    </>}
  </section>;
}
