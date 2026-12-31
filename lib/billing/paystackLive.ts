/** Provider-specific portable production identity and independent release gates. */
import { canonicalProductionRequestAllowed,portablePolarLiveRequested } from "./polarLive";
import { portablePolarSandboxRequested } from "./polarPreview";
const APP="https://buildmind.live",DB="https://dkzucweuzvutxmilpxbd.supabase.co";
function exactOrigin(v:string|undefined):string|null{
 try{const u=new URL(v??"");return u.protocol==="https:"&&!u.username&&!u.password&&!u.port&&u.pathname==="/"&&!u.search&&!u.hash?u.origin:null;}catch{return null;}
}
export function portablePaystackLiveRequested():boolean{
 const e=process.env;
 // Never accidentally fall into the legacy admission path if production
 // markers are removed but the canonical Hostless identity remains.
 return portablePolarLiveRequested() || Boolean(e.BUILDMIND_PAYSTACK_PRODUCTION_MODE?.trim()) ||
   (!e.VERCEL_ENV?.trim()&&e.RENDER!=="true"&&exactOrigin(e.APP_URL)===APP&&exactOrigin(e.NEXT_PUBLIC_SUPABASE_URL)===DB);
}
export function portablePaystackRuntimeValid():boolean{
 const e=process.env;
 return e.BUILDMIND_PAYSTACK_PRODUCTION_MODE==="1"&&!e.VERCEL_ENV?.trim()&&e.RENDER!=="true"&&
   !portablePolarSandboxRequested()&&e.POLAR_SERVER?.trim()!=="sandbox"&&
   exactOrigin(e.APP_URL)===APP&&exactOrigin(e.NEXT_PUBLIC_APP_URL)===APP&&
   exactOrigin(e.BUILDMIND_PAYSTACK_PRODUCTION_APP_ORIGIN)===APP&&
   exactOrigin(e.NEXT_PUBLIC_SUPABASE_URL)===DB&&exactOrigin(e.PAYSTACK_PRODUCTION_SUPABASE_ORIGIN)===DB&&
   !e.PAYSTACK_TEST_QA_USER_ID?.trim();
}
/** Existing signed payment receipts and reconciliation must continue after
 * new checkout is closed. Only the explicit emergency flag or unqualified
 * Paystack processing/runtime holds authoritative delivery for retry. */
export function portablePaystackProcessingAdmitted():boolean{
 const e=process.env;
 return portablePaystackRuntimeValid()&&e.PAYSTACK_PAYMENT_PAUSED==="false"&&
   e.PAYSTACK_PROVIDER_MODE==="live"&&Boolean(e.PAYSTACK_SECRET_KEY?.trim().startsWith("sk_live_"))&&
   (e.PAYSTACK_SECRET_KEY?.trim().length??0)>=12&&
   e.BUILDMIND_PAYSTACK_LIVE_PROCESSING==="1"&&e.BUILDMIND_PAYSTACK_HOSTLESS_INGRESS_VERIFIED==="1"&&
   e.BUILDMIND_PAYSTACK_LIFECYCLE_QUALIFIED==="1";
}
export function portablePaystackCheckoutAdmitted():boolean{
 return portablePaystackProcessingAdmitted()&&process.env.BUILDMIND_PAYSTACK_LIVE_CHECKOUT==="1";
}
export function portablePaystackRequestAllowed(req:Request,browser:boolean):boolean{
 return portablePaystackRuntimeValid()&&canonicalProductionRequestAllowed(req,browser,process.env.BUILDMIND_PAYSTACK_HOSTLESS_INGRESS_VERIFIED==="1");
}
export const PORTABLE_PAYSTACK_ORIGIN=APP;
