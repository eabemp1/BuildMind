import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
export type DocumentReservation={owner:string;project:string;kind:string;item:string;token:string};
export function documentReservation(owner:string,project:string,kind:string,item:string=randomUUID()):DocumentReservation{
 return {owner,project,kind,item,token:randomUUID()};
}
const args=(r:DocumentReservation)=>({p_user:r.owner,p_project:r.project,p_kind:r.kind,p_item:r.item,p_token:r.token});
export async function reserveDocument(db:SupabaseClient,r:DocumentReservation,plan:string){
 const result=await db.rpc("reserve_work_document",{...args(r),p_builder:plan==="builder"});
 return result.error?"unavailable":String(result.data);
}
export async function finishDocument(db:SupabaseClient,r:DocumentReservation,title:string,inputs:unknown,payload:unknown){
 const result=await db.rpc("finish_work_document",{...args(r),p_title:title,p_inputs:inputs,p_payload:payload});
 return result.error?{status:"unavailable"}:result.data as {status:string;item?:any};
}
export async function releaseDocument(db:SupabaseClient,r:DocumentReservation){
 try{await db.rpc("release_work_document",{p_user:r.owner,p_token:r.token});}catch{/* receipt expires safely */}
}
