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

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const DAY = 86_400_000;

export async function GET(request: Request) {
  const user = await getRouteUser();
  if (!user || !(await isAdminUser(user.userId))) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const days = Math.min(30, Math.max(1, Math.floor(Number(new URL(request.url).searchParams.get("days")) || 7)));
  const since = new Date(Date.now() - days * DAY).toISOString();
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
    if(typeof r.user_id!=="string" || !eligible.has(r.user_id) || typeof r.id!=="string" || typeof r.created_at!=="string" || !Number.isFinite(Date.parse(r.created_at)))continue;
    const old=firstIds.get(r.user_id);
    if(!old || Date.parse(r.created_at)<Date.parse(old.created_at))firstIds.set(r.user_id,{id:r.id,created_at:r.created_at});
  }
  const firstRecent=[...firstIds.entries()].filter(([,r])=>Date.parse(r.created_at)>=Date.parse(since)&&Date.parse(r.created_at)<=Date.now()).sort((a,b)=>Date.parse(a[1].created_at)-Date.parse(b[1].created_at));
  if(firstRecent.length>300)throw Error("Cohort too large");
  const users=firstRecent.map(([id])=>id);
  const firstByUser=new Map<string,{name:string|null;title:string|null;startup_stage:string|null;target_users:string|null;created_at:string}>();
  const logs:{data:Record<string,unknown>[]}={data:[]},events:{data:Record<string,unknown>[]}={data:[]};
  for(let i=0;i<users.length;i+=50){
    const batch=users.slice(i,i+50),projectIds=firstRecent.slice(i,i+50).map(([,p])=>p.id);
    const [projects, l, e]=await Promise.all([
      completeAdminRows(admin,"projects","id,user_id,name,title,startup_stage,target_users,created_at",["id"],q=>q.in("id",projectIds)),
      completeAdminRows(admin,"reflexion_learning_log","id,user_id,action_shown,outcome,created_at",["id"],q=>q.in("user_id",batch).like("session_id","today_action:%").gte("created_at",since)),
      completeAdminRows(admin,"today_quality_events","id,user_id,rules,created_at",["id"],q=>q.in("user_id",batch).eq("kind","fallback").gte("created_at",since)),
    ]);
    if(projects.length!==projectIds.length)throw Error("Changed cohort");
    for (const p of projects)firstByUser.set(String(p.user_id),p as any);
    logs.data.push(...l); events.data.push(...e);
    if(logs.data.length>12000 || events.data.length>12000)throw Error("Cohort too large");
  }
  logs.data.sort((a,b)=>String(a.created_at).localeCompare(String(b.created_at)));
  // The quality event's `task` is the AI task that was REJECTED, not the one shown, so a shown task is marked curated
  // when a first_run_curated event for the same founder was logged within two minutes of it.
  const curatedAt = new Map<string, number[]>();
  for (const e of (events.data ?? []) as Array<{ user_id: string; rules: string[] | null; created_at: string }>) {
    if (!(e.rules ?? []).includes("first_run_curated")) continue;
    const list = curatedAt.get(e.user_id) ?? [];
    list.push(Date.parse(e.created_at)); curatedAt.set(e.user_id, list);
  }
  const isCurated = (userId: string, at: string) => (curatedAt.get(userId) ?? []).some((t) => Math.abs(t - Date.parse(at)) <= 120_000);
  const tasksBy = new Map<string, Array<{ task: string; outcome: string | null; curated: boolean }>>();
  const daysSeen = new Map<string, Set<string>>();
  const lastSeen = new Map<string, number>();
  for (const r of (logs.data ?? []) as Array<{ user_id: string; action_shown: string | null; outcome: string | null; created_at: string }>) {
    const start=firstByUser.get(r.user_id)?.created_at;
    if(!start || Date.parse(r.created_at)<Date.parse(start) || Date.parse(r.created_at)>Date.now())continue;
    const set = daysSeen.get(r.user_id) ?? new Set<string>();
    set.add(String(r.created_at).slice(0, 10)); daysSeen.set(r.user_id, set);
    lastSeen.set(r.user_id, Math.max(lastSeen.get(r.user_id) ?? 0, Date.parse(r.created_at)));
    if (!r.action_shown) continue;
    const list = tasksBy.get(r.user_id) ?? [];
    if (list.length >= 3 || list.some((t) => t.task === r.action_shown)) continue;
    list.push({ task: r.action_shown, outcome: r.outcome, curated: isCurated(r.user_id, r.created_at) });
    tasksBy.set(r.user_id, list);
  }

  const founders = users.map((id, i) => {
    const p = firstByUser.get(id)!;
    const tasks = tasksBy.get(id) ?? [];
    const finished = tasks.filter((t) => t.outcome === "completed").length;
    const daysSince = Math.floor((Date.now() - Date.parse(p.created_at as string)) / DAY);
    const seenAt = lastSeen.get(id);
    const lastSeenDays = seenAt ? Math.floor((Date.now() - seenAt) / DAY) : null;
    const activeDays = daysSeen.get(id)?.size ?? 0;
    return {
      status: founderStatus({ daysSince, finished, activeDays, lastSeenDays }),
      activeDays, lastSeenDays,
      label: `Founder ${i + 1}`,
      project: (p.name ?? p.title ?? "") as string,
      stage: p.startup_stage ?? null,
      saidWhoFor: Boolean((p.target_users ?? "").trim()),
      daysSince: Math.floor((Date.now() - Date.parse(p.created_at as string)) / DAY),
      finished: tasks.filter((t) => t.outcome === "completed").length,
      tasks,
    };
  }).sort((a, b) => a.daysSince - b.daysSince);

  return NextResponse.json({ days, founders },{headers:{"Cache-Control":"private, no-store"}});
  } catch {return NextResponse.json({error:"New founder source unavailable or incomplete."},{status:503});}
}
