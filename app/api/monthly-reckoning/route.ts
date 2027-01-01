import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { findStaleGoal, monthStart, type MilestoneActivityInput } from "@/lib/monthlyReckoning";
import { dbUtcTimestamp } from "@/lib/dbUtcTimestamp";
import { normalizeStage, type StartupStage } from "@/lib/stages";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STALE_DAYS_THRESHOLD=21;
const json=(body:object,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"no-store"}});
type M={id:string;title:string;stage:string|null;status:string;is_completed:boolean|null;created_at:string;updated_at:string;started_at:string|null};
const isActive=(m:M,stage:StartupStage)=>!m.is_completed&&["pending","in_progress"].includes(m.status)&&
  (m.stage?.trim()||m.title?.trim()||"").toLowerCase()===stage.toLowerCase();

async function owner(projectId:unknown) {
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
const existingRow=(o:{admin:ReturnType<typeof createAdminClient>;userId:string;projectId:string},month:string)=>o.admin
  .from("monthly_reckonings").select("*").eq("project_id",o.projectId).eq("user_id",o.userId).eq("month_start",month).maybeSingle();
const milestoneColumns="id,title,stage,status,is_completed,created_at,updated_at,started_at";
type ReviewRow={id:string;user_id:string;project_id:string;milestone_id:string|null;status:string;created_at:string|null};
async function verifiedPending(o:{admin:ReturnType<typeof createAdminClient>;userId:string;projectId:string;stage:StartupStage},row:ReviewRow){
  if(!row||row.user_id!==o.userId||row.project_id!==o.projectId)return json({ok:false,error:"Could not verify the review."},503);
  if(row.status!=="pending")return json({ok:true,data:row});
  if(!row.milestone_id||!UUID.test(row.milestone_id))return json({ok:true,data:null});
  const m=await o.admin.from("milestones").select(milestoneColumns).eq("id",row.milestone_id)
    .eq("project_id",o.projectId).eq("user_id",o.userId).maybeSingle();
  if(m.error)return json({ok:false,error:"Could not check the goal."},503);
  const detected=dbUtcTimestamp(row.created_at);
  if(!m.data||!isActive(m.data,o.stage)||!detected)return json({ok:true,data:null});
  const changed=dbUtcTimestamp(m.data.updated_at);
  if(!changed||Date.parse(changed)>Date.parse(detected))return json({ok:true,data:null});
  const t=await o.admin.from("tasks").select("completed_at,updated_at",{count:"exact"})
    .eq("milestone_id",m.data.id).eq("user_id",o.userId).eq("is_completed",true).limit(1000);
  if(t.error||!t.data||t.count!==t.data.length)return json({ok:false,error:"Could not verify goal activity."},503);
  if(t.data.some(x=>{const time=dbUtcTimestamp(x.completed_at??x.updated_at);return !time||Date.parse(time)>Date.parse(detected);}))return json({ok:true,data:null});
  return json({ok:true,data:row});
}

export async function GET(req:Request){
  try{
    const o=await owner(new URL(req.url).searchParams.get("project_id"));
    if("error" in o)return o.error;
    const month=monthStart(new Date());
    const existing=await existingRow(o,month);
    if(existing.error)return json({ok:false,error:"Could not check this month's review."},503);
    if(existing.data)return verifiedPending(o,existing.data);
    const q=await o.admin.from("milestones").select(milestoneColumns,{count:"exact"}).eq("project_id",o.projectId)
      .eq("user_id",o.userId).in("status",["pending","in_progress"]).limit(100);
    if(q.error||!q.data||q.count!==q.data.length)return json({ok:false,error:"Could not check the roadmap."},503);
    // Inactive historical/future placeholders must never generate a false stale-goal alert.
    const milestones=(q.data as M[]).filter(m=>isActive(m,o.stage));
    if(!milestones.length)return json({ok:true,data:null});
    const tasks=await o.admin.from("tasks").select("milestone_id,completed_at,updated_at",{count:"exact"})
      .in("milestone_id",milestones.map(m=>m.id)).eq("user_id",o.userId).eq("is_completed",true).limit(1000);
    if(tasks.error||!tasks.data||tasks.count!==tasks.data.length)return json({ok:false,error:"Could not verify goal activity."},503);
    const recent=new Map<string,string>();
    for(const t of tasks.data){
      const at=dbUtcTimestamp(t.completed_at??t.updated_at),mid=t.milestone_id;
      if(!mid||!at)return json({ok:false,error:"Could not verify goal activity."},503);
      const last=recent.get(mid);
      if(!last||new Date(at)>new Date(last))recent.set(mid,at);
    }
    const inputs:MilestoneActivityInput[]=milestones.filter(m=>m.started_at||m.status==="in_progress"||recent.has(m.id)).map(m=>({
      id:m.id,title:m.title,status:m.status,createdAt:dbUtcTimestamp(m.started_at??m.created_at)??"",updatedAt:dbUtcTimestamp(m.updated_at)??"",
      lastTaskCompletedAt:recent.get(m.id)??null,
    }));
    const stale=findStaleGoal(inputs,new Date(),STALE_DAYS_THRESHOLD);
    if(!stale)return json({ok:true,data:null});
    // Revalidate the candidate under the same project lock as a decision;
    // a project or evidence change during this read cannot create a stale prompt.
    const created=await o.admin.rpc("create_owned_monthly_reckoning",{
      p_owner:o.userId,p_project:o.projectId,p_milestone:stale.id,p_month:month,
    });
    if(created.error||!created.data)return json({ok:false,error:"Could not save the review."},503);
    if(created.data.status==="stale")return json({ok:true,data:null});
    if(created.data.status!=="created"&&created.data.status!=="existing")
      return json({ok:false,error:"Could not verify the review."},503);
    if(created.data.data?.user_id!==o.userId||created.data.data?.project_id!==o.projectId)
      return json({ok:false,error:"Could not verify the review."},503);
    return created.data.status==="existing"?verifiedPending(o,created.data.data):json({ok:true,data:created.data.data});

  }catch{return json({ok:false,error:"Monthly review is temporarily unavailable."},503);}
}

export async function POST(req:Request){
  try{
    const body=await req.json().catch(()=>null);
    const o=await owner(body?.project_id);
    if("error" in o)return o.error;
    if(typeof body?.reckoning_id!=="string"||!UUID.test(body.reckoning_id)||(body.action!=="revive"&&body.action!=="kill"))
      return json({ok:false,error:"Choose an action for the review you are viewing."},400);
    // Only the exact reviewed row may resolve. The database changes the
    // milestone and ledger together, or neither, even on a concurrent retry.
    const q=await o.admin.rpc("resolve_owned_monthly_reckoning",{
      p_owner:o.userId,p_project:o.projectId,p_reckoning:body.reckoning_id.toLowerCase(),
      p_month:monthStart(new Date()),p_action:body.action,
    });
    if(q.error||!q.data)return json({ok:false,error:"Could not save your decision."},503);
    if(q.data.status==="not_found")return json({ok:false,error:"Review not found."},404);
    if(q.data.status==="stale"||q.data.status==="resolved_other")return json({ok:false,error:"This goal or review changed. Reopen Today before deciding again."},409);
    if((q.data.status!=="resolved"&&q.data.status!=="replayed")||q.data.data?.id!==body.reckoning_id.toLowerCase()
       ||q.data.data?.project_id!==o.projectId||q.data.data?.user_id!==o.userId
       ||q.data.data?.status!==(body.action==="kill"?"killed":"revived"))return json({ok:false,error:"Could not confirm your decision."},503);
    return json({ok:true,data:q.data.data});
  }catch{return json({ok:false,error:"Monthly review is temporarily unavailable."},503);}
}
