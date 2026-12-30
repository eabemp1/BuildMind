"use client";
import React from "react";
import { OBSERVATIONS, OBSERVATION_LABEL, SurveyReceipt, SurveySave, canonicalSurveyPayload, type SurveyObservation } from "@/lib/work/surveyEvidence";
import { z } from "zod";
import { btn,input,muted } from "./ui";
const Reply=z.object({ok:z.literal(true),workId:z.string().uuid(),projectId:z.string().uuid(),
  revision:z.string().regex(/^[a-f0-9]{64}$/),receipt:SurveyReceipt.nullable(),
  experiments:z.array(z.object({id:z.string().uuid(),goal:z.string()})).max(20)});
type Reply=z.infer<typeof Reply>;
const endpoint="/api/work/survey-evidence";
export default function SurveyEvidenceLink({workId,projectId,payload,answered,sessionRevision}:{workId:string;projectId:string;payload:unknown;answered:number;sessionRevision:number}){
  const [state,setState]=React.useState<Reply|null>(null);
  const [experiment,setExperiment]=React.useState("");
  const [observation,setObservation]=React.useState<SurveyObservation|"withdrawn"|"">("");
  const [confirmed,setConfirmed]=React.useState(false);
  const [permission,setPermission]=React.useState(false);
  const [busy,setBusy]=React.useState(false);
  const [message,setMessage]=React.useState("");
  const [editing,setEditing]=React.useState(false);
  const running=React.useRef(false),alive=React.useRef(true);
  const pending=React.useRef<{intent:string;operationId:string}|null>(null);
  React.useEffect(()=>{alive.current=true;return()=>{alive.current=false;}},[]);
  React.useEffect(()=>{setConfirmed(false);setPermission(false);},[sessionRevision]);
  async function inspect(){
    if(running.current)return;
    running.current=true;setBusy(true);setMessage("");setState(null);setEditing(false);
    try{
      const r=await fetch(endpoint+"?"+new URLSearchParams({workId,projectId}),{cache:"no-store"});
      if(!r.ok) throw Error("unavailable");
      const p=Reply.safeParse(await r.json());
      if(!p.success || p.data.workId!==workId || p.data.projectId!==projectId || !crypto.subtle) throw Error("scope");
      const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(canonicalSurveyPayload(payload))))).map(b=>b.toString(16).padStart(2,"0")).join("");
      if(p.data.revision!==hash || (p.data.receipt && p.data.receipt.revision!==hash)) throw Error("draft");
      if(!alive.current)return;
      if(p.data.receipt?.operationId===pending.current?.operationId)pending.current=null;
      setState(p.data);setExperiment(p.data.receipt?.experimentId??"");setObservation("");setConfirmed(false);setPermission(false);
      setEditing(!p.data.receipt);
    }catch{if(alive.current)setMessage("Evidence linking is unavailable for this saved draft. Your raw notes remain private; you can still copy or download them.");}
    finally{running.current=false;if(alive.current)setBusy(false);}
  }
  function change(next:SurveyObservation|"withdrawn"|""){setObservation(next);setConfirmed(false);setPermission(false);}
  async function save(e:React.FormEvent){
    e.preventDefault();
    if(running.current || !state || !confirmed || !permission || !observation || !experiment || (!state.receipt && !answered))return;
    const values={workId,projectId,experimentId:experiment,revision:state.revision,
      correctsOperation:state.receipt?.operationId??null,observation,confirmed:true as const,permissionConfirmed:true as const};
    const intent=JSON.stringify(values);let op:string;
    try{
      if(pending.current && pending.current.intent!==intent){setMessage("A previous save is unconfirmed. Check its receipt, then retry the same choice before changing it.");return;}
      op=pending.current?.operationId??crypto.randomUUID();pending.current={intent,operationId:op};
    }catch{setMessage("Could not create a safe save receipt.");return;}
    const parsed=SurveySave.safeParse({...values,operationId:op});
    if(!parsed.success)return;
    running.current=true;setBusy(true);setMessage("");
    try{
      const res=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(parsed.data)});
      const raw=await res.json().catch(()=>null);
      if(res.status===409 && ["conflict","draft_changed"].includes(raw?.code))pending.current=null;
      const receipt=SurveyReceipt.safeParse(raw?.receipt);
      if(!res.ok || raw?.ok!==true || raw.workId!==workId || raw.projectId!==projectId || raw.operationId!==op ||
        !receipt.success || receipt.data.experimentId!==experiment || receipt.data.revision!==state.revision)throw Error("unconfirmed");
      if(!alive.current)return;
      pending.current=null;setState({...state,receipt:receipt.data});setEditing(false);setConfirmed(false);setPermission(false);setObservation("");
      setMessage(receipt.data.operationId===op ? (receipt.data.active?"Anonymized founder-reported observation saved.":"The observation is withdrawn.") : "This save was succeeded by a newer result. The current receipt is shown.");
    }catch{if(alive.current){setState(null);setEditing(false);setMessage("Save not confirmed. Check the saved evidence before retrying.");}}
    finally{running.current=false;if(alive.current)setBusy(false);}
  }
  const receipt=state?.receipt;
  return <section style={{display:"grid",gap:8,borderTop:"1px solid var(--bm-border2)",paddingTop:12}}>
    <h4 style={{margin:0}}>Link one anonymized observation to an experiment</h4>
    <p style={muted}>Optional pilot. Only a fixed observation category and the saved draft and experiment references are recorded. Raw answers, names, quotes and contact details are never sent. This is not a completed interview, validation, a signup or payment.</p>
    {!state && <button className="wk-btn" style={btn()} disabled={busy} onClick={()=>void inspect()}>{busy?"Checking…":"Check experiment evidence link"}</button>}
    {receipt && <p role="status" style={muted}>{receipt.active && receipt.observation!=="withdrawn" ? "Saved founder-reported observation: "+OBSERVATION_LABEL[receipt.observation] : "Previous observation is withdrawn or removed."}</p>}
    {receipt?.active && !editing && <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>
      <button className="wk-btn" style={btn()} disabled={busy} onClick={()=>{change("");setEditing(true);}}>Correct observation</button>
      <button className="wk-btn" style={btn()} disabled={busy} onClick={()=>{change("withdrawn");setEditing(true);}}>Withdraw observation</button>
    </div>}
    {state && editing && <form onSubmit={save} style={{display:"grid",gap:8}}>
      {!receipt && <label>Same-project experiment
        <select style={input} aria-label="Experiment to link" value={experiment} onChange={e=>{setExperiment(e.target.value);setConfirmed(false);setPermission(false);}} disabled={busy}>
          <option value="">Choose an experiment</option>{state.experiments.map(x=><option key={x.id} value={x.id}>{x.goal}</option>)}
        </select>{!state.experiments.length && <p style={muted}>Start an experiment in this survey's project first.</p>}
      </label>}
      {observation!=="withdrawn" && <label>What did you actually observe?
        <select style={input} aria-label="Survey observation" value={observation} disabled={busy} onChange={e=>change(e.target.value as SurveyObservation|"")}>
          <option value="">Choose only what happened</option>{OBSERVATIONS.map(x=><option key={x} value={x}>{OBSERVATION_LABEL[x]}</option>)}
        </select>
      </label>}
      {!receipt && !answered && <p style={muted}>Record an actual response in this session first.</p>}
      <label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} disabled={busy}/>{observation==="withdrawn"?"I confirm that this observation should no longer count.":" I confirm this reflects what occurred in an actual conversation."}</label>
      <label><input type="checkbox" checked={permission} onChange={e=>setPermission(e.target.checked)} disabled={busy}/>{observation==="withdrawn"?" I authorize removing the observation.":" I have permission to record this anonymized observation, and authorize BuildMind to add it to this experiment."}</label>
      <button className="wk-btn" style={btn(true)} type="submit" disabled={busy||!experiment||!observation||!confirmed||!permission||(!receipt&&!answered)}>{busy?"Checking save…":observation==="withdrawn"?"Confirm withdrawal":"Save confirmed observation"}</button>
      {receipt && <button type="button" className="wk-btn" style={btn()} onClick={()=>{setEditing(false);change("");}} disabled={busy}>Cancel</button>}
    </form>}
    {message && <p role="status" style={muted}>{message}</p>}
  </section>;
}
