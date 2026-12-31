import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { getRouteUser } from "@/app/api/ai/_planCheck";
import { hasAdminEnv } from "@/app/api/ai/_utils";
import { createAdminClient } from "@/lib/supabase/admin";
import { InterviewSave, interviewStarterPayload, interviewStarterIdentity } from "@/lib/work/interviewStarter";
import { canonicalSurveyPayload } from "@/lib/work/surveyEvidence";
import { documentReservation,reserveDocument,finishDocument,releaseDocument } from "@/lib/work/documentReservation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = {"Cache-Control":"private, no-store"};
const fail=(status:number,error:string)=>NextResponse.json({ok:false,error},{status,headers});
/** Custom UUIDv8: exact normalized intent and template version. Existing PK
 * provides race-safe idempotency without new table, counter or provider. */
function starterId(owner:string,project:string,brief:{audience:string;learn:string}){
  const buf=createHash("sha256").update(interviewStarterIdentity(owner,project,brief)).digest().subarray(0,16);
  buf[6]=(buf[6]&15)|128;buf[8]=(buf[8]&63)|128;
  const h=buf.toString("hex");return [h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20)].join("-");
}
async function smallBody(request:Request){
  if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get("Content-Type")??"")||!request.body)return null;
  const reader=request.body.getReader();let total=0,text="";const dec=new TextDecoder("utf-8",{fatal:true});
  try{while(true){const p=await reader.read();if(p.done)return JSON.parse(text+dec.decode());total+=p.value.byteLength;if(total>2048){await reader.cancel().catch(()=>{});return null;}text+=dec.decode(p.value,{stream:true});}}catch{return null;}finally{reader.releaseLock();}
}
export async function POST(request:Request){
  if(process.env.WORK_INTERVIEW_STARTER_SAVE!=="1")return fail(404,"Saving interview guides is not enabled. Your private guide is still usable.");
  const input=InterviewSave.safeParse(await smallBody(request));
  if(!input.success)return fail(400,"Choose a project and enter who you want to talk to and what you need to learn.");
  const {projectId,audience,learn}=input.data,brief={audience,learn};
  try{
    const user=await getRouteUser();
    if(!user)return fail(401,"Sign in to save this guide.");
    if(!hasAdminEnv())return fail(503,"Saving is unavailable. Your private guide is still usable.");
    const db=createAdminClient();
    const p=await db.from("projects").select("id").eq("id",projectId).eq("user_id",user.userId).maybeSingle();
    if(p.error)return fail(503,"Could not verify this project.");
    if(!p.data)return fail(404,"Project not found.");
    const id=starterId(user.userId,projectId,brief),payload=interviewStarterPayload(brief);
    const read=()=>db.from("work_items").select("*").eq("id",id).eq("user_id",user.userId).eq("project_id",projectId).eq("kind","survey").maybeSingle();
    const matches=(item:any)=>item?.id===id && item.user_id===user.userId && item.project_id===projectId && item.kind==="survey"
      && canonicalSurveyPayload(item.inputs)===canonicalSurveyPayload(brief) && canonicalSurveyPayload(item.payload)===canonicalSurveyPayload(payload);
    const existing=await read();
    if(existing.error)return fail(503,"Could not check the saved guide.");
    if(existing.data)return matches(existing.data)?NextResponse.json({ok:true,created:false,item:existing.data},{headers}):fail(409,"The saved guide has changed. Open it in your Library instead.");
    const reservation=documentReservation(user.userId,projectId,"survey",id);
    const reserved=await reserveDocument(db,reservation,user.plan);
    if(reserved==="existing"){
      const replay=await read();
      if(!replay.error&&matches(replay.data))return NextResponse.json({ok:true,created:false,item:replay.data},{headers});
      return fail(409,"Could not safely reuse the saved guide. Open your Library.");
    }
    if(reserved==="limit")return fail(402,"Your saved document allowance is used. You can still run the interview here and copy or download your notes.");
    if(reserved==="busy")return fail(409,"This exact guide is being saved. Try again to reuse it.");
    if(reserved!=="reserved")return fail(503,"Saving is unavailable. Your guide is still usable.");
    try{
      const finished=await finishDocument(db,reservation,payload.title,brief,payload);
      if((finished.status==="saved"||finished.status==="replayed")&&matches(finished.item))return NextResponse.json({ok:true,created:finished.status==="saved",item:finished.item},{status:finished.status==="saved"?201:200,headers});
      return fail(503,"Save not confirmed. The guide remains usable; try again.");
    }finally{await releaseDocument(db,reservation);}

  }catch{return fail(503,"Saving is unavailable. Your guide is still usable.");}
}
