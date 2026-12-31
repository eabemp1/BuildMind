import { describe,it,expect,vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { canonicalBuilderIds,subscriptionAllowsBuilder,hasCanonicalBillingHistory } from "@/lib/server/builderAudience";

const now=new Date("2026-12-30T00:00:00Z"),future="2027-01-10T00:00:00Z",past="2026-12-29T00:00:00Z";
function fixture(subs:Record<string,unknown>[]=[],trials:Record<string,unknown>[]=[],fail=false) {
  const calls:{table:string;ids:string[]}[]=[];
  const admin={
    from(table:string) {
      const all=table==="subscriptions"?subs:trials;
      let selected:string[]=[];
      const q={select:()=>q,in:(_k:string,ids:string[])=>{selected=ids;calls.push({table,ids});return q;},
        eq:(_k:string,id:string)=>{selected=[id];return q;},
        then:(resolve:(x:unknown)=>void)=>Promise.resolve({data:all,error:fail?{message:"unavailable"}:null}).then(resolve),
        maybeSingle:async()=>({data:all.find(x=>selected.includes(String(x.user_id)))??null,error:fail?{message:"unavailable"}:null})};
      return q;
    },
    auth:{admin:{getUserById:vi.fn(()=>{throw Error("Metadata must not be consulted");})}},
  };
  return {admin:admin as unknown as SupabaseClient,calls,auth:admin.auth};
}
describe("canonical access audience (not revenue)",()=>{
  it("preserves legitimate paid and trial/legacy access but excludes expired grace and metadata-only status",async()=>{
    const f=fixture([
      {user_id:"paid",plan:"builder",status:"active",current_period_end:future},
      {user_id:"legacy",plan:"builder",status:"active",current_period_end:null},
      {user_id:"expired",plan:"builder",status:"active",current_period_end:past},
      {user_id:"trialing",plan:"builder",status:"trialing",current_period_end:future},
      {user_id:"malformed",plan:"builder",status:"active",current_period_end:"invalid"},
      {user_id:"grace",plan:"builder",status:"grace",grace_period_ends_at:future},
      {user_id:"expiredGrace",plan:"builder",status:"grace",grace_period_ends_at:past},
      {user_id:"missingGrace",plan:"builder",status:"grace",grace_period_ends_at:null},
      {user_id:"refunded",plan:"free",status:"canceled",current_period_end:future},
      {user_id:"other",plan:"builder",status:"active",current_period_end:future},
    ],[{user_id:"trial",trial_ends_at:future,trial_expired:false},{user_id:"spent",trial_ends_at:future,trial_expired:true}]);
    const result=await canonicalBuilderIds(f.admin,["paid","legacy","expired","grace","expiredGrace","missingGrace","refunded","trial","spent","metadataOnly","trialing","malformed"],now);
    expect([...result].sort()).toEqual(["grace","legacy","paid","trial"]);expect(f.auth.admin.getUserById).not.toHaveBeenCalled();
  });
  it("deduplicates and uses bounded batches; no per-user auth metadata calls",async()=>{
    const f=fixture();const ids=Array.from({length:401},(_,i)=>String(i));
    expect((await canonicalBuilderIds(f.admin,[...ids,"1"],now)).size).toBe(0);
    expect(f.calls).toHaveLength(6);expect(Math.max(...f.calls.map(c=>c.ids.length))).toBe(200);expect(f.auth.admin.getUserById).not.toHaveBeenCalled();
  });
  it("read failure fails closed, not a fabricated free/paid audience",async()=>{
    await expect(canonicalBuilderIds(fixture([],[],true).admin,["u"],now)).rejects.toThrow("unavailable");
  });
  it("previous linked billing history prevents second free trial; metadata not consulted",async()=>{
    const f=fixture([{user_id:"refunded",provider:"paystack",plan:"free",status:"canceled"},{user_id:"new",provider:null,plan:"free",status:"free"}]);
    expect(await hasCanonicalBillingHistory(f.admin,"refunded")).toBe(true);
    expect(await hasCanonicalBillingHistory(f.admin,"new")).toBe(false);
    expect(await hasCanonicalBillingHistory(f.admin,"metadataOnly")).toBe(false);
    expect(f.auth.admin.getUserById).not.toHaveBeenCalled();
  });
});
