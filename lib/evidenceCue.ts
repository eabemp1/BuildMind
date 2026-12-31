import { cleanId, contactFunnelReport, effectiveEvents, type ExperimentEvent } from "@/lib/experiments";
import { shouldSendNudge } from "@/lib/nudgeBackoff";

export const EVIDENCE_CUE_PREF = "in_app_evidence_cue";
export const CUE_WINDOW_MS = 72 * 3600000;
export const CUE_COOLDOWN_MS = 48 * 3600000;
export const cueStateKey = (projectId:string) => "evidence_cue_v1:"+projectId;
export type EvidenceCue={evidenceId:string;experimentId:string;recordedAt:string};
export type CueState={version:1;lastDismissedAt:string;dismissed:string[]};
type ScopedEvent=ExperimentEvent&{experiment_id:string};
type ExperimentRow={id:string;project_id:string;status:string;decision:unknown};
const time=(v:unknown)=>typeof v==="string"?Date.parse(v):NaN;
export const validDay=(v:unknown):v is string=>typeof v==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(time(v))&&new Date(time(v)).toISOString().slice(0,10)===v;
export function quietAllowsCue(quiet:unknown,inactive:unknown,utcDay:string,localDay:string):boolean{
  return Array.isArray(quiet)&&quiet.every(validDay)&&validDay(utcDay)&&validDay(localDay)&&
    !quiet.includes(utcDay)&&!quiet.includes(localDay)&&typeof inactive==="number"&&Number.isInteger(inactive)&&inactive>=0&&shouldSendNudge(inactive);
}
export function readCueState(value:unknown,now:number):CueState|null{
  if(!value||typeof value!=="object")return null;
  const v=value as CueState;
  if(v.version!==1||!Number.isFinite(time(v.lastDismissedAt))||time(v.lastDismissedAt)>now||
    !Array.isArray(v.dismissed)||v.dismissed.length<1||v.dismissed.length>8||
    v.dismissed.some(id=>!cleanId(id))||new Set(v.dismissed).size!==v.dismissed.length)return null;
  return v;
}
/** Only the newest explicit live event can prompt. A later correction,
 * retraction, unrelated result or ambiguous tie retires an older cue.
 * This is not a claim about customer interest, revenue or independent proof. */
export function latestEvidenceCue(projectId:string,experiments:ExperimentRow[],events:ScopedEvent[],now:number):EvidenceCue|null{
  if(!Number.isFinite(now)||experiments.length>20||events.length>1000||
    experiments.some(e=>!cleanId(e.id)||e.project_id!==projectId||!["running","decided","archived"].includes(e.status))||
    new Set(experiments.map(e=>e.id)).size!==experiments.length||
    events.some(e=>!cleanId(e.id)||!experiments.some(x=>x.id===e.experiment_id))||
    new Set(events.map(e=>e.id)).size!==events.length)return null;
  const effective=new Set<string>();
  for(const e of experiments){
    const rows=events.filter(row=>row.experiment_id===e.id);
    if(!contactFunnelReport(rows,now))return null;
    effectiveEvents(rows).forEach(row=>effective.add(row.id!));
  }
  const live=events.filter(e=>e.synthetic===false);
  if(!live.length)return null;
  const latest=Math.max(...live.map(e=>time(e.created_at)));
  const newest=live.filter(e=>time(e.created_at)===latest);
  if(newest.length!==1||latest>now||now-latest>CUE_WINDOW_MS)return null;
  const event=newest[0],exp=experiments.find(e=>e.id===event.experiment_id);
  if(event.kind!=="interview_completed"||!effective.has(event.id!)||exp?.status!=="running"||exp.decision!==null)return null;
  return {evidenceId:event.id!,experimentId:event.experiment_id,recordedAt:new Date(latest).toISOString()};
}
/** Rendering is read-only: the same current cue stays visible until explicit
 * dismissal or newer evidence. A dismissal holds ALL new cues for 48h and
 * never allows the dismissed exact record to reappear. */
export function visibleEvidenceCue(candidate:EvidenceCue|null,state:CueState|null,now:number):EvidenceCue|null{
  if(!candidate||!Number.isFinite(now))return null;
  if(state&&(state.dismissed.includes(candidate.evidenceId)||now-time(state.lastDismissedAt)<CUE_COOLDOWN_MS))return null;
  return candidate;
}
export function dismissedCueState(state:CueState|null,candidate:EvidenceCue,now:number):CueState{
  return {version:1,lastDismissedAt:new Date(now).toISOString(),dismissed:[...new Set([...(state?.dismissed??[]),candidate.evidenceId])].slice(-8)};
}
