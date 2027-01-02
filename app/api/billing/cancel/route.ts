import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSubscriptionSnapshot } from "@/lib/billing/server";
import { getPolarClient } from "@/lib/billing/polar";
import { hasPolarLiveBilling,isPolarSandboxContext,polarSandboxRequestAllowed,polarSandboxProductId,portablePolarSandboxRequested,polarSandboxCheckoutOrigin,portablePolarRequestOriginAllowed } from "@/lib/billing/polarPreview";
import { portablePolarLiveConfig,portablePolarLiveRequested,portablePolarLiveRequestAllowed } from "@/lib/billing/polarLive";
import { portablePaystackTestRequested } from "@/lib/billing/paystackTest";
import { portablePaystackLiveRequested,portablePaystackRequestAllowed } from "@/lib/billing/paystackLive";
import { paystackPaymentsPaused } from "@/lib/billing/paystackPause";
import { cancelPaystackAccount,uuid } from "@/lib/billing/paystackReceipts";
import type { Subscription } from "@polar-sh/sdk/models/components/subscription";

const json=(body:object,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"no-store"}});
const unknown=()=>json({ok:false,error:"No verified recurring subscription could be identified. Contact support; renewal has not been confirmed stopped."},503);
function polarEnvironmentAllowed(request:Request,userId:string,mode:"cancel"|"resume"):boolean {
  if(portablePolarLiveRequested()) return Boolean(portablePolarLiveConfig()&&portablePolarLiveRequestAllowed(request,true)&&(mode==="cancel"||hasPolarLiveBilling()));
  if(isPolarSandboxContext()) return polarSandboxRequestAllowed(request,userId);
  return (process.env.POLAR_SERVER?.trim()||"production")==="production" && (mode==="cancel"||hasPolarLiveBilling());
}
const iso=(v:unknown)=>{const d=v instanceof Date?v:typeof v==="string"?new Date(v):null;return d&&Number.isFinite(d.getTime())?d.toISOString():null;};
const held=()=>json({ok:false,error:"Subscription change could not be confirmed in BuildMind. Existing recorded paid access is unchanged; contact support to verify future billing. Do not assume renewal stopped or resumed."},503);
function ownsPolar(s:Subscription,userId:string,subscriptionId:string,customerId:string,preview:boolean):boolean {
  const products=[preview?polarSandboxProductId():process.env.POLAR_BUILDER_PRODUCT_ID,...(preview?[]:[process.env.POLAR_AFRICA_PRODUCT_ID])].filter((v):v is string=>!!v).map(v=>v.trim());
  return s?.id===subscriptionId && s.customerId===customerId && s.customer?.id===customerId && s.customer.externalId===userId &&
    (s.metadata?.user_id===undefined||s.metadata.user_id===userId) && products.includes(s.productId);
}
type Snapshot=NonNullable<Awaited<ReturnType<typeof getSubscriptionSnapshot>>>;
async function changePolar(request:Request,userId:string,snap:Snapshot,mode:"cancel"|"resume",assertUnchanged:()=>Promise<void>) {
  const subscriptionId=snap.providerSubscriptionId,customerId=snap.providerCustomerId;
  if(!uuid(subscriptionId)||!uuid(customerId)||!polarEnvironmentAllowed(request,userId,mode)) return unknown();
  try {
    const polar=getPolarClient();
    const owned=async()=>{const s=await polar.subscriptions.get({id:subscriptionId!});
      if(!ownsPolar(s,userId,subscriptionId!,customerId!,isPolarSandboxContext())) return null;return s;};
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
    // Protected Polar rows are writable only by the signed-event projector.
    // GET readback confirms the scheduling action, not a locally persisted
    // lifecycle event; generic modifiedAt has no proven webhook ordering.
    await assertUnchanged();
    const alreadyProjected=desired?(Boolean(snap.canceledAt)&&actual.cancelAtPeriodEnd===true&&actual.status!=="canceled"):!snap.canceledAt;
    if(alreadyProjected) return json({ok:true,mode,providerConfirmed:true,projectionPending:false,accessUntil:snap.periodEnd,
      message:"Polar scheduling is confirmed and matches your existing recorded subscription. Your paid period is unchanged."});
    return json({ok:true,mode,providerConfirmed:true,projectionPending:true,accessUntil:snap.periodEnd,
      message:desired?"Polar confirmed that renewal is stopped or scheduled to stop. BuildMind's subscription record is awaiting authoritative confirmation. Your recorded paid access is unchanged; do not repeat this request."
      :"Polar confirmed that renewal is scheduled. BuildMind's subscription record is awaiting authoritative confirmation. Your recorded paid access is unchanged; do not repeat this request."},202);
  } catch {return held();}
}
export async function POST(request:Request) {
  const origin=request.headers.get("origin");
  const actual=new URL(request.url).origin;
  const expected=portablePolarSandboxRequested()?polarSandboxCheckoutOrigin():null;
  if(portablePaystackLiveRequested()){
    if(!portablePaystackRequestAllowed(request,true)&&!(portablePolarLiveRequested()&&portablePolarLiveRequestAllowed(request,true)))return json({ok:false,error:"Invalid request origin."},403);
  } else if(expected&&actual!==expected) {
    // Only the pinned TLS-terminated Render path may translate its internal
    // Request.url. Require the exact browser Origin and verified proxy/runtime.
    if(origin!==expected||!portablePolarRequestOriginAllowed(request,expected,true))
      return json({ok:false,error:"Invalid request origin."},403);
  } else if(origin&&origin!==actual) return json({ok:false,error:"Invalid request origin."},403);
  // Direct requests retain the original exact-origin check. Missing/invalid
  // portable configuration remains held by the authenticated Sandbox gate below.
  const supabase=await createClient();
  const {data:{user},error}=await supabase.auth.getUser();
  if(error||!user||!uuid(user.id)) return json({ok:false,error:"Unauthorized"},401);
  const body=await request.json().catch(()=>null);
  const mode=body?.mode;
  if(!["cancel","resume","pause"].includes(mode)) return json({ok:false,error:"Invalid billing action."},400);
  // A UI "pause" must not manufacture Builder/processing or erase a provider.
  // Use verified provider cancellation to stop future charges instead.
  if(mode==="pause") return json({ok:false,error:"Use Cancel to request stopping renewal without removing your existing paid period."},409);
  if(isPolarSandboxContext()&&!polarSandboxRequestAllowed(request,user.id)) return held();
  // Test-mode provider lifecycle is qualified separately from live account
  // customer cancellation; no live merchant action from any test fixture.
  if(portablePaystackTestRequested()) return held();
  let snap:Awaited<ReturnType<typeof getSubscriptionSnapshot>>;
  try{snap=await getSubscriptionSnapshot(user.id,true);}catch{return json({ok:false,error:"Protected billing record could not be read."},503);}
  if(snap?.provider==="paystack_momo"&&!snap.providerSubscriptionId)return json({ok:false,error:"Mobile Money is a one-time payment with no automatic renewal. Renew manually after your paid period ends."},409);
  if(!snap?.provider||!snap.providerSubscriptionId||!iso(snap.updatedAt)) return unknown();
  const original=snap;
  const assertUnchanged=async()=>{const fresh=await getSubscriptionSnapshot(user.id,true);
    if(!fresh||fresh.updatedAt!==original.updatedAt||fresh.provider!==original.provider||
      fresh.providerSubscriptionId!==original.providerSubscriptionId||fresh.providerCustomerId!==original.providerCustomerId)
      throw Error("canonical subscription changed");};
  if(snap.provider==="paystack") {
    // Preview is a separate Polar Sandbox; never contact the live Ghana merchant.
    if(isPolarSandboxContext()) return held();
    // A qualified Paystack runtime can cancel independently of Polar. Keep
    // the pre-existing canonical Polar ingress cancellation compatibility
    // while Paystack remains held during migration. Neither allows grants.
    if(portablePaystackLiveRequested()&&!portablePaystackRequestAllowed(request,true)&&!(portablePolarLiveRequested()&&portablePolarLiveRequestAllowed(request,true)))return held();
    if(mode==="resume") return json({ok:false,error:paystackPaymentsPaused()?"Paystack subscription renewal is temporarily paused.":"Paystack renewal reactivation requires verified payment reconciliation."},503);
    if(!user.email||!user.email_confirmed_at||!snap.providerCustomerId) return unknown();
    try {
      const result=await cancelPaystackAccount({userId:user.id,email:user.email.trim().toLowerCase(),subscriptionCode:snap.providerSubscriptionId,
        customerCode:snap.providerCustomerId,periodEnd:snap.periodEnd,existingCanceledAt:snap.canceledAt,canonicalUpdatedAt:snap.updatedAt!,assertUnchanged});
      return json({ok:true,mode:"cancel",accessUntil:result.accessUntil,message:result.periodKnown
        ?"Paystack confirmed renewal stopped. Your existing recorded paid period is unchanged."
        :"Paystack confirmed renewal stopped. Contact support to verify your remaining paid period."});
    }catch{return json({ok:false,error:"Paystack cancellation could not be confirmed in BuildMind. Do not retry or assume renewal stopped; contact support."},503);}
  }
  if(snap.provider==="polar") return changePolar(request,user.id,snap,mode,assertUnchanged);
  return unknown();
}
