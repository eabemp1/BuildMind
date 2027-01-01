/** Owner-bound vision, 90-day goal and explicitly reported progress. */
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { STAGE_ORDER, normalizeStage } from "@/lib/stages";

export const dynamic="force-dynamic";
const DAY=86_400_000;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const json=(body:object,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"no-store"}});
const fields="project_id,user_id,vision,goal_label,goal_target,goal_current,ends_at,updated_at";
function missingCreatedAt(error:{code?:string;message?:string}|null):boolean{
  return error!==null&&["42703","PGRST204"].includes(error.code??"")&&/\bcreated_at\b/i.test(error.message??"");
}
function goalStart(g:Record<string,unknown>):number{
  // The production table predates the migration: it stores started_at rather
  // than created_at. Preserve the recorded timestamp; never synthesize an age.
  const timestamp=Object.hasOwn(g,"created_at")?g.created_at:g.started_at;
  return typeof timestamp==="string"?Date.parse(timestamp):NaN;
}
const revision=(x:unknown)=>typeof x==="string"&&x.length<=50&&Number.isFinite(Date.parse(x))&&/^\d{4}-\d{2}-\d{2}T/.test(x);

async function owner(projectId:unknown){
  const supabase=await createClient();
  const {data:{user},error}=await supabase.auth.getUser();
  if(error||!user)return {error:json({ok:false},401)} as const;
  if(typeof projectId!=="string"||!UUID.test(projectId))return {error:json({ok:false,error:"A valid project ID is required."},400)} as const;
  const id=projectId.toLowerCase(),admin=createAdminClient();
  const q=await admin.from("projects").select("id,user_id,startup_stage").eq("id",id).eq("user_id",user.id).maybeSingle();
  if(q.error)return {error:json({ok:false,error:"Could not verify the project."},503)} as const;
  if(!q.data||q.data.id!==id||q.data.user_id!==user.id)return {error:json({ok:false,error:"Project not found."},404)} as const;
  return {admin,userId:user.id,projectId:id,stage:normalizeStage(q.data.startup_stage)} as const;
}
function shape(g:Record<string,unknown>|null,projectId:string,ownerId:string,now=Date.now()){
  if(!g)return null;
  if(g.project_id!==projectId||g.user_id!==ownerId||typeof g.goal_label!=="string"||
    typeof g.goal_target!=="number"||!Number.isSafeInteger(g.goal_target)||g.goal_target<1||g.goal_target>9999||
    typeof g.goal_current!=="number"||!Number.isSafeInteger(g.goal_current)||g.goal_current<0||g.goal_current>9999||
    !revision(g.updated_at)||!Number.isFinite(Date.parse(String(g.ends_at))))throw Error("Invalid goal state");
  const started=goalStart(g);
  if(!Number.isFinite(started))throw Error("Invalid goal start");
  return {
    vision:typeof g.vision==="string"?g.vision:"",label:g.goal_label,target:g.goal_target,current:g.goal_current,
    daysLeft:Math.max(0,Math.ceil((Date.parse(String(g.ends_at))-now)/DAY)),
    daysIn:Math.max(0,Math.floor((now-started)/DAY)),
    revision:g.updated_at as string,
  };
}
export async function GET(req:Request){
  try{
    const o=await owner(new URL(req.url).searchParams.get("project_id"));
    if("error" in o)return o.error;
    const read=(column:"created_at"|"started_at")=>o.admin.from("project_goals").select(fields+","+column).eq("project_id",o.projectId).eq("user_id",o.userId).maybeSingle();
    let q=await read("created_at");
    if(missingCreatedAt(q.error))q=await read("started_at");
    if(q.error)return json({ok:false,error:"Could not check the goal."},503);
    return json({ok:true,projectId:o.projectId,setup:false,goal:shape(q.data as unknown as Record<string,unknown>|null,o.projectId,o.userId),stage:o.stage,stages:STAGE_ORDER});
  }catch{return json({ok:false,error:"Goal information is temporarily unavailable."},503);}
}
async function mutate(req:Request,method:"set"|"delta"){
  try{
    const b=await req.json().catch(()=>null),o=await owner(b?.project_id);
    if("error" in o)return o.error;
    if(!(b?.expected_revision===null||revision(b?.expected_revision))||(method==="delta"&&b?.expected_revision===null))
      return json({ok:false,error:"Refresh the goal before changing it."},400);
    const label=typeof b?.label==="string"?b.label.trim():"";
    const vision=typeof b?.vision==="string"?b.vision.trim():"";
    if(method==="set"&&(label.length<3||label.length>60||vision.length>200||!Number.isSafeInteger(b?.target)||b.target<1||b.target>9999))
      return json({ok:false,error:"Add a short goal and a number between 1 and 9999."},400);
    if(method==="delta"&&b?.delta!==1&&b?.delta!==-1)return json({ok:false,error:"Choose +1 or −1."},400);
    const q=await o.admin.rpc("mutate_owned_project_goal",{
      p_owner:o.userId,p_project:o.projectId,p_expected_revision:b.expected_revision,p_mode:method,
      p_vision:method==="set"?vision:null,p_label:method==="set"?label:null,p_target:method==="set"?b.target:null,p_delta:method==="delta"?b.delta:null,
    });
    if(q.error||!q.data)return json({ok:false,error:"Could not confirm the goal change. Refresh before retrying."},503);
    if(q.data.status==="not_found")return json({ok:false,error:"Project or goal not found."},404);
    if(q.data.status==="stale"||q.data.status==="conflict")return json({ok:false,error:"The goal changed. Refresh before reporting another change."},409);
    if(q.data.status!=="saved"&&q.data.status!=="unchanged")return json({ok:false,error:"Could not confirm the goal change."},503);
    const goal=shape(q.data.data,o.projectId,o.userId);
    if(!goal)return json({ok:false,error:"Could not verify the saved goal."},503);
    return json({ok:true,projectId:o.projectId,goal});
  }catch{return json({ok:false,error:"Could not confirm the goal change. Refresh before retrying."},503);}
}
export const PUT=(req:Request)=>mutate(req,"set");
export const PATCH=(req:Request)=>mutate(req,"delta");
