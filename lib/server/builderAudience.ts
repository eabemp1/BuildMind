import type { SupabaseClient } from "@supabase/supabase-js";

/** Access audience, NOT a payment or revenue metric. Legacy valid access is
 * preserved, and a legitimate unexpired trial qualifies for Builder features. */
export function subscriptionAllowsBuilder(row:Record<string,unknown>,now:Date):boolean {
  if(row.plan!=="builder") return false;
  const status=String(row.status??"").toLowerCase();
  const valid=(v:unknown)=>typeof v==="string"&&Number.isFinite(Date.parse(v))&&Date.parse(v)>now.getTime();
  if(status==="grace") return valid(row.grace_period_ends_at);
  // Preserve the explicitly supported legacy null paid end for access only.
  return ["active","trialing"].includes(status)&&(row.current_period_end==null||valid(row.current_period_end));
}
export async function canonicalBuilderIds(admin:SupabaseClient,ids:readonly string[],now=new Date()):Promise<Set<string>> {
  const unique=[...new Set(ids)],out=new Set<string>();
  for(let i=0;i<unique.length;i+=200) {
    const batch=unique.slice(i,i+200),allowed=new Set(batch);
    const [subs,trials]=await Promise.all([
      admin.from("subscriptions").select("user_id,plan,status,current_period_end,grace_period_ends_at").in("user_id",batch),
      admin.from("founder_context").select("user_id,trial_ends_at,trial_expired").in("user_id",batch),
    ]);
    if(subs.error||trials.error) throw new Error("Canonical Builder audience unavailable");
    for(const r of subs.data??[]) if(allowed.has(r.user_id)&&subscriptionAllowsBuilder(r,now)) out.add(r.user_id);
    for(const r of trials.data??[]) if(allowed.has(r.user_id)&&r.trial_expired!==true&&typeof r.trial_ends_at==="string"&&Date.parse(r.trial_ends_at)>now.getTime()) out.add(r.user_id);
  }
  return out;
}
/** A previous linked subscription is enough to avoid creating a second trial;
 * never treat an editable metadata plan/status as billing history. */
export async function hasCanonicalBillingHistory(admin:SupabaseClient,userId:string):Promise<boolean> {
  const {data,error}=await admin.from("subscriptions").select("provider,plan,status").eq("user_id",userId).maybeSingle();
  if(error) throw new Error("Canonical billing history unavailable");
  return !!data && (!!data.provider||data.plan==="builder"||(data.status!=null&&data.status!=="free"));
}
