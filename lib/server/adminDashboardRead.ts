import "server-only";
import type { User } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
export const OWNER_DATA_UNAVAILABLE="Owner dashboard source unavailable or incomplete.";
const SIZE=500,MAX=24;
type Row=Record<string,unknown>;
type Admin=ReturnType<typeof createAdminClient>;
function key(row:Row,keys:string[]){const v=keys.map(k=>row[k]);if(v.some(x=>!(typeof x==="string"&&x.length>0)&&!(typeof x==="number"&&Number.isSafeInteger(x))))throw Error(OWNER_DATA_UNAVAILABLE);return JSON.stringify(v);}
export async function completeAdminRows(admin:Admin,table:string,columns:string,keys:string[],filter?:(q:any)=>any):Promise<Row[]> {
 const out:Row[]=[];const seen=new Set<string>();let total:number|null=null;
 for(let i=0;i<MAX;i++){
  let q:any=admin.from(table).select(columns,{count:"exact"});
  if(filter)q=filter(q);
  for(const k of keys)q=q.order(k,{ascending:true});
  const {data,error,count}=await q.range(out.length,out.length+SIZE-1);
  if(error||!Array.isArray(data)||!Number.isSafeInteger(count)||count<0||count>SIZE*MAX||(total!==null&&count!==total))throw Error(OWNER_DATA_UNAVAILABLE);
  total=count;
  for(const row of data as Row[]){const k=key(row,keys);if(seen.has(k))throw Error(OWNER_DATA_UNAVAILABLE);seen.add(k);out.push(row);}
  if(out.length===total)return out;
  if(!data.length||total===null||out.length>total)throw Error(OWNER_DATA_UNAVAILABLE);
 }
 throw Error(OWNER_DATA_UNAVAILABLE);
}
export async function completeAdminAuthUsers(admin:Admin):Promise<User[]> {
 const out:User[]=[];const seen=new Set<string>();let total:number|null=null;
 for(let page=1;page<=MAX+1;page++){
  const {data,error}=await admin.auth.admin.listUsers({page,perPage:SIZE});
  if(error||!Array.isArray(data?.users))throw Error(OWNER_DATA_UNAVAILABLE);
  const reported=data.total;
  if(typeof reported==="number"&&reported>0){if(!Number.isSafeInteger(reported)||reported>SIZE*MAX||(total!==null&&reported!==total))throw Error(OWNER_DATA_UNAVAILABLE);total=reported;}
  for(const user of data.users){if(!user.id||seen.has(user.id)||!Number.isFinite(Date.parse(user.created_at)))throw Error(OWNER_DATA_UNAVAILABLE);seen.add(user.id);out.push(user);}
  if(out.length>SIZE*MAX||(total!==null&&out.length>total))throw Error(OWNER_DATA_UNAVAILABLE);
  if(total!==null&&out.length===total)return out;
  if(data.users.length===0){if(total!==null&&out.length!==total)throw Error(OWNER_DATA_UNAVAILABLE);return out;}
 }
 throw Error(OWNER_DATA_UNAVAILABLE);
}
export async function optionalAdminRows(fn:()=>Promise<Row[]>):Promise<Row[]|null>{try{return await fn();}catch{return null;}}
