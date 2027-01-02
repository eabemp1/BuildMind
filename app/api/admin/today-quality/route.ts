/**
 * GET /api/admin/today-quality[?replay=1&days=21]
 *
 * Quality SLOs for the Today page (lib/today/slo.ts), the rules that rejected
 * tasks most, recent events, and — with replay=1 — what the CURRENT guard
 * rules would have rejected in real history (lib/today/replay.ts).
 */
import { NextResponse } from "next/server";
import { getRouteUser } from "@/app/api/ai/_planCheck";
import { isAdminUser } from "@/lib/server/adminAuth";
import { createAdminClient } from "@/lib/supabase/admin";
import { completeAdminRows } from "@/lib/server/adminDashboardRead";
import { computeSlos, overallStatus, type SloCounts } from "@/lib/today/slo";
import { projectScope, scopeKey, shownTodayInWindow, projectScopedReplay, type Scope } from "@/lib/admin/todayQualityEvidence";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const DAY = 86_400_000;

export async function GET(request: Request) {
  const user = await getRouteUser();
  if (!user || !(await isAdminUser(user.userId))) return NextResponse.json({ error: "Forbidden" }, { status: 403, headers:{"Cache-Control":"private, no-store"} });
  const url = new URL(request.url);
  const days = Math.min(60, Math.max(1, Math.floor(Number(url.searchParams.get("days")) || 7)));
  const now = Date.now();
  const until = new Date(now).toISOString();
  const since = new Date(now - days * DAY).toISOString();
  const admin = createAdminClient();

  try {
  // One bounded source read includes explicitly adopted predictions and legacy shown sessions.
  // PostgREST filters on the shown timestamp, only using creation time for legacy nulls.
  const readShown = async () => shownTodayInWindow(await completeAdminRows(admin,"reflexion_learning_log",
    "id,user_id,project_id,session_id,created_at,recommendation_shown_at,prediction_source,action_shown,outcome",["id"],
    q=>q.like("session_id","today_action:%").or(`and(recommendation_shown_at.gte.${since},recommendation_shown_at.lte.${until}),and(recommendation_shown_at.is.null,created_at.gte.${since},created_at.lte.${until})`)),
    Date.parse(since),now);
  if (url.searchParams.get("replay") === "1") {
    const acts = await readShown();
    if(acts.length>1500)throw Error("Replay cohort too large");
    const pairs = new Map<string,Scope>();
    for(const action of acts){const scope=projectScope(action);if(scope)pairs.set(scopeKey(scope),scope);}
    if(pairs.size>200)throw Error("Replay cohort too large");
    const scopes=[...pairs.values()];
    const refl:Record<string,unknown>[]=[],fb:Record<string,unknown>[]=[];
    const wide = new Date(now - (days + 45) * DAY).toISOString();
    for(let i=0;i<scopes.length;i+=50){
      const batch=scopes.slice(i,i+50),users=[...new Set(batch.map(s=>s.user_id))],projects=[...new Set(batch.map(s=>s.project_id))];
      const batchKeys=new Set(batch.map(scopeKey));
      const inScope=(row:Record<string,unknown>)=>{const s=projectScope(row);return !!s&&batchKeys.has(scopeKey(s));};
      const [rr,ff]=await Promise.all([
        completeAdminRows(admin,"reflections","id,user_id,project_id,outcome,note,what_tried,what_happened,what_learned,blocker,today_action,created_at",["id"],q=>q.in("user_id",users).in("project_id",projects).gte("created_at",wide).lte("created_at",until)),
        completeAdminRows(admin,"today_feedback","id,user_id,project_id,task_text,reason,note,created_at",["id"],q=>q.in("user_id",users).in("project_id",projects).gte("created_at",wide).lte("created_at",until)),
      ]);
      refl.push(...rr.filter(inScope));fb.push(...ff.filter(inScope));
      if(refl.length>6000 || fb.length>3000)throw Error("Replay source too large");
    }
    const report=projectScopedReplay(acts,refl,fb);
    return NextResponse.json({days,replay:report},{headers:{"Cache-Control":"private, no-store"}});
  }

  const [logs, events, reflections, loopsDue, loopsRecorded] = await Promise.all([
    readShown(),
    completeAdminRows(admin,"today_quality_events","id,kind,rules,task,detail,created_at",["id"],q=>q.gte("created_at",since).lte("created_at",until)),
    admin.from("reflections").select("id", { count: "exact", head: true }).gte("created_at", since).lte("created_at",until),
    admin.from("today_loops").select("id", { count: "exact", head: true }).gte("created_at", since).lte("created_at",until).lte("due_at", until),
    admin.from("today_loops").select("id", { count: "exact", head: true }).gte("created_at", since).lte("created_at",until).lte("due_at", until).eq("status", "recorded"),
  ]);

  if([reflections,loopsDue,loopsRecorded].some(r=>r.error || !Number.isSafeInteger(r.count) || (r.count??-1)<0) || (loopsRecorded.count??0)>(loopsDue.count??0)) throw Error("Quality source incomplete");
  const outcomes = logs as Array<{ outcome: string | null }>;
  const n = (o: string) => outcomes.filter((r) => r.outcome === o).length;
  const ev = (events.sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at)))) as Array<{ kind: string; rules: string[] | null; task: string | null; detail: string | null; created_at: string }>;
  const withRule = (rule: string) => ev.filter((e) => (e.kind === "fallback" || e.kind === "rejected") && (e.rules ?? []).includes(rule)).length;

  const counts: SloCounts = {
    generated: outcomes.length,
    fallbacks: ev.filter((e) => e.kind === "fallback").length,
    contradictions: withRule("contradicts_fact"),
    templateLeaks: withRule("template_leak"),
    completed: n("completed"), partial: n("partial"), overridden: n("overridden"), ignored: n("ignored"),
    reflected: Math.min(reflections.count ?? 0, outcomes.length),
    outcomeAdjusted: ev.filter((e) => e.kind === "outcome_adjusted").length,
    reflections: reflections.count ?? 0,
    loopsDue: loopsDue.count ?? 0,
    loopsRecorded: loopsRecorded.count ?? 0,
    feedbackDoesntFit: ev.filter((e) => e.kind === "feedback").length,
  };

  const byRule: Record<string, number> = {};
  for (const e of ev) if (e.kind === "fallback" || e.kind === "rejected") for (const r of e.rules ?? []) byRule[r] = (byRule[r] ?? 0) + 1;
  const slos = computeSlos(counts).map(s=>s.key==="traction"||s.key==="loops"?s:{...s,value:null,status:"nodata" as const,detail:"Event counts are not linked to the corresponding eligible task/reflection cohort."});
  const auditByRule: Record<string, number> = {};
  for (const e of ev) if (e.kind === "audit") for (const r of e.rules ?? []) auditByRule[r] = (auditByRule[r] ?? 0) + 1;

  return NextResponse.json({
    days, legacyTimeCount:logs.filter(r=>r.legacyTime).length, counts:{...counts,reflected:null}, slos, overall: overallStatus(slos),
    audit: Object.entries(auditByRule).sort((a, b) => b[1] - a[1]),
    auditRecent: ev.filter((e) => e.kind === "audit").slice(0, 8).map((e) => ({ rules: e.rules ?? [], task: e.task })),
    byRule: Object.entries(byRule).sort((a, b) => b[1] - a[1]).slice(0, 10),
    recent: ev.slice(0, 12).map((e) => ({ kind: e.kind, rules: e.rules ?? [], task: e.task, detail: e.detail, at: e.created_at })),
    pending: n("pending") + outcomes.filter(r=>r.outcome===null).length,
  }, {headers:{"Cache-Control":"private, no-store"}});
  } catch {return NextResponse.json({error:"Today quality source unavailable or incomplete."},{status:503,headers:{"Cache-Control":"private, no-store"}});}
}
