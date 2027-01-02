"use client";

import React from "react";
import { EMPTY_PRICING_CONVERSATION, MAX_PRICE_DESCRIPTION, MAX_PRICING_NOTE, PRICING_REACTIONS, pricingConversationReport, pricingConversationSummary } from "@/lib/work/pricingConversation";
import { btn, input, muted } from "./ui";

export default function PricingConversationWorksheet({ title, onHasNotesChange }: { title:string; onHasNotesChange:(value:boolean)=>void }) {
  const id=React.useId();
  const [open,setOpen]=React.useState(false);
  const [form,setForm]=React.useState(EMPTY_PRICING_CONVERSATION);
  const [review,setReview]=React.useState(false);
  const [message,setMessage]=React.useState("");
  const version=React.useRef(0);
  const reportRef=React.useRef<HTMLTextAreaElement>(null);
  const summary=pricingConversationSummary(form);
  const report=pricingConversationReport(title,form);
  React.useEffect(()=>{onHasNotesChange(summary.hasNotes);},[summary.hasNotes,onHasNotesChange]);
  function update<K extends keyof typeof form>(key:K,value:(typeof form)[K]){
    version.current++;setForm(old=>({...old,[key]:value}));setReview(false);setMessage("");
  }
  function clear(){
    if(summary.hasNotes&&!window.confirm("Clear this private pricing conversation? Copy anything you want to keep first."))return;
    version.current++;setForm(EMPTY_PRICING_CONVERSATION);setReview(false);setMessage("");
  }
  async function copy(){
    if(report===null)return;
    const token=++version.current;setMessage("");
    try{await navigator.clipboard.writeText(report);if(token===version.current)setMessage("Copied. Review the notes before using them in Reflect.");}
    catch{if(token===version.current){reportRef.current?.focus();reportRef.current?.select();setMessage("Automatic copy failed. Select and copy the notes manually.");}}
  }
  const field={...input,minHeight:44,fontSize:16,minWidth:0};
  return <section className="wk-card" aria-labelledby={id} style={{minWidth:0,gap:12}}>
    <div><h3 id={id} style={{margin:"0 0 4px",fontSize:16}}>Test willingness to pay</h3><p style={muted}>Use the pricing draft to learn about real buying behavior before changing your offer.</p></div>
    <button type="button" className="wk-btn" style={{...btn(true),width:"fit-content"}} aria-expanded={open} aria-controls={id+"-fields"} onClick={()=>setOpen(v=>!v)}>{open?"Hide pricing conversation":"Open pricing conversation"}</button>
    {open&&<div id={id+"-fields"} style={{display:"grid",gap:12,minWidth:0}}>
      <p style={muted}>One conversation, private session only. No changes to your prices, billing or saved results. Avoid recording names or private financial information. Copy your notes before leaving, refreshing or switching projects.</p>
      <details><summary style={{cursor:"pointer",fontWeight:600}}>Conversation prompts</summary>
        <ol style={{margin:"8px 0",paddingLeft:20,color:"var(--bm-text2)",lineHeight:1.6}}>
          <li>When did this problem last happen, and what did you do?</li>
          <li>What did that solution cost in time, money or effort, if anything?</li>
          <li>Who decides whether to buy something to solve it?</li>
          <li>After presenting your actual offer: what would stop you from taking the next step?</li>
        </ol>
      </details>
      <label style={{display:"grid",gap:6}}>Past behavior or cost
        <textarea aria-label="Past behavior or cost" rows={3} value={form.currentBehavior} maxLength={MAX_PRICING_NOTE} style={{...field,resize:"vertical"}} placeholder="What they actually did or spent, if they shared it." onChange={e=>update("currentBehavior",e.target.value)}/>
      </label>
      <label style={{display:"grid",gap:6}}>Price and terms actually presented
        <input aria-label="Price and terms actually presented" value={form.pricePresented} maxLength={MAX_PRICE_DESCRIPTION} style={field} placeholder="Amount, currency and interval; leave blank if not discussed." onChange={e=>update("pricePresented",e.target.value)}/>
      </label>
      <label style={{display:"grid",gap:6}}>What was their response?
        <select aria-label="What was their response?" style={field} value={form.reaction} onChange={e=>update("reaction",e.target.value as typeof form.reaction)}>
          <option value="">Not recorded</option>{Object.entries(PRICING_REACTIONS).map(([key,label])=><option key={key} value={key}>{label}</option>)}
        </select>
      </label>
      <label style={{display:"grid",gap:6}}>What did they say or do?
        <textarea aria-label="What did they say or do?" rows={3} value={form.observation} maxLength={MAX_PRICING_NOTE} style={{...field,resize:"vertical"}} placeholder="One objection, a concrete action, or what remains uncertain." onChange={e=>update("observation",e.target.value)}/>
      </label>
      {summary.error&&<p role="alert" style={{...muted,color:"var(--bm-text)"}}>{summary.error}</p>}
      {summary.hasNotes&&summary.next&&<div style={{borderTop:"1px solid var(--bm-border2)",paddingTop:10}}><strong>Suggested next step</strong><p style={muted}>{summary.next}</p></div>}
      <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>
        <button type="button" className="wk-btn" style={btn(true)} disabled={report===null} onClick={()=>{setReview(true);setMessage("");}}>Review pricing notes</button>
        <button type="button" className="wk-btn" style={btn()} disabled={!summary.hasNotes} onClick={clear}>Clear conversation</button>
      </div>
      {review&&report!==null&&<div style={{display:"grid",gap:8}}>
        <label style={{display:"grid",gap:4}}>Pricing notes for reflection
          <textarea aria-label="Pricing notes for reflection" ref={reportRef} readOnly rows={8} value={report} style={{...field,resize:"vertical"}}/>
        </label>
        <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>
          <button type="button" className="wk-btn" style={btn(true)} onClick={()=>void copy()}>Copy pricing notes</button>
          <button type="button" className="wk-btn" style={btn()} onClick={()=>{reportRef.current?.focus();reportRef.current?.select();}}>Select pricing notes</button>
        </div>
        {message&&<p role="status" style={muted}>{message}</p>}
      </div>}
    </div>}
  </section>;
}
