import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { completeAdminRows } from "@/lib/server/adminDashboardRead";
import { isAdminUser } from "@/lib/server/adminAuth";

function computeMomentum(activity: { completed_at: string }[]): number {
  if (!activity.length) return 0;
  const now = Date.now();
  let score = 0;
  for (const a of activity) {
    const daysAgo = (now - new Date(a.completed_at).getTime()) / 86_400_000;
    if(!Number.isFinite(daysAgo)||daysAgo<0)continue;
    const weight = Math.exp(-daysAgo / 8);
    score += weight * 14;
  }
  return Math.max(0, Math.min(100, Math.round(score)));
}

export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || !(await isAdminUser(user.id))) {
    return NextResponse.json({ ok: false, error: "Not authorized" }, { status: 403 });
  }

  const admin = createAdminClient();
  try {
    const rows=await completeAdminRows(admin,"promoters","id,name,access_token,created_at",["id"]);
    if(rows.length>300)throw Error("Promoter list exceeds safe report width");
    rows.sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at)));
    const results=[];
    for(let start=0;start<rows.length;start+=10){
      const batch=await Promise.all(rows.slice(start,start+10).map(async p=>{
        const [activity, conversion, total]=await Promise.all([
          admin.from("promoter_activity").select("completed_at").eq("promoter_id",p.id).order("completed_at",{ascending:false}).limit(200),
          admin.from("promoter_conversions").select("*",{count:"exact",head:true}).eq("promoter_id",p.id),
          admin.from("promoter_activity").select("*",{count:"exact",head:true}).eq("promoter_id",p.id),
        ]);
        if(activity.error || !activity.data || conversion.error || conversion.count===null || total.error || total.count===null)throw Error("Promoter data unavailable");
        if(activity.data.length!==Math.min(200,total.count))throw Error("Incomplete activity sample");
        const acts=activity.data.filter(a=>Number.isFinite(Date.parse(a.completed_at))&&Date.parse(a.completed_at)<=Date.now());
        return {name:p.name,url:`/promote/${p.access_token}`,createdAt:p.created_at,momentum:computeMomentum(acts),momentumSample:acts.length,totalLogged:total.count,conversions:conversion.count,lastActive:acts[0]?.completed_at??null};
      }));results.push(...batch);
    }
    return NextResponse.json({ok:true,promoters:results},{headers:{"Cache-Control":"private, no-store"}});
  }catch{return NextResponse.json({ok:false,error:"Promoter report unavailable or incomplete."},{status:503,headers:{"Cache-Control":"private, no-store"}});}
}
