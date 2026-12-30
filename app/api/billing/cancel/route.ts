import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSubscriptionSnapshot } from "@/lib/billing/server";
import { getPolarClient } from "@/lib/billing/polar";
import { paystackPaymentsPaused } from "@/lib/billing/paystackPause";
import { cancelPaystackAccount,uuid } from "@/lib/billing/paystackReceipts";
import type { Subscription } from "@polar-sh/sdk/models/components/subscription";

const json=(body:object,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"no-store"}});
const unknown=()=>json({ok:false,error:"No verified recurring subscription could be identified. Contact support; renewal has not been confirmed stopped."},409);
function polarEnvironmentAllowed(userId:string):boolean {
  const server=process.env.POLAR_SERVER?.trim()||"production";
  if(server==="production") return true;
  if(server!=="sandbox"||userId!==process.env.POLAR_SANDBOX_QA_USER_ID?.trim()) return false;
  try {
    const u=new URL(process.env.NEXT_PUBLIC_SUPABASE_URL??"");
    return u.protocol==="https:"&&!u.username&&!u.password&&u.pathname==="/"&&!u.search&&!u.hash&&u.origin===process.env.POLAR_SANDBOX_SUPABASE_ORIGIN?.trim();
  } catch{return false;}
}
function ownsPolar(s:Subscription,userId:string,subscriptionId:string,customerId:string):boolean {
  const products=[process.env.POLAR_BUILDER_PRODUCT_ID,process.env.POLAR_AFRICA_PRODUCT_ID].filter((v):v is string=>!!v).map(v=>v.trim());
  return s?.id===subscriptionId && s.customerId===customerId && s.customer?.id===customerId && s.customer.externalId===userId &&
    (s.metadata?.user_id===undefined||s.metadata.user_id===userId) && products.includes(s.productId);
}
async function cancelPolar(userId:string,snap:NonNullable<Awaited<ReturnType<typeof getSubscriptionSnapshot>>>) {
  const subscriptionId=snap.providerSubscriptionId,customerId=snap.providerCustomerId;
  if(!uuid(subscriptionId)||!uuid(customerId)||!polarEnvironmentAllowed(userId)) return unknown();
  try {
    const polar=getPolarClient();
    const actual=await polar.subscriptions.get({id:subscriptionId!});
    if(!ownsPolar(actual,userId,subscriptionId!,customerId!)) return unknown();
    if(!actual.cancelAtPeriodEnd&&actual.status!=="canceled") {
      if(!["active","trialing","past_due"].includes(actual.status)) return unknown();
      const updated=await polar.subscriptions.update({id:subscriptionId!,subscriptionUpdate:{cancelAtPeriodEnd:true}});
      if(!ownsPolar(updated,userId,subscriptionId!,customerId!)||(!updated.cancelAtPeriodEnd&&updated.status!=="canceled"))
        return json({ok:false,error:"Polar did not confirm renewal stopped. Check billing status before retrying."},502);
    }
    // Only a verified provider response confirms stopping renewal; the
    // authenticated #192 lifecycle webhook remains the entitlement writer.
    return json({ok:true,mode:"cancel",pending:true,accessUntil:snap.periodEnd,message:"Polar confirmed renewal stopped. Your existing paid period is unchanged; billing status will update after confirmation."},202);
  } catch {
    return json({ok:false,error:"Polar cancellation could not be confirmed. Do not assume renewal stopped; contact support."},502);
  }
}
export async function POST(request:Request) {
  const origin=request.headers.get("origin");
  if(origin&&origin!==new URL(request.url).origin) return json({ok:false,error:"Invalid request origin."},403);
  const supabase=await createClient();
  const {data:{user},error}=await supabase.auth.getUser();
  if(error||!user) return json({ok:false,error:"Unauthorized"},401);
  const body=await request.json().catch(()=>({}));
  const mode=body?.mode??"cancel";
  if(!["cancel","resume","pause"].includes(mode)) return json({ok:false,error:"Invalid billing action."},400);
  // A UI "pause" must not manufacture Builder/processing or erase a provider.
  // Use verified provider cancellation to stop future charges instead.
  if(mode==="pause") return json({ok:false,error:"Use Cancel to request stopping renewal without removing your existing paid period."},409);
  let snap:Awaited<ReturnType<typeof getSubscriptionSnapshot>>;
  try{snap=await getSubscriptionSnapshot(user.id);}catch{return json({ok:false,error:"Protected billing record could not be read."},503);}
  if(!snap?.provider||!snap.providerSubscriptionId) return unknown();
  if(snap.provider==="paystack") {
    if(mode==="resume") return json({ok:false,error:paystackPaymentsPaused()?"Paystack subscription renewal is temporarily paused.":"Paystack renewal reactivation requires verified payment reconciliation."},paystackPaymentsPaused()?503:409);
    if(!user.email||!snap.providerCustomerId) return unknown();
    try {
      const result=await cancelPaystackAccount({userId:user.id,email:user.email.trim().toLowerCase(),subscriptionCode:snap.providerSubscriptionId,
        customerCode:snap.providerCustomerId,periodEnd:snap.periodEnd,existingCanceledAt:snap.canceledAt});
      return json({ok:true,mode:"cancel",accessUntil:result.accessUntil,message:result.periodKnown
        ?"Paystack confirmed renewal stopped. Your existing recorded paid period is unchanged."
        :"Paystack confirmed renewal stopped. Contact support to verify your remaining paid period."});
    }catch{return json({ok:false,error:"Paystack cancellation could not be confirmed in BuildMind. Do not retry or assume renewal stopped; contact support."},503);}
  }
  if(snap.provider==="polar") {
    // Re-enabling collections is not qualified while this base's Polar checkout
    // and receipt path are held. #192 release must independently review resume.
    if(mode==="resume") return json({ok:false,error:"Polar renewal reactivation is held until verified billing release."},409);
    return cancelPolar(user.id,snap);
  }
  return unknown();
}
