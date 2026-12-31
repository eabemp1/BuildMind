import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSubscriptionSnapshot } from "@/lib/billing/server";
import { getPolarClient } from "@/lib/billing/polar";
import { paystackPaymentsPaused } from "@/lib/billing/paystackPause";
import { cancelPaystackAccount,uuid } from "@/lib/billing/paystackReceipts";
import type { Subscription } from "@polar-sh/sdk/models/components/subscription";

const json=(body:object,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"no-store"}});
const unknown=()=>json({ok:false,error:"No verified recurring subscription could be identified. Contact support; renewal has not been confirmed stopped."},503);
function polarEnvironmentAllowed():boolean {
  return (process.env.POLAR_SERVER?.trim()||"production")==="production";
}
const iso=(v:unknown)=>{const d=v instanceof Date?v:typeof v==="string"?new Date(v):null;return d&&Number.isFinite(d.getTime())?d.toISOString():null;};
const held=()=>json({ok:false,error:"Subscription change could not be confirmed in BuildMind. Existing recorded paid access is unchanged; contact support to verify future billing. Do not assume renewal stopped or resumed."},503);
function ownsPolar(s:Subscription,userId:string,subscriptionId:string,customerId:string):boolean {
  const products=[process.env.POLAR_BUILDER_PRODUCT_ID,process.env.POLAR_AFRICA_PRODUCT_ID].filter((v):v is string=>!!v).map(v=>v.trim());
  return s?.id===subscriptionId && s.customerId===customerId && s.customer?.id===customerId && s.customer.externalId===userId &&
    (s.metadata?.user_id===undefined||s.metadata.user_id===userId) && products.includes(s.productId);
}
type Snapshot=NonNullable<Awaited<ReturnType<typeof getSubscriptionSnapshot>>>;
async function changePolar(userId:string,snap:Snapshot,mode:"cancel"|"resume",assertUnchanged:()=>Promise<void>) {
  const subscriptionId=snap.providerSubscriptionId,customerId=snap.providerCustomerId;
  if(!uuid(subscriptionId)||!uuid(customerId)||!polarEnvironmentAllowed()) return unknown();
  try {
    const polar=getPolarClient();
    const owned=async()=>{const s=await polar.subscriptions.get({id:subscriptionId!});
      if(!ownsPolar(s,userId,subscriptionId!,customerId!)) return null;return s;};
    let actual=await owned();
    if(!actual) return unknown();
    if(mode==="resume") {
      const end=iso(snap.periodEnd);
      if(!snap.canceledAt||snap.plan!=="builder"||snap.status!=="active"||!end||Date.parse(end)<=Date.now()||
        iso(actual.currentPeriodEnd)!==end||actual.status!=="active"||typeof actual.cancelAtPeriodEnd!=="boolean") return unknown();
    } else if(!["active","trialing","past_due","canceled"].includes(actual.status)||typeof actual.cancelAtPeriodEnd!=="boolean") return unknown();
    const desired=mode==="cancel";
    if(actual.cancelAtPeriodEnd!==desired&&!(desired&&actual.status==="canceled")) {
      await assertUnchanged();
      await polar.subscriptions.update({id:subscriptionId!,subscriptionUpdate:{cancelAtPeriodEnd:desired}});
      actual=await owned();
    }
    if(!actual||(desired?!(actual.cancelAtPeriodEnd===true||actual.status==="canceled"):
      !(actual.status==="active"&&actual.cancelAtPeriodEnd===false&&iso(actual.currentPeriodEnd)===iso(snap.periodEnd)))) return held();
    // Marker-only conditional write. Provider scheduling must never grant new
    // entitlement, change its paid interval, or overwrite a changed canonical row.
    const canceledAt=desired?snap.canceledAt||new Date().toISOString():null;
    if(canceledAt!==snap.canceledAt) {
      const update=await createAdminClient().from("subscriptions").update({canceled_at:canceledAt})
        .eq("user_id",userId).eq("provider","polar").eq("provider_subscription_id",subscriptionId)
        .eq("provider_customer_id",customerId).eq("updated_at",snap.updatedAt)
        .select("user_id").maybeSingle();
      if(update.error||update.data?.user_id!==userId) return held();
    } else await assertUnchanged();
    return json({ok:true,mode,accessUntil:snap.periodEnd,message:desired
      ?"Polar confirmed renewal stopped. Your existing recorded paid period is unchanged."
      :"Polar confirmed renewal is scheduled. Your existing recorded paid period is unchanged."});
  } catch {return held();}
}
export async function POST(request:Request) {
  const origin=request.headers.get("origin");
  if(origin&&origin!==new URL(request.url).origin) return json({ok:false,error:"Invalid request origin."},403);
  const supabase=await createClient();
  const {data:{user},error}=await supabase.auth.getUser();
  if(error||!user||!uuid(user.id)) return json({ok:false,error:"Unauthorized"},401);
  const body=await request.json().catch(()=>null);
  const mode=body?.mode;
  if(!["cancel","resume","pause"].includes(mode)) return json({ok:false,error:"Invalid billing action."},400);
  // A UI "pause" must not manufacture Builder/processing or erase a provider.
  // Use verified provider cancellation to stop future charges instead.
  if(mode==="pause") return json({ok:false,error:"Use Cancel to request stopping renewal without removing your existing paid period."},409);
  let snap:Awaited<ReturnType<typeof getSubscriptionSnapshot>>;
  try{snap=await getSubscriptionSnapshot(user.id,true);}catch{return json({ok:false,error:"Protected billing record could not be read."},503);}
  if(!snap?.provider||!snap.providerSubscriptionId||!iso(snap.updatedAt)) return unknown();
  const original=snap;
  const assertUnchanged=async()=>{const fresh=await getSubscriptionSnapshot(user.id,true);
    if(!fresh||fresh.updatedAt!==original.updatedAt||fresh.provider!==original.provider||
      fresh.providerSubscriptionId!==original.providerSubscriptionId||fresh.providerCustomerId!==original.providerCustomerId)
      throw Error("canonical subscription changed");};
  if(snap.provider==="paystack") {
    if(mode==="resume") return json({ok:false,error:paystackPaymentsPaused()?"Paystack subscription renewal is temporarily paused.":"Paystack renewal reactivation requires verified payment reconciliation."},paystackPaymentsPaused()?503:409);
    if(!user.email||!user.email_confirmed_at||!snap.providerCustomerId) return unknown();
    try {
      const result=await cancelPaystackAccount({userId:user.id,email:user.email.trim().toLowerCase(),subscriptionCode:snap.providerSubscriptionId,
        customerCode:snap.providerCustomerId,periodEnd:snap.periodEnd,existingCanceledAt:snap.canceledAt,canonicalUpdatedAt:snap.updatedAt!,assertUnchanged});
      return json({ok:true,mode:"cancel",accessUntil:result.accessUntil,message:result.periodKnown
        ?"Paystack confirmed renewal stopped. Your existing recorded paid period is unchanged."
        :"Paystack confirmed renewal stopped. Contact support to verify your remaining paid period."});
    }catch{return json({ok:false,error:"Paystack cancellation could not be confirmed in BuildMind. Do not retry or assume renewal stopped; contact support."},503);}
  }
  if(snap.provider==="polar") return changePolar(user.id,snap,mode,assertUnchanged);
  return unknown();
}
