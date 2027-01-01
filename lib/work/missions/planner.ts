/** Deterministic test-only plan. No I/O, model, dispatch, or payment capability. */
import { Packet, type Claim, type Packet as PacketType } from "./contract";
type Scoped={id:string;user_id:string;project_id:string;status:string};
export type TrackerRow=Scoped&{name:unknown;link:unknown;where_found:unknown};
export type LeadRow=Scoped&{lead_name:unknown;lead_url:unknown;payload:unknown};
export type SourceRows={tracker:TrackerRow[];leads:LeadRow[];truncated:boolean};
const text=(s:unknown,n:number)=>typeof s==="string"?s.replace(/[\u0000-\u001f\u007f-\u009f]/g," ").replace(/\s+/g," ").trim().slice(0,n):"";
function url(raw:unknown):string|null{
 if(typeof raw!=="string"||raw.length>500)return null;
 try{const u=new URL(raw);if(u.protocol!=="https:"||u.username||u.password||!u.hostname.includes(".")||
  /^(?:localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.|\[)/i.test(u.hostname)) return null;
  // Never copy query tokens/contact identifiers or fragments into the artifact.
  u.search="";u.hash="";return u.toString();
 }catch{return null;}
}
const canonical=(u:string)=>{const v=new URL(u);return v.hostname.replace(/^www\./i,"").toLowerCase()+v.pathname.replace(/\/$/,"").toLowerCase();};
const inScope=(r:Scoped,c:Claim)=>r.user_id===c.user_id&&r.project_id===c.project_id;
export function planFirstCustomers(claim:Claim,source:SourceRows):PacketType{
 const audience=text(claim.request.audience||claim.project_snapshot.targetUsers,160);
 const problem=text(claim.project_snapshot.problem||claim.project_snapshot.description,200);
 const base={goal:"first_customers" as const,testOnly:true as const,maxSpendMicros:0 as const,channel:claim.request.channel,audience,
  questions:["When did you last experience this problem?","What did you try, and what happened?","What has the problem cost you in time or effort?"],
  note:"Synthetic test-only preparation. Saved sources are not independently verified contact permission or customer evidence. Nothing is sent; review the source and channel yourself."};
 if(!audience||!problem)return Packet.parse({...base,state:"needs_input",sourceState:"missing_context",candidates:[],
  steps:["Clarify the exact audience and problem in the project before starting another mission."]});
 const candidates:PacketType["candidates"]=[],seen=new Set<string>();
 const add=(id:string,kind:"tracker"|"saved_lead",rawName:unknown,sourceUrl:string,evidence:string)=>{
  const name=text(rawName,120),k=canonical(sourceUrl);
  if(!name||seen.has(k)||candidates.length>=5)return;
  seen.add(k);
  candidates.push({id,source:kind,name,sourceUrl,evidence:text(evidence,400),
   draft:`Hello ${name}, I’m trying to understand how ${audience} deals with this problem. Would you be open to a short conversation about the last time it came up and what you tried? No commitment needed.`});
 };
 // Exact scope is checked again even when the database adapter supplied filters.
 for(const r of source.tracker){
  if(!inScope(r,claim)||r.status!=="to_contact")continue;
  const u=url(r.link);if(u)add(r.id,"tracker",r.name,u,"Founder-saved source: "+(text(r.where_found,300)||"Saved link; relevance and contact method require review."));
 }
 for(const r of source.leads){
  if(!inScope(r,claim)||r.status!=="saved"||!r.payload||typeof r.payload!=="object")continue;
  const p=r.payload as Record<string,unknown>;
  // Use only prior validated direct, ready leads backed by an opened page/map.
  if(p.role!=="direct"||p.tier!=="ready"||!["page","map"].includes(String(p.source)))continue;
  const u=url(r.lead_url),purl=url(p.url),evidence=text(p.evidence,400);
  if(u&&purl&&canonical(u)===canonical(purl)&&evidence.length>=25)add(r.id,"saved_lead",r.lead_name,u,evidence);
 }
 return Packet.parse({...base,state:candidates.length?"ready_for_review":"needs_input",
  sourceState:source.truncated?"bounded_sample":"loaded",candidates,
  steps:candidates.length?["Review each saved source and its fit to the actual audience.","Confirm one appropriate contact method for the selected channel.",
    "Choose one draft to use yourself, if appropriate.","Record actual replies or conversations in the existing tracker. A draft is not a sent message or a customer."]:
   [source.truncated?"No suitable candidate in the bounded saved sample. Review more saved sources yourself.":"No suitable sourced candidate in the saved project records.",
    "Add a relevant person or business with a source link to the tracker, or explicitly run the existing Find Customers tool yourself.","Start another mission only after reviewing this packet."]});
}
