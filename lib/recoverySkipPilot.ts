import { contactFunnelReport, effectiveEvents, type ExperimentEvent } from "@/lib/experiments";
export const SKIP_REASONS=["time","confidence","contacts","bad_suggestion"] as const;
export type SkipReason=(typeof SKIP_REASONS)[number];
export type PilotArm="offer"|"holdout";
export const PILOT_REASON_LABEL:Record<SkipReason,string>={time:"Not enough time",confidence:"Not sure how to start",contacts:"Missing contacts or access",bad_suggestion:"This task is not a good fit"};
export const PILOT_FALLBACK:Record<SkipReason,string>={
 time:"Spend five minutes on one concrete part of this task. Write down the small result you can finish.",
 confidence:"Write one question about what is unclear, then take the smallest feasible first step.",
 contacts:"Write the criteria for one suitable contact or resource. You choose whether to approach anyone.",
 bad_suggestion:"Write one smaller action that serves your project goal, or dismiss this offer.",
};
export type EvidenceWindow="pending"|"withdrawn"|"unknown"|"evidence"|"no_evidence";
export const PILOT_WINDOW_MS=7*86400000;
const explicitKinds=new Set(["sent","replied","booked","interview_completed","conversation","declined","pilot_agreed","would_pay","paid","refunded","delivered","no_reply"]);
/** Same explicit contact-evidence source in both arms. No generated task titles, assumptions,
 * drafts, self-reported pilot skips, or model content qualify. Payments remain founder reports. */
export function measurePilotEvidence(input:{assignedAt:string|null;withdrawnAt:string|null;events:ExperimentEvent[][]|null;now:number}):EvidenceWindow{
 if(input.withdrawnAt)return "withdrawn";
 if(!input.assignedAt)return "pending";
 const start=Date.parse(input.assignedAt),end=start+PILOT_WINDOW_MS;
 if(!Number.isFinite(start)||!Number.isFinite(input.now))return "unknown";
 if(input.now<end)return "pending";
 if(!input.events)return "unknown";
 // Verify every full correction history before treating absence as zero.
 if(input.events.some(e=>!contactFunnelReport(e,input.now)))return "unknown";
 return input.events.some(rows=>effectiveEvents(rows).some(e=>explicitKinds.has(e.kind)&&Date.parse(e.created_at)>=start&&Date.parse(e.created_at)<end))
  ?"evidence":"no_evidence";
}
export function summarizePilot(rows:readonly {arm:PilotArm;window:EvidenceWindow;dismissed:boolean}[]){
 return (["offer","holdout"] as const).map(arm=>{
  const assigned=rows.filter(r=>r.arm===arm),evidence=assigned.filter(r=>r.window==="evidence").length,
   none=assigned.filter(r=>r.window==="no_evidence").length,unknown=assigned.filter(r=>r.window==="unknown").length;
  return {arm,assigned:assigned.length,maturedKnown:evidence+none,maturedUnknown:unknown,
    evidence,withdrawn:assigned.filter(r=>r.window==="withdrawn").length,pending:assigned.filter(r=>r.window==="pending").length,
    dismissed:assigned.filter(r=>r.dismissed).length,knownEvidenceRate:evidence+none?evidence/(evidence+none):null};
 });
}
