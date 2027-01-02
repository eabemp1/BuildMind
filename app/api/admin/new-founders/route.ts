/**
 * GET /api/admin/new-founders[?days=7]
 *
 * What did each new founder actually get? For accounts whose first project was created in the last N days:
 * their stage, whether they said who they build for, and their first three Today tasks with the outcome.
 * No emails or ids leave the server; a founder is shown as "Founder 1", "Founder 2".
 */
import { NextResponse } from "next/server";
import { getRouteUser } from "@/app/api/ai/_planCheck";
import { isAdminUser } from "@/lib/server/adminAuth";
import { createAdminClient } from "@/lib/supabase/admin";
import { completeAdminAuthUsers, completeAdminRows } from "@/lib/server/adminDashboardRead";
import { excludeConfigFromEnv, isQaAccount } from "@/lib/funnel/exclude";
import { founderStatus } from "@/lib/admin/founderStatus";
import { firstProjectEvidence } from "@/lib/admin/firstProjectEvidence";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const DAY = 86_400_000;

export async function GET(request: Request) {
  const user = await getRouteUser();
  if (!user || !(await isAdminUser(user.userId))) return NextResponse.json({ error: "Forbidden" }, { status: 403, headers:{"Cache-Control":"private, no-store"} });
  const days = Math.min(30, Math.max(1, Math.floor(Number(new URL(request.url).searchParams.get("days")) || 7)));
  const now = Date.now();
  const since = new Date(now - days * DAY).toISOString();
  const admin = createAdminClient();

  try {
  const [allProjects, auth, adminRows] = await Promise.all([
    completeAdminRows(admin,"projects","id,user_id,created_at",["id"]),
    completeAdminAuthUsers(admin),
    completeAdminRows(admin,"profiles","id",["id"],q=>q.eq("is_admin",true)),
  ]);
  const qaIds = new Set(adminRows.map(r=>String(r.id))); qaIds.add(user.userId);
  const cfg = excludeConfigFromEnv();
  const eligible = new Set(auth.filter(a=>!isQaAccount({id:a.id,email:a.email??null},cfg,qaIds)).map(a=>a.id));
  const firstIds = new Map<string,{id:string;created_at:string}>();
  for(const r of allProjects){
    if(typeof r.user_id!=="string" || !eligible.has(r.user_id))continue;
    if(typeof r.id!=="string" || typeof r.created_at!=="string" || !Number.isFinite(Date.parse(r.created_at)))throw Error("Invalid project source");
    const old=firstIds.get(r.user_id);
    if(!old || Date.parse(r.created_at)<Date.parse(old.created_at) || (Date.parse(r.created_at)===Date.parse(old.created_at) && r.id<old.id))firstIds.set(r.user_id,{id:r.id,created_at:r.created_at});
  }
  const firstRecent=[...firstIds.entries()].filter(([,r])=>Date.parse(r.created_at)>=Date.parse(since)&&Date.parse(r.created_at)<=now).sort((a,b)=>Date.parse(a[1].created_at)-Date.parse(b[1].created_at));
  if(firstRecent.length>300)throw Error("Cohort too large");
  const users=firstRecent.map(([id])=>id);
  const firstByUser=new Map<string,{id:string;name:string|null;title:string|null;startup_stage:string|null;target_users:string|null;created_at:string}>();
  const logs:{data:Record<string,unknown>[]}={data:[]},events:{data:Record<string,unknown>[]}={data:[]};
  for(let i=0;i<users.length;i+=50){
    const batch=users.slice(i,i+50),projectIds=firstRecent.slice(i,i+50).map(([,p])=>p.id);
    const [projects, l, e]=await Promise.all([
      completeAdminRows(admin,"projects","id,user_id,name,title,startup_stage,target_users,created_at",["id"],q=>q.in("id",projectIds)),
      completeAdminRows(admin,"reflexion_learning_log","id,user_id,project_id,session_id,action_shown,outcome,created_at,recommendation_shown_at",["id"],q=>q.in("user_id",batch).in("project_id",projectIds).like("session_id","today_action:%").gte("created_at",since)),
      completeAdminRows(admin,"today_quality_events","id,user_id,project_id,rules,created_at",["id"],q=>q.in("user_id",batch).in("project_id",projectIds).eq("kind","fallback").gte("created_at",since)),
    ]);
    if(projects.length!==projectIds.length)throw Error("Changed cohort");
    for (const p of projects) {
      const expected=firstIds.get(String(p.user_id));
      if(!expected || expected.id!==p.id || expected.created_at!==p.created_at || firstByUser.has(String(p.user_id)))throw Error("Changed cohort");
      firstByUser.set(String(p.user_id),p as any);
    }
    logs.data.push(...l); events.data.push(...e);
    if(logs.data.length>12000 || events.data.length>12000)throw Error("Cohort too large");
  }
  const founders = users.map((id, i) => {
    const p = firstByUser.get(id);
    if (!p) throw Error("Changed cohort");
    const evidence = firstProjectEvidence({ id:p.id,userId:id,createdAt:p.created_at }, logs.data, events.data, now);
    return {
      ...evidence,
      status: founderStatus({ ...evidence, finished: evidence.recordedCompleted }),
      label: `Founder ${i + 1}`,
      project: (p.name ?? p.title ?? "") as string,
      stage: p.startup_stage ?? null,
      saidWhoFor: Boolean((p.target_users ?? "").trim()),
    };
  }).sort((a, b) => a.daysSince - b.daysSince);

  return NextResponse.json({ days, founders },{headers:{"Cache-Control":"private, no-store"}});
  } catch {return NextResponse.json({error:"New founder source unavailable or incomplete."},{status:503,headers:{"Cache-Control":"private, no-store"}});}
}
