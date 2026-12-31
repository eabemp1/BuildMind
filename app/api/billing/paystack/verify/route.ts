import { portablePaystackTestRequested,portablePaystackTestRequestAllowed } from "@/lib/billing/paystackTest";
import { portablePaystackLiveRequested,portablePaystackRequestAllowed } from "@/lib/billing/paystackLive";
import { NextRequest,NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getClientIp,rateLimitAsync } from "@/lib/server/rateLimit";
import { paystackPaymentsPaused,PAYSTACK_VERIFICATION_PAUSED_MESSAGE } from "@/lib/billing/paystackPause";
import { providerConfig,settleReference,readMomoReceipt,ref,PaymentHeld } from "@/lib/billing/paystackReceipts";

import { momoReference } from "@/lib/billing/paystackMomoGate";

const json=(body:object,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"no-store"}});
export async function POST(req:NextRequest) {
  if(paystackPaymentsPaused()) return json({ok:false,error:PAYSTACK_VERIFICATION_PAUSED_MESSAGE},503);
  if((portablePaystackLiveRequested()&&!portablePaystackRequestAllowed(req,true))||(portablePaystackTestRequested()&&!portablePaystackTestRequestAllowed(req,true))) return json({ok:false,error:"Invalid request origin."},403);
  try {
    const ip=await rateLimitAsync("paystack-verify:ip:"+getClientIp(req),30,15*60*1000,{failClosed:true});
    if(!ip.ok) return json({ok:false,error:"Too many verification attempts."},429);
    const supabase=await createClient();
    const {data:{user},error}=await supabase.auth.getUser();
    if(error||!user?.id||!user.email) return json({ok:false,error:"Not authenticated"},401);
    const limit=await rateLimitAsync("paystack-verify:user:"+user.id,10,15*60*1000,{failClosed:true});
    if(!limit.ok) return json({ok:false,error:"Too many verification attempts."},429);
    const body=await req.json().catch(()=>null);
    const reference=ref(body?.reference);
    if(!reference) return json({ok:false,error:"A valid reference is required."},400);
    const config=providerConfig();
    if(!config) return json({ok:false,error:PAYSTACK_VERIFICATION_PAUSED_MESSAGE},503);
    const result=momoReference(reference)?await readMomoReceipt(config,reference,user.id):await settleReference(config,reference,user.id);
    if(result==="applied"||result==="duplicate_active") return json({ok:true,plan:"builder",reference});
    if(result==="pending"&&momoReference(reference))return json({ok:false,reference,error:"Waiting for verified payment confirmation. If your wallet was debited, do not pay again. Check again or contact support with this reference."},503);
    if(result==="test_recorded") return json({ok:true,test:true,reference,plan:"free",message:"Test receipt recorded; no live entitlement granted."});
    if(["duplicate","historical","revoked"].includes(result)) return json({ok:false,reference,error:"Payment recorded, but this is not a current paid period. Contact support; do not pay again."},409);
    return json({ok:false,error:PAYSTACK_VERIFICATION_PAUSED_MESSAGE},503);
  } catch(err) {
    if(err instanceof PaymentHeld && err.reason==="ownership_mismatch") return json({ok:false,error:"Payment reference not verified for this account."},403);
    return json({ok:false,error:PAYSTACK_VERIFICATION_PAUSED_MESSAGE},503);
  }
}
