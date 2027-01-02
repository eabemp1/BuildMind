import { replay, type ReplayAction } from "@/lib/today/replay";
import type { FeedbackRow, ReflectionText } from "@/lib/today/facts";

type Row = Record<string, unknown>;
export type Scope = { user_id: string; project_id: string };
export type ShownToday = ReplayAction & { id: string; user_id: string | null; project_id: string | null; legacyTime: boolean };
const text = (x: unknown): string | null => typeof x === "string" && x.trim().length > 0 ? x : null;
export function projectScope(row: { user_id?: unknown; project_id?: unknown }): Scope | null {
  const user_id=text(row.user_id),project_id=text(row.project_id);
  return user_id && project_id ? {user_id,project_id}:null;
}
export const scopeKey=(s:Scope)=>JSON.stringify([s.user_id,s.project_id]);

/**
 * Current recordActionShown and adoptPredictionAsShown both set a Today session and shown timestamp.
 * Adoption intentionally retains prediction_source=founder_intelligence. Legacy Today sessions predate
 * the timestamp column; use creation time only when the explicit Today-session record exists.
 * Never include bare prediction/coach/briefing/fallback-completion sessions.
 */
export function shownTodayInWindow(rows:Row[],since:number,now:number):ShownToday[] {
  const out:ShownToday[]=[];
  const seen=new Set<string>();
  for(const row of rows){
    if(typeof row.session_id!=="string" || !row.session_id.startsWith("today_action:"))continue;
    const legacyTime=row.recommendation_shown_at==null;
    const at=Date.parse(String(legacyTime?row.created_at:row.recommendation_shown_at));
    if(!Number.isFinite(at))throw Error("Invalid shown timestamp");
    if(at<since || at>now)continue;
    const id=text(row.id),action_shown=text(row.action_shown);
    if(!id || !action_shown?.trim() || seen.has(id) || (row.outcome!=null && !text(row.outcome)))throw Error("Invalid shown recommendation");
    seen.add(id);
    out.push({id,created_at:new Date(at).toISOString(),action_shown,outcome:text(row.outcome),user_id:text(row.user_id),project_id:text(row.project_id),legacyTime});
  }
  return out;
}

/** Reuse existing deterministic replay under an exact (owner, project) key; don't use other projects or unscoped legacy facts. */
export function projectScopedReplay(actions:ShownToday[],reflections:Row[],feedback:Row[]) {
  const scopes=new Set<string>();
  const eligible:ReplayAction[]=[];
  for(const a of actions){
    const scope=projectScope(a);
    if(!scope)continue;
    const key=scopeKey(scope);scopes.add(key);
    eligible.push({...a,user_id:key});
  }
  const refl:Record<string,ReflectionText[]>={},fb:Record<string,FeedbackRow[]>={};
  for(const row of reflections){
    const scope=projectScope(row);if(!scope)continue;
    const key=scopeKey(scope);if(!scopes.has(key))continue;
    if(!Number.isFinite(Date.parse(String(row.created_at))))throw Error("Invalid reflection timestamp");
    (refl[key]??=[]).push(row as unknown as ReflectionText);
  }
  for(const row of feedback){
    const scope=projectScope(row);if(!scope)continue;
    const key=scopeKey(scope);if(!scopes.has(key))continue;
    if(!Number.isFinite(Date.parse(String(row.created_at))))throw Error("Invalid feedback timestamp");
    (fb[key]??=[]).push(row as unknown as FeedbackRow);
  }
  const report=replay(eligible,refl,fb);
  return {
    ...report,
    flaggedPct:report.total>0?report.flaggedPct:null,
    excludedUnscoped:actions.length-eligible.length,
    legacyTimeCount:actions.filter(a=>a.legacyTime).length,
    // Do not serialize the synthetic grouping key or original account/project IDs.
    rows:report.rows.filter(r=>r.rules.length>0).slice(0,60).map(({who:_who,...row})=>row),
  };
}
