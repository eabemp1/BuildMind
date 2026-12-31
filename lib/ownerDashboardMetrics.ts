/** Pure read-only reporting: records are not receipts, AI quota events are not provider calls. */
type Row=Record<string,unknown>;
const DAY=86400000;
export const utcDay=(t:number)=>new Date(t).toISOString().slice(0,10);
const ts=(v:unknown)=>typeof v==="string"&&Number.isFinite(Date.parse(v))?Date.parse(v):null;
export function recordedActivity(rows:Row[]|null,ids:Set<string>,now:number){
 if(rows===null)return [];
 const days=new Map<string,Set<string>>();
 for(const r of rows){const t=ts(r.occurred_at);if(t===null||t>now||typeof r.user_id!=="string"||!ids.has(r.user_id))continue;
 const k=utcDay(t),s=days.get(k)??new Set<string>();s.add(r.user_id);days.set(k,s);}
 return Array.from({length:30},(_,i)=>{const t=now-(29-i)*DAY,date=utcDay(t);const weekly=new Set<string>();
 for(let j=0;j<7;j++)days.get(utcDay(t-j*DAY))?.forEach(x=>weekly.add(x));
 return {date,dau:days.get(date)?.size??0,wau:weekly.size};});
}
export function recordedRevenue(subscriptions:Row[]){
 const active_builders=new Set(subscriptions.filter(r=>r.plan==="builder"&&typeof r.user_id==="string").map(r=>r.user_id)).size;
 return {mrr:null,active_builders,new_this_month:null,churned_this_month:null,trend:[] as {date:string;mrr:number}[]};
}
/** Ghana Monday boundary. This counts only verified distinct MoMo purchasers,
 * including manual renewals; not MRR, first-ever payer, or all-provider totals. */
export function verifiedMomoPayers(rows:Row[]|null,eligible:Set<string>,now:number):number|null{
 if(rows===null)return null;
 const d=new Date(now),day=Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate());
 const week=day-((d.getUTCDay()+6)%7)*DAY,owners=new Set<string>(),seen=new Set<string>();
 for(const r of rows){
   const paid=ts(r.paid_at);
   if(r.mode!=="live"||r.currency!=="GHS"||typeof r.user_id!=="string"||typeof r.reference!=="string"||
     !/^bm-momo-[0-9a-f-]{36}$/.test(r.reference)||seen.has(r.reference)||paid===null||paid<week||paid>now||
     !Number.isSafeInteger(r.amount_minor)||Number(r.amount_minor)<=0||
     (r.revoked_at!==null&&(ts(r.revoked_at)===null||Number(ts(r.revoked_at))<paid)))return null;
   seen.add(r.reference);
   if(r.revoked_at===null&&eligible.has(r.user_id))owners.add(r.user_id);
 }
 return owners.size;
}
export function recordedQuality(rows:Row[]|null,now:number){
 const eligible=(rows??[]).filter(r=>{const t=ts(r.created_at);return t!==null&&t<=now&&t>=now-30*DAY;});
 const entries=eligible.filter(r=>r.verdict==="pass"||r.verdict==="fail");
 const total=entries.length,totalPass=entries.filter(r=>r.verdict==="pass").length,totalFail=total-totalPass;
 const rate=(n:number,d:number)=>d?Math.round(100*n/d):null;
 const recent=entries.filter(r=>(ts(r.created_at) ?? -Infinity)>=now-7*DAY);
 const recentPassRate=rate(recent.filter(r=>r.verdict==="pass").length,recent.length);
 const group=(by:(r:Row)=>string)=>{const map=new Map<string,{pass:number;fail:number}>();for(const r of entries){const k=by(r),n=map.get(k)??{pass:0,fail:0};if(r.verdict==="pass")n.pass++;else n.fail++;map.set(k,n);}return [...map].map(([key,v])=>({key,...v,total:v.pass+v.fail,passRate:rate(v.pass,v.pass+v.fail)}));};
 return {available:rows!==null,total,totalPass,totalFail,unknownVerdicts:eligible.length-total,overallPassRate:rate(totalPass,total),recentPassRate,qualityAlert:recentPassRate!==null&&recentPassRate<60?"Recorded quality pass rate is below 60% in the last 7 days.":null,dailyTrend:group(r=>utcDay(ts(r.created_at)!)).map(({key,...v})=>({date:key,...v})).sort((a,b)=>a.date.localeCompare(b.date)),contextBreakdown:group(r=>typeof r.context==="string"&&/^[a-z0-9_-]{1,60}$/i.test(r.context)?r.context:"unknown").map(({key,...v})=>({context:key,...v})).sort((a,b)=>b.total-a.total),topRejectReasons:[] as {reason:string;count:number}[]};
}
export function countQuota(rows:Row[]|null,ids:Set<string>):Map<string,number>|null{
 if(rows===null)return null;const counts=new Map<string,number>();
 for(const r of rows){if(typeof r.user_id!=="string"||!ids.has(r.user_id))continue;if((r.feature!=="general"&&r.feature!=="core")||typeof r.count!=="number"||!Number.isSafeInteger(r.count)||r.count<0)return null;
 const n=(counts.get(r.user_id)??0)+r.count;if(!Number.isSafeInteger(n))return null;counts.set(r.user_id,n);}return counts;
}
