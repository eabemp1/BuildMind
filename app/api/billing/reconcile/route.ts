import { portablePaystackTestRequested,portablePaystackTestRequestAllowed } from "@/lib/billing/paystackTest";
import { portablePaystackLiveRequested,portablePaystackRequestAllowed } from "@/lib/billing/paystackLive";
import { NextRequest,NextResponse } from "next/server";
import { paystackPaymentsPaused } from "@/lib/billing/paystackPause";
import { providerConfig,reconcilePending } from "@/lib/billing/paystackReceipts";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export const maxDuration=60;
const json=(body:object,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"no-store"}});
function authorized(req:NextRequest):boolean {
  const bearer=req.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  const secret=req.headers.get("x-cron-secret")??bearer;
  return Boolean(secret)&&secret===process.env.CRON_SECRET;
}
export async function POST(req:NextRequest) {
  if(!authorized(req)) return json({ok:false,error:"Unauthorized"},401);
  if(paystackPaymentsPaused()) return json({ok:false,error:"Paystack reconciliation temporarily paused."},503);
  if((portablePaystackLiveRequested()&&!portablePaystackRequestAllowed(req,false))||(portablePaystackTestRequested()&&!portablePaystackTestRequestAllowed(req,false))) return json({ok:false,error:"Invalid request origin."},403);
  const config=providerConfig();
  if(!config) return json({ok:false,error:"Paystack reconciliation not configured."},503);
  try {
    const result=await reconcilePending(config);
    return json({ok:result.held===0,...result},result.held?503:200);
  } catch { return json({ok:false,error:"Paystack reconciliation requires review."},503); }
}
export async function GET(req:NextRequest) { return POST(req); }
