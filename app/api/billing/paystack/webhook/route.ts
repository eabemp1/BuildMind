import { portablePaystackTestRequested,portablePaystackTestRequestAllowed } from "@/lib/billing/paystackTest";
import { portablePaystackLiveRequested,portablePaystackRequestAllowed } from "@/lib/billing/paystackLive";
import { NextResponse } from "next/server";
import { paystackPaymentsPaused, holdPaystackEvent } from "@/lib/billing/paystackPause";
import { verifyPaystackSignature, boundedWebhookBody } from "@/lib/billing/paystackSignature";
import { providerConfig, obj, ref, settleReference, settleMomoCharge, processLifecycle, processAdjustment, PaymentHeld } from "@/lib/billing/paystackReceipts";
import { logError } from "@/lib/server/logger";

import { momoReference } from "@/lib/billing/paystackMomoGate";

const json=(body:object,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"no-store"}});
const held=()=>json({ok:false,error:"Paystack payment processing requires verification; retry later."},503);

export async function POST(request:Request) {
  if(!process.env.PAYSTACK_SECRET_KEY && !process.env.PAYSTACK_WEBHOOK_SECRET && !process.env.PAYSTACK_WEBHOOK_SIGNING_SECRET)
    return json({ok:false,error:"Paystack signing is not configured."},500);
  const raw=await boundedWebhookBody(request);
  if(!raw) return json({ok:false,error:"Invalid or oversized webhook body."},413);
  if(!verifyPaystackSignature(raw,request.headers)) return json({ok:false,error:"Invalid webhook signature."},401);
  let event:Record<string,unknown>;
  try { event=obj(JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(raw))); }
  catch { return json({ok:false,error:"Invalid JSON body."},400); }
  const name=typeof event.event==="string"?event.event.toLowerCase():"";
  if(!name) return json({ok:false,error:"Invalid event."},400);
  if(paystackPaymentsPaused()) {
    if(holdPaystackEvent(name)||name.startsWith("paymentrequest.")) return json({ok:false,error:"Paystack payment processing temporarily paused; retry later."},503);
    return json({ok:true,ignored:name});
  }
  // Preserve signed ping and retry semantics during the existing emergency hold.
  // Once receipt processing is admitted, only the exact Paystack ingress may project.
  if((portablePaystackLiveRequested()&&!portablePaystackRequestAllowed(request,false))||(portablePaystackTestRequested()&&!portablePaystackTestRequestAllowed(request,false))) return held();
  // Creation/active status is not proof of payment. No idempotency row, no
  // paid alert, no state write. The exact successful charge drives the receipt.
  if(name==="subscription.create"||name==="invoice.create"||name==="ping") return json({ok:true,ignored:name});
  const data=obj(event.data);
  try {
    const config=providerConfig();
    if(["charge.success","invoice.update","invoice.payment_failed","subscription.disable","subscription.not_renew","refund.processed","charge.dispute.resolve"].includes(name)){
      if(!config) return held();
      if(data.domain!==config.mode) return held();
      let result:string;
      if(name==="charge.success") {
        const reference=ref(data.reference);
        if(!reference) return held();
        const sc=typeof data.subscription_code==="string"?data.subscription_code:typeof obj(data.subscription).subscription_code==="string"?String(obj(data.subscription).subscription_code):undefined;
        result=momoReference(reference)?await settleMomoCharge(config,reference,data):await settleReference(config,reference,undefined,{transaction:data,subscriptionCode:sc});
      } else if(name==="invoice.update") {
        if(data.paid!==true||data.status!=="success") return json({ok:true,ignored:"invoice_not_paid"});
        const reference=ref(obj(data.transaction).reference);
        if(!reference) return held();
        result=await settleReference(config,reference,undefined,{invoice:data});
      } else if(name==="refund.processed"||name==="charge.dispute.resolve") {
        result=await processAdjustment(config,name==="refund.processed"?"refund":"dispute",data);
      } else { result=await processLifecycle(config,name,data); }
      if(["applied","duplicate_active","duplicate","historical","test_recorded","revoked","partial","terminal","nonterminal"].includes(result))
        return json({ok:true});
      // Authentic but unqualified or mismatched evidence is NOT acknowledged
      // as successful payment. No claim inserted; provider delivery is retryable.
      return held();
    }
    return json({ok:true,ignored:name});
  } catch(err) {
    if(!(err instanceof PaymentHeld)) logError("billing/paystack/receipt",new Error("Paystack receipt projection failed"));
    return held();
  }
}
