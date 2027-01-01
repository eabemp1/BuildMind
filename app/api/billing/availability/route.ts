import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { checkoutAvailability } from "@/lib/billing/checkoutAvailabilityServer";

export const runtime="nodejs";
export const dynamic="force-dynamic";
const json=(body:object,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
/** Authentication only. Do not use billing/status (it can bootstrap trials),
 * checkout, provider methods, or any subscription/receipt mutation here. */
export async function GET(request:Request){
 try{
  const supabase=await createClient(),{data,error}=await supabase.auth.getUser();
  if(error||!data.user)return json({ok:false},401);
  return json({ok:true,...checkoutAvailability(request,data.user)});
 }catch{return json({ok:false},503);}
}
