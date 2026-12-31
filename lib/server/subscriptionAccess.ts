/** Canonical feature-access predicate, not payment proof or revenue evidence. */
export type ProtectedSubscription = {
  plan?:unknown; status?:unknown; current_period_end?:unknown; grace_period_ends_at?:unknown;
};
const future=(value:unknown,now:Date):boolean=>typeof value==="string"&& Number.isFinite(Date.parse(value))&&Date.parse(value)>now.getTime();
export function subscriptionAllowsBuilder(row:ProtectedSubscription|null|undefined,now=new Date()):boolean {
  if(!row||row.plan!=="builder") return false;
  const status=String(row.status??"").toLowerCase();
  if(status==="grace") return future(row.grace_period_ends_at,now);
  if(status!=="active") return false;
  // Only actual missing/NULL legacy period is grandfathered. A non-null invalid
  // date is not legacy, and cannot unlock paid-only or high-cost capability.
  return row.current_period_end==null || future(row.current_period_end,now);
}
export function hasActiveFounderTrial(row:{trial_ends_at?:unknown;trial_expired?:unknown}|null|undefined,now=new Date()):boolean {
  return !!row&&row.trial_expired!==true&&future(row.trial_ends_at,now);
}
