import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { MissionAction, UUID, VIEW_COLUMNS, missionView } from "@/lib/work/missions/contract";
import { allowedMissionOrigin, pilotOwner, pilotUsers } from "@/lib/work/missions/policy";

export const runtime="nodejs";
export const dynamic="force-dynamic";
const json=(body:object,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
async function boundedJson(request:Request):Promise<unknown>{
 const reader=request.body?.getReader();if(!reader)return null;
 const chunks:Uint8Array[]=[];let bytes=0;
 try{
  for(;;){const result=await reader.read();if(result.done)break;bytes+=result.value.byteLength;
   if(bytes>4096){await reader.cancel().catch(()=>{});return null;}chunks.push(result.value);}
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
 }catch{return null;}finally{reader.releaseLock();}
}
async function owner(){
 if(!pilotUsers().length)return null;
 const c=await createClient(),r=await c.auth.getUser();
 return !r.error&&r.data.user?.id&&pilotOwner(r.data.user.id)?r.data.user.id:null;
}
async function ownedProject(db:ReturnType<typeof createAdminClient>,user:string,project:string){
 const r=await db.from("projects").select("id,user_id").eq("id",project).eq("user_id",user).maybeSingle();
 return r.error?"unavailable":r.data?.id===project&&r.data.user_id===user?"owned":"not_found";
}
export async function GET(request:Request){
 try{
  const user=await owner();if(!user)return json({ok:false},404);
  const q=new URL(request.url).searchParams,project=q.get("projectId"),id=q.get("missionId");
  if(!UUID.safeParse(project).success||(id!==null&&!UUID.safeParse(id).success))return json({ok:false,error:"Invalid scope"},400);
  const db=createAdminClient(),scope=await ownedProject(db,user,project!);
  if(scope!=="owned")return json({ok:false},scope==="not_found"?404:503);
  let query=db.from("work_missions").select(VIEW_COLUMNS).eq("user_id",user).eq("project_id",project!);
  if(id)query=query.eq("id",id);
  const r=await query.order("created_at",{ascending:false}).limit(id?1:10);
  if(r.error||!Array.isArray(r.data))return json({ok:false},503);
  if(id&&!r.data.length)return json({ok:false},404);
  const missions=r.data.map(missionView);
  if(missions.some(x=>!x||x.project_id!==project||(id&&x.id!==id)))return json({ok:false},503);
  return json({ok:true,missions}); // GET never generates or claims work.
 }catch{return json({ok:false},503);}
}
export async function POST(request:Request){
 try{
  if(!pilotUsers().length)return json({ok:false},404);
  if(!allowedMissionOrigin(request)||!request.headers.get("content-type")?.startsWith("application/json"))return json({ok:false},403);
  const user=await owner();if(!user)return json({ok:false},404);
  const body=MissionAction.safeParse(await boundedJson(request));
  if(!body.success)return json({ok:false,error:"Invalid test mission request"},400);
  const a=body.data,db=createAdminClient(),scope=await ownedProject(db,user,a.projectId);
  if(scope!=="owned")return json({ok:false},scope==="not_found"?404:503);
  const r=a.action==="start"?await db.rpc("start_work_mission",{p_user:user,p_project:a.projectId,p_operation:a.operationId,p_request:a.request})
   :await db.rpc("act_work_mission",{p_user:user,p_project:a.projectId,p_id:a.missionId,p_revision:a.revision,p_operation:a.operationId,p_action:a.action});
  if(r.error||!r.data||typeof r.data!=="object")return json({ok:false},503);
  const result=r.data.result;
  if(result==="not_found")return json({ok:false},404);
  if(result==="invalid")return json({ok:false,error:"Invalid mission request"},400);
  if(result==="scope_unavailable")return json({ok:false,error:"Explicit synthetic test mode and project required"},409);
  if(result==="conflict")return json({ok:false,error:"Mission changed or another mission is open; reload"},409);
  if(!["created","saved","replayed"].includes(result))return json({ok:false},503);
  const mission=missionView(r.data.mission);
  if(!mission||mission.project_id!==a.projectId||(a.action!=="start"&&mission.id!==a.missionId))return json({ok:false},503);
  return json({ok:true,result,mission},result==="created"?201:200);
 }catch{return json({ok:false},503);}
}
