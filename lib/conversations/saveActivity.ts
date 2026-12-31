import type { SupabaseClient } from "@supabase/supabase-js";
import { projectSaysSimulated, TEST_MODE_KEY } from "@/lib/testMode";
import type { PersonStatus } from "@/lib/conversations/track";
type Changes={message?:string|null;status?:PersonStatus;notes?:string|null};
type Result={ok:true;person:Record<string,unknown>;evidenceState:"recorded"|"reviewed"|"unlinked"|"not_applicable";experimentId:string|null;synthetic?:boolean|null}
 |{ok:false;status:404|409|503;error:string};
export async function saveTrackerActivity(admin:SupabaseClient,userId:string,personId:string,changes:Changes,expectedProjectId?:string):Promise<Result> {
 const unavailable=():Result=>({ok:false,status:503,error:"Could not save tracker activity. Please retry."});
 try{
  const person=await admin.from("conversation_people").select("id,project_id").eq("id",personId).eq("user_id",userId).maybeSingle();
  if(person.error)return unavailable();
  if(!person.data)return {ok:false,status:404,error:"Contact not found."};
  const projectId=person.data.project_id??null;
  if(expectedProjectId!==undefined&&projectId!==expectedProjectId)return {ok:false,status:409,error:"Contact project changed. Refresh before saving."};
  let snapshot:unknown=null, mode:unknown=null, synthetic=true;
  if(projectId){
   const [project,test]=await Promise.all([
    admin.from("projects").select("name,description,problem").eq("id",projectId).eq("user_id",userId).maybeSingle(),
    admin.from("user_behavior_state").select("value").eq("user_id",userId).eq("key",TEST_MODE_KEY).maybeSingle(),
   ]);
   if(project.error||test.error||!project.data)return unavailable();
   snapshot=[project.data.name??null,project.data.description??null,project.data.problem??null];
   mode=test.data?.value??null;
   const on=typeof mode==="object"&&mode!==null?(mode as {on?:unknown}).on:undefined;
   synthetic=on!==false||projectSaysSimulated((snapshot as unknown[]).join(" "));
  }
  const r=await admin.rpc("save_tracker_activity",{
   p_user:userId,p_person:personId,p_expected_project:projectId,p_snapshot:snapshot,p_mode:mode,p_synthetic:synthetic,
   p_write_message:Object.prototype.hasOwnProperty.call(changes,"message"),p_message:changes.message??null,p_status:changes.status??null,
   p_write_notes:Object.prototype.hasOwnProperty.call(changes,"notes"),p_notes:changes.notes??null,
  });
  if(r.error?.code==="22023")return {ok:false,status:409,error:"The tracker or experiment changed. Refresh and retry."};
  if(r.error||!r.data?.person||r.data.person.id!==personId||r.data.person.user_id!==userId||
     !["recorded","reviewed","unlinked","not_applicable"].includes(r.data.evidenceState))return unavailable();
  return {ok:true,...r.data};
 }catch{return unavailable();}
}
