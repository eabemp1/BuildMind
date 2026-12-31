/** Read-only admin aggregation. No editable metadata, guessed revenue or silent truncation. */
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isAdminUser } from "@/lib/server/adminAuth";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { effectiveStreak } from "@/lib/streak";
import { completeAdminAuthUsers,completeAdminRows,optionalAdminRows,OWNER_DATA_UNAVAILABLE } from "@/lib/server/adminDashboardRead";
import { recordedActivity,recordedRevenue,verifiedMomoPayers,recordedQuality,countQuota,utcDay } from "@/lib/ownerDashboardMetrics";
import { excludeConfigFromEnv,isQaAccount } from "@/lib/funnel/exclude";
export const dynamic="force-dynamic";
export const runtime="nodejs";
const json=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{"Cache-Control":"private, no-store"}});
type Row=Record<string,unknown>;
const DAY=86400000;
const str=(v:unknown)=>typeof v==="string"?v:null;
const date=(v:unknown,now:number)=>typeof v==="string"&&Number.isFinite(Date.parse(v))&&Date.parse(v)<=now?new Date(v).toISOString():null;
const byOwner=(rows:Row[])=>{const map=new Map<string,Row>();for(const row of rows){if(typeof row.user_id!=="string"||map.has(row.user_id))throw Error(OWNER_DATA_UNAVAILABLE);map.set(row.user_id,row);}return map;};
export async function GET(){
 try{
  const cookieStore=await cookies();
  const supabase=createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,{cookies:{getAll:()=>cookieStore.getAll()}});
  const {data:{user},error}=await supabase.auth.getUser();
  if(error||!user)return json({error:"Unauthorized"},401);
  if(!(await isAdminUser(user.id)))return json({error:"Admin access required."},403);
  const admin=createAdminClient(),now=Date.now(),month=utcDay(now).slice(0,7),since=new Date(now-36*DAY).toISOString();
  const read=(table:string,columns:string,keys:string[],filter?:(q:any)=>any)=>completeAdminRows(admin,table,columns,keys,filter);
  const weekStart=new Date(now);weekStart.setUTCHours(0,0,0,0);weekStart.setUTCDate(weekStart.getUTCDate()-((weekStart.getUTCDay()+6)%7));
  const [auth,projects,contexts,subscriptions,qaRows,v2,activityRows,qualityRows,webhookRes,momoRows]=await Promise.all([
   completeAdminAuthUsers(admin),read("projects","id,user_id",["id"]),
   read("founder_context","user_id,streak,last_checkin_date",["user_id"]),
   read("subscriptions","user_id,plan,status",["user_id"]),
   read("profiles","id",["id"],q=>q.eq("is_admin",true)),
   optionalAdminRows(()=>read("ai_usage_by_month","user_id,month,feature,count",["user_id","month","feature"],q=>q.eq("month",month))),
   optionalAdminRows(()=>read("activity_log","id,user_id,occurred_at",["id"],q=>q.gte("occurred_at",since))),
   optionalAdminRows(()=>read("reflexion_quality_log","id,verdict,context,created_at",["id"],q=>q.gte("created_at",new Date(now-30*DAY).toISOString()))),
   Promise.resolve().then(()=>admin.from("paystack_events").select("id,event,status,received_at").order("received_at",{ascending:false}).order("id",{ascending:false}).limit(50)).catch(()=>null),
   optionalAdminRows(()=>read("paystack_momo_receipts","mode,reference,user_id,currency,amount_minor,paid_at,revoked_at",["reference"],q=>q.eq("mode","live").gte("paid_at",weekStart.toISOString()).lte("paid_at",new Date(now).toISOString()))),
  ]);
  // Legacy counter schema varies; if neither source is readable, show unavailable.
  let legacy=await optionalAdminRows(()=>read("ai_usage","user_id,month,call_count",["user_id","month"],q=>q.eq("month",month)));
  if(legacy===null)legacy=await optionalAdminRows(()=>read("ai_usage","user_id,month,count",["user_id","month"],q=>q.eq("month",month)));
  const ids=new Set(auth.map(u=>u.id)),ctx=byOwner(contexts),subs=byOwner(subscriptions),qa=new Set(qaRows.map(r=>String(r.id)));qa.add(user.id);
  const cfg=excludeConfigFromEnv(),projectCount=new Map<string,number>(),lastActivity=new Map<string,string>();
  for(const r of projects)if(typeof r.user_id==="string"&&ids.has(r.user_id))projectCount.set(r.user_id,(projectCount.get(r.user_id)??0)+1);
  for(const r of activityRows??[]){const v=date(r.occurred_at,now);if(typeof r.user_id==="string"&&ids.has(r.user_id)&&v&&v>(lastActivity.get(r.user_id)??""))lastActivity.set(r.user_id,v);}
  const quota=countQuota(v2,ids),legacyMap=countQuota(legacy?.map(r=>({...r,feature:"general",count:r.call_count??r.count}))??null,ids);
  const usageAvailable=quota!==null||legacyMap!==null;
  const users=auth.map(u=>{
   const s=subs.get(u.id),r=ctx.get(u.id),login=date(u.last_sign_in_at,now),seen=lastActivity.get(u.id);
   const plan=s?.plan==="builder"?"builder" as const:"free" as const;
   const status=["active","canceled","processing","free","grace","trialing"].includes(String(s?.status))?String(s?.status):s?"unknown":"free";
   const streak=typeof r?.streak==="number"&&Number.isFinite(r.streak)&&r.streak>=0?effectiveStreak(r.streak,str(r.last_checkin_date)):0;
   return {id:u.id,email:u.email??"",plan,billing_status:status,known_internal:isQaAccount({id:u.id,email:u.email??null},cfg,qa),
    streak,last_seen:[login,seen].filter((x):x is string=>!!x).sort().at(-1)??null,created_at:u.created_at,
    projects_count:projectCount.get(u.id)??0,ai_calls_this_month:usageAvailable?Math.max(quota?.get(u.id)??0,legacyMap?.get(u.id)??0):null};
  });
  const mrr={...recordedRevenue(subscriptions.filter(r=>typeof r.user_id==="string"&&ids.has(r.user_id))),momo_verified_payers_this_week:verifiedMomoPayers(momoRows,new Set(users.filter(u=>!u.known_internal).map(u=>u.id)),now)};
  const activity=recordedActivity(activityRows,ids,now),quality=recordedQuality(qualityRows,now);
  const webhooksAvailable=Boolean(webhookRes&&!webhookRes.error&&Array.isArray(webhookRes.data));
  const webhooks=webhooksAvailable?(webhookRes!.data??[]).map(r=>({id:String(r.id),event:r.event??"",status:["success","failed","pending"].includes(String(r.status))?r.status:"unknown",received_at:date(r.received_at,now)})):[];
  const streaks=[["0",0,0],["1–2",1,2],["3–6",3,6],["7–13",7,13],["14–29",14,29],["30+",30,Number.MAX_SAFE_INTEGER]].map(([label,min,max])=>({label,min,max,count:users.filter(u=>u.streak>=Number(min)&&u.streak<=Number(max)).length}));
  const ai_usage=usageAvailable?users.filter(u=>(u.ai_calls_this_month??0)>0).map(u=>({user_id:u.id,email:u.email,month,count:u.ai_calls_this_month!,plan:u.plan})): [];
  return json({users,mrr,webhooks,streaks,ai_usage,funnel:[],activity,quality,
   sources:{activity:activityRows!==null,webhooks:webhooksAvailable,aiUsage:usageAvailable,quotaV2:quota!==null,quotaLegacy:legacyMap!==null},
   summary:{users:users.length,projects:projects.length,signups_today:users.filter(u=>date(u.created_at,now)?.slice(0,10)===utcDay(now)).length,known_internal:users.filter(u=>u.known_internal).length},
   operator_gate:{briefing_open_rate:null,task_completion_rate:null,day:null},
   last_updated:new Date(now).toISOString()});
 }catch{return json({error:OWNER_DATA_UNAVAILABLE},503);}
}
