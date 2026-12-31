/** Separate opt-ins: turning off checkout must not drop signed receipts or
 * reversals for already issued Mobile Money payment references. */
import { portablePaystackProcessingAdmitted } from "./paystackLive";
import { portablePaystackTestConfig,portablePaystackTestRequested } from "./paystackTest";
export function momoProcessingAdmitted():boolean{
 const e=process.env;
 if(e.BUILDMIND_PAYSTACK_MOMO_PROCESSING!=="1")return false;
 if(portablePaystackTestRequested())return e.PAYSTACK_PAYMENT_PAUSED==="false"&&Boolean(portablePaystackTestConfig())&&e.BUILDMIND_PAYSTACK_MOMO_TEST==="1";
 return portablePaystackProcessingAdmitted()&&e.BUILDMIND_PAYSTACK_MOMO_LIFECYCLE_QUALIFIED==="1";
}
export function momoCheckoutAdmitted():boolean{
 return momoProcessingAdmitted()&&process.env.BUILDMIND_PAYSTACK_MOMO_CHECKOUT==="1";
}
export const momoReference=(v:unknown):v is string=>typeof v==="string"&&/^bm-momo-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
