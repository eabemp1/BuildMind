"use client";
import React from "react";
import { InterviewBrief, interviewStarterPayload } from "@/lib/work/interviewStarter";
import { canonicalSurveyPayload } from "@/lib/work/surveyEvidence";
import { surveyGuide } from "@/lib/work/surveyWorkspace";
import { api, btn, input, muted } from "./ui";
import SurveyWorkspace from "./SurveyWorkspace";
import type { WorkItem } from "./ResultView";
type Props={projectId:string;project:{name:string;targetUsers:string;problem:string};taskHint?:string|null;evidenceEnabled:boolean;saveEnabled?:boolean;onBack:()=>void};
export default function InterviewStarter({projectId,project,taskHint,evidenceEnabled,saveEnabled=false,onBack}:Props){
  const [audience,setAudience]=React.useState((project.targetUsers??"").slice(0,200));
  const [learn,setLearn]=React.useState((project.problem??"").slice(0,200));
  const [brief,setBrief]=React.useState<InterviewBrief|null>(null);
  const [savedId,setSavedId]=React.useState<string|null>(null);
  const [hasNotes,setHasNotes]=React.useState(false);
  const [busy,setBusy]=React.useState(false),[message,setMessage]=React.useState("");
  const pending=React.useRef(false),alive=React.useRef(true);
  React.useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  const valid=InterviewBrief.safeParse({audience,learn});
  const payload=React.useMemo(()=>brief?interviewStarterPayload(brief):null,[brief]);
  const guide=React.useMemo(()=>payload?surveyGuide(payload.sections):null,[payload]);
  async function save(){
    if(!saveEnabled||!brief||!payload||pending.current||savedId)return;
    pending.current=true;setBusy(true);setMessage("");
    try{
      const r=await api<{created:boolean;item:WorkItem}>("/api/work/interview-starter",{method:"POST",body:JSON.stringify({projectId,...brief})});
      if(!alive.current)return;
      const it=r.data?.item;
      if(!r.ok||!it||typeof it.id!=="string"||it.project_id!==projectId||it.kind!=="survey"||canonicalSurveyPayload(it.inputs)!==canonicalSurveyPayload(brief)||canonicalSurveyPayload(it.payload)!==canonicalSurveyPayload(payload)){
        setMessage(r.error??"Save not confirmed. Your private guide is still usable; try again.");return;
      }
      setSavedId(it.id);setMessage(r.data?.created?"Guide saved in your Work library. Raw answers remain private on this screen.":"This exact saved guide was reused. No duplicate was created.");
    }catch{if(alive.current)setMessage("Save not confirmed. Try again; your guide is still usable.");}
    finally{pending.current=false;if(alive.current)setBusy(false);}
  }
  return <div style={{display:"grid",gap:14,maxWidth:640}}>
    <button type="button" className="wk-btn" style={{...btn(),width:"fit-content"}} onClick={()=>{if(!hasNotes||window.confirm("Leave this interview? Answers are session-only. Copy or download any notes you want to keep before leaving."))onBack();}}>Back to Work</button>
    <header><h2 style={{fontSize:22,margin:"0 0 4px",color:"var(--bm-text)"}}>Start a customer interview</h2>
      <p style={muted}>Project: {project.name||"Selected project"}. No AI generation or setup required.</p>
      {taskHint && <p style={muted}>Current plan: {taskHint}</p>}
    </header>
    {!brief?<form onSubmit={e=>{e.preventDefault();if(valid.success){setBrief(valid.data);setSavedId(null);setMessage("");}}} style={{display:"grid",gap:12}}>
      <label>Who will you talk to?<input style={input} aria-label="Interview audience" value={audience} maxLength={200} onChange={e=>setAudience(e.target.value)}/></label>
      <label>What do you need to learn?<textarea style={input} aria-label="Interview learning goal" value={learn} maxLength={200} onChange={e=>setLearn(e.target.value)} rows={2}/></label>
      <button className="wk-btn" type="submit" disabled={!valid.success} style={{...btn(true),width:"fit-content"}}>Open interview workspace</button>
      <p style={muted}>Use this private guide immediately. Nothing is saved, sent, published or counted as an outcome until you explicitly choose a separate action.</p>
    </form>:payload&&guide&&<>
      <div className="wk-card" style={{gap:6}}>
        <p style={muted}><strong>{brief.audience}</strong> · Learn about: {brief.learn}</p>
        <div style={{display:"flex",gap:8,flexWrap:"wrap"}}><button className="wk-btn" type="button" disabled={!saveEnabled || busy || !!savedId} style={btn(true)} onClick={()=>void save()}>{busy?"Saving guide…":savedId?"Guide saved":"Save guide (not answers)"}</button>
          <button className="wk-btn" type="button" disabled={busy} style={btn()} onClick={()=>{if(window.confirm("Change the guide? Copy or download any conversation notes first. Unsaved answers will be cleared.")){setBrief(null);setHasNotes(false);setSavedId(null);setMessage("");}}}>Change guide</button></div>
        <p style={muted}>{saveEnabled?"Preview and run the guide free. Saving follows your existing Work document allowance. It does not consume an AI generation.":"Saving guides is not enabled yet. You can run this private guide now and copy or download your notes."}</p>
        {message&&<p role="status" style={muted}>{message}</p>}
      </div>
      <SurveyWorkspace key={canonicalSurveyPayload([projectId,brief])} initialOpen onHasNotesChange={setHasNotes} title={payload.title} guide={guide} projectId={projectId} workId={savedId} payload={payload} evidenceEnabled={evidenceEnabled}/>
      <div className="wk-card"><strong>After the conversation</strong><p style={muted}>A specific experience or workaround is an observation, not proof of demand. Missing or vague examples are inconclusive. Nothing here marks your Today task complete.</p></div>
    </>}
  </div>;
}
