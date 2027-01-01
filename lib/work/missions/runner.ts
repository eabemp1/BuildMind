import type { SupabaseClient } from "@supabase/supabase-js";
import { Claim, UUID, type Claim as ClaimType } from "./contract";
import { planFirstCustomers, type LeadRow, type TrackerRow } from "./planner";

const MAX_SOURCE_ROWS=50;
export type TickResult="idle"|"saved"|"replayed"|"stale"|"scope_changed"|"unavailable";
type Scoped={id:string;user_id:string;project_id:string;status:string};
function validSource<T extends Scoped>(r:{data:unknown;count:number|null;error:unknown},claim:ClaimType,status:string):{rows:T[];truncated:boolean}|null{
 if(r.error||!Array.isArray(r.data)||!Number.isInteger(r.count)||r.count===null||r.count<r.data.length||
   r.data.length!==Math.min(r.count,MAX_SOURCE_ROWS))return null;
 const rows=r.data as T[];
 if(rows.some(row=>!row||!UUID.safeParse(row.id).success||row.user_id!==claim.user_id||row.project_id!==claim.project_id||row.status!==status)
   ||new Set(rows.map(row=>row.id)).size!==rows.length)return null;
 return {rows,truncated:r.count>MAX_SOURCE_ROWS};
}
/** Exactly one deterministic lease per authorized tick. If any read fails, retain
 * the lease for bounded reclaim rather than falsely reporting an empty project.
 * No provider, Work library mutation, tracker mutation, or notification. */
export async function runMissionTick(db:SupabaseClient,users:string[]):Promise<TickResult>{
 if(users.length<1||users.length>10||users.some(u=>!UUID.safeParse(u).success)||new Set(users).size!==users.length)return "unavailable";
 try{
  const claimed=await db.rpc("claim_work_mission",{p_users:users});
  if(claimed.error)return "unavailable";
  if(claimed.data===null)return "idle";
  const parsed=Claim.safeParse(claimed.data);if(!parsed.success)return "unavailable";
  const c=parsed.data;
  if(!users.includes(c.user_id)||Date.parse(c.lease_until)<=Date.now()||Date.parse(c.expires_at)<=Date.now())return "unavailable";
  const [tracker,leads]=await Promise.all([
   db.from("conversation_people").select("id,user_id,project_id,name,link,where_found,status",{count:"exact"})
    .eq("user_id",c.user_id).eq("project_id",c.project_id).eq("status","to_contact").order("updated_at",{ascending:false}).order("id").limit(MAX_SOURCE_ROWS),
   db.from("lead_results").select("id,user_id,project_id,lead_name,lead_url,payload,status",{count:"exact"})
    .eq("user_id",c.user_id).eq("project_id",c.project_id).eq("status","saved").order("updated_at",{ascending:false}).order("id").limit(MAX_SOURCE_ROWS)
  ]);
  const t=validSource<TrackerRow>(tracker,c,"to_contact"),l=validSource<LeadRow>(leads,c,"saved");
  if(!t||!l)return "unavailable";
  const packet=planFirstCustomers(c,{tracker:t.rows,leads:l.rows,truncated:t.truncated||l.truncated});
  const finished=await db.rpc("finish_work_mission",{p_user:c.user_id,p_project:c.project_id,p_id:c.id,p_revision:c.revision,
   p_lease:c.lease_token,p_state:packet.state,p_artifact:packet});
  if(finished.error||!["saved","replayed","stale","scope_changed"].includes(String(finished.data)))return "unavailable";
  return finished.data as TickResult;
 }catch{return "unavailable";}
}
