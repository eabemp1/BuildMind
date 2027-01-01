import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { pilotUsers, workerAuthorized, workerEnabled } from "@/lib/work/missions/policy";
import { runMissionTick } from "@/lib/work/missions/runner";

export const runtime="nodejs";
export const dynamic="force-dynamic";
export const maxDuration=30;
const json=(body:object,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
// Not registered in any scheduler. Explicit isolated test invocation only.
export async function POST(request:Request){
 if(!workerEnabled())return json({ok:false},404);
 if(!workerAuthorized(request))return json({ok:false},401);
 try{
  const result=await runMissionTick(createAdminClient(),pilotUsers());
  return json({ok:result!=="unavailable",result},result==="unavailable"?503:200);
 }catch{return json({ok:false},503);}
}
