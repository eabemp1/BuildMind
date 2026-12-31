/**
 * Emergency Paystack hold. Server-only, deliberately paused by default.
 * Do not set the literal false until the shared payment-receipt paths are qualified.
 * Does not cancel subscriptions, disable merchant-side renewal, or revoke keys.
 */
import { portablePolarLiveConfig, portablePolarLiveRequested } from "./polarLive";
import { portablePolarSandboxRequested } from "./polarPreview";

export function paystackPaymentsPaused(): boolean {
  if (portablePolarSandboxRequested() || process.env.POLAR_SERVER?.trim() === "sandbox") return true;
  if (portablePolarLiveRequested()) return !portablePaystackLiveAdmitted();
  return process.env.PAYSTACK_PAYMENT_PAUSED !== "false";
}
/** Portable production is a distinct release gate, not an opt-out of the old
 * emergency flag. Polar's independent ingress and catalog remain unchanged. */
export function portablePaystackLiveAdmitted(): boolean {
  const e=process.env;
  return Boolean(portablePolarLiveConfig() &&
    e.PAYSTACK_PAYMENT_PAUSED==="false" &&
    e.PAYSTACK_PROVIDER_MODE==="live" && e.PAYSTACK_SECRET_KEY?.trim().startsWith("sk_live_") &&
    (e.PAYSTACK_SECRET_KEY?.trim().length??0)>=12 && !e.PAYSTACK_TEST_QA_USER_ID?.trim() &&
    e.BUILDMIND_PAYSTACK_LIVE_CHECKOUT==="1" &&
    e.BUILDMIND_PAYSTACK_HOSTLESS_INGRESS_VERIFIED==="1" &&
    e.BUILDMIND_PAYSTACK_LIFECYCLE_QUALIFIED==="1");
}
export const PAYSTACK_CHECKOUT_PAUSED_MESSAGE =
  "Paystack checkout is temporarily paused. Please do not start another payment.";
export const PAYSTACK_VERIFICATION_PAUSED_MESSAGE =
  "Paystack payment verification is temporarily paused. If you already paid, do not pay again; contact support.";

// During the hold, retain provider retries for any payment/entitlement lifecycle
// event, including refund/dispute events the old projector cannot safely handle.
export function holdPaystackEvent(eventName: string): boolean {
  return /^(charge\.|subscription\.|invoice\.|refund\.|dispute\.)/.test(eventName);
}
