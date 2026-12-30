import type { SupabaseClient } from "@supabase/supabase-js";

import { subscriptionAllowsBuilder,hasActiveFounderTrial } from "@/lib/server/subscriptionAccess";
export { subscriptionAllowsBuilder } from "@/lib/server/subscriptionAccess";
/** Access audience, NOT a payment or revenue metric. */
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
    for(const r of trials.data??[]) if(allowed.has(r.user_id)&&hasActiveFounderTrial(r,now)) out.add(r.user_id);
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
