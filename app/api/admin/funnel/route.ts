/**
 * GET /api/admin/funnel[?days=30]
 *
 * Landing visitors -> signups -> first completed Today check-in -> back within 7 days, split by source.
 * Admin only. QA accounts and QA browsers are excluded (see lib/funnel/exclude.ts). Every number is read
 * from stored data; nothing is estimated.
 */
import { NextResponse } from "next/server";
import { getRouteUser } from "@/app/api/ai/_planCheck";
import { isAdminUser } from "@/lib/server/adminAuth";
import { createAdminClient } from "@/lib/supabase/admin";
import { buildFunnel, type Account, type Activity, type CompletedCheckin, type SignupTouch, type Visit } from "@/lib/funnel/report";
import { completeAdminAuthUsers, completeAdminRows, optionalAdminRows } from "@/lib/server/adminDashboardRead";
import { excludeConfigFromEnv, isQaAccount } from "@/lib/funnel/exclude";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const DAY = 86_400_000;

export async function GET(request: Request) {
  const user = await getRouteUser();
  if (!user || !(await isAdminUser(user.userId))) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const days = Math.min(90, Math.max(1, Math.floor(Number(new URL(request.url).searchParams.get("days")) || 30)));
  const now = new Date();
  const since = new Date(now.getTime() - days * DAY).toISOString();
  const admin = createAdminClient();

  try {
    const all = await completeAdminAuthUsers(admin);
    const accounts: Account[] = all.filter(u => u.created_at >= since && Date.parse(u.created_at) <= now.getTime()).map(u => ({ id: u.id, email: u.email ?? null, createdAt: u.created_at }));
    const read = (table: string, cols: string, keys: string[], filter?: (q: any) => any) => completeAdminRows(admin, table, cols, keys, filter);
    const [visitRes, touchRes, adminRes, actRes, checkinRes] = await Promise.all([
      read("funnel_events","id,session_id,meta,created_at",["id"],q=>q.in("step",["landing_view","teardown_view","action_preview_view"]).is("user_id",null).gte("created_at",since)),
      read("funnel_events","id,user_id,meta,created_at",["id"],q=>q.eq("step","signup").gte("created_at",since)),
      read("profiles","id",["id"],q=>q.eq("is_admin",true)),
      read("activity_log","id,user_id,event_type,occurred_at",["id"],q=>q.gte("occurred_at",since)),
      optionalAdminRows(()=>read("today_checkin_receipts","user_id,operation_id,created_at",["user_id","operation_id"],q=>q.eq("outcome","completed").gte("created_at",since))),
    ]);
    const ids = new Set(accounts.map(a=>a.id));
    const metaSource = (m: unknown, fallback: string) => m && typeof m === "object" && "source" in m && typeof m.source === "string" ? m.source : fallback;
    const completedCheckins: CompletedCheckin[] | null = checkinRes === null ? null : checkinRes.filter(r=>ids.has(String(r.user_id))).map(r=>({userId:String(r.user_id),at:String(r.created_at)}));
    const visits: Visit[] = visitRes.map(r=>({vid:typeof r.session_id==="string"?r.session_id:null,source:metaSource(r.meta,"direct"),at:String(r.created_at)}));
    const signupTouches: SignupTouch[] = touchRes.filter(r=>ids.has(String(r.user_id))).map(r=>({userId:String(r.user_id),source:metaSource(r.meta,"unknown"),at:String(r.created_at)}));
    const activity: Activity[] = actRes.filter(r=>ids.has(String(r.user_id))).map(r=>({userId:String(r.user_id),type:String(r.event_type),at:String(r.occurred_at)}));
    const cfg = excludeConfigFromEnv(), adminDb = new Set(adminRes.map(r=>String(r.id))); adminDb.add(user.userId);
    const report = buildFunnel({ now, days, visits, accounts, signupTouches, activity, completedCheckins, isExcluded: (a) => isQaAccount(a, cfg, adminDb) });
    return NextResponse.json({ok:true,report,excludeListSet:cfg.emails.length>0},{headers:{"Cache-Control":"private, no-store"}});
  } catch {
    return NextResponse.json({error:"Funnel data unavailable or incomplete."},{status:503,headers:{"Cache-Control":"private, no-store"}});
  }
}
