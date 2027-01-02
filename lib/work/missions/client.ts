/** Client-side DTO boundary only. No storage, scheduler, provider or worker calls. */
import { z } from "zod";
import { MissionAction,MissionView,UUID } from "./contract";
export type Action=z.infer<typeof MissionAction>;
export type View=z.infer<typeof MissionView>;
export const isOpen=(s:View["state"])=>["queued","running","needs_input","ready_for_review"].includes(s);
function coherent(v:View){const p=v.artifact;if(["ready_for_review","reviewed"].includes(v.state))return !!p&&p.state==="ready_for_review"&&p.candidates.length>0&&p.channel===v.request.channel;if(v.state==="canceled"||v.state==="expired")return !p||p.channel===v.request.channel;return !p||v.state==="needs_input"&&p.channel===v.request.channel&&p.state==="needs_input";}
export function decodeList(value:unknown,projectId:string):View[]|null{
 const parsed=z.object({ok:z.literal(true),missions:z.array(MissionView).max(10)}).safeParse(value);
 if(!parsed.success||!UUID.safeParse(projectId).success)return null;
 const rows=parsed.data.missions;
 if(rows.some(r=>r.project_id!==projectId||!coherent(r))||new Set(rows.map(x=>x.id)).size!==rows.length||rows.filter(x=>isOpen(x.state)).length>1)return null;
 return rows;
}
export function decodeMutation(value:unknown,action:Action):View|null{
 const r=z.object({ok:z.literal(true),result:z.enum(["created","saved","replayed"]),mission:MissionView}).safeParse(value);
 if(!r.success)return null;
 const {mission,result}=r.data;
 if(mission.project_id!==action.projectId||!coherent(mission))return null;
 if(action.action==="start"){
  if(result==="saved"||result==="created"&&mission.state!=="queued"||JSON.stringify(mission.request)!==JSON.stringify(action.request))return null;
 }else{
  if(result==="created"||mission.id!==action.missionId||mission.revision<=action.revision)return null;
  if(action.action==="cancel"&&mission.state!=="canceled"||action.action==="review"&&mission.state!=="reviewed")return null;
 }
 return mission;
}
export function buildStart(projectId:string,operationId:string,audience:string,channel:View["request"]["channel"]):Action|null{
 const a=MissionAction.safeParse({action:"start",projectId,operationId,request:{goal:"first_customers",channel,audience:audience.trim(),testOnly:true,maxSpendMicros:0,consent:true}});
 return a.success&&audience.trim()?a.data:null;
}
export function buildAction(projectId:string,operationId:string,mission:View,action:"cancel"|"review"):Action|null{
 if(mission.project_id!==projectId||action==="cancel"&&!isOpen(mission.state)||action==="review"&&mission.state!=="ready_for_review")return null;
 const a=MissionAction.safeParse({action,projectId,operationId,missionId:mission.id,revision:mission.revision});return a.success?a.data:null;
}
export type Result<T>={ok:true;value:T}|{ok:false;reason:"unavailable"|"conflict"|"scope"};
export interface Transport{fetch:typeof fetch;verify:()=>Promise<boolean>;active:()=>boolean}
async function execute<T>(io:Transport,signal:AbortSignal,path:string,init:RequestInit,decode:(v:unknown)=>T|null):Promise<Result<T>>{
 try{
  if(!io.active()||signal.aborted||!await io.verify()||!io.active()||signal.aborted)return {ok:false,reason:"scope"};
  const r=await io.fetch(path,{...init,cache:"no-store",credentials:"same-origin",signal});
  if(!io.active()||signal.aborted||!await io.verify()||!io.active()||signal.aborted)return {ok:false,reason:"scope"};
  if(!r.ok)return {ok:false,reason:r.status===409?"conflict":r.status===403||r.status===404?"scope":"unavailable"};
  const v=decode(await r.json());
  if(!io.active()||signal.aborted)return {ok:false,reason:"scope"};
  return v===null?{ok:false,reason:"unavailable"}:{ok:true,value:v};
 }catch{return {ok:false,reason:"unavailable"}}
}
export function readMissions(io:Transport,projectId:string,signal:AbortSignal){
 if(!UUID.safeParse(projectId).success)return Promise.resolve({ok:false,reason:"scope"} as const);
 return execute(io,signal,"/api/work/missions?projectId="+encodeURIComponent(projectId),{method:"GET"},v=>decodeList(v,projectId));
}
export function submitMission(io:Transport,action:Action,signal:AbortSignal){
 const parsed=MissionAction.safeParse(action);
 if(!parsed.success)return Promise.resolve({ok:false,reason:"scope"} as const);
 return execute(io,signal,"/api/work/missions",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(parsed.data)},v=>decodeMutation(v,parsed.data));
}
