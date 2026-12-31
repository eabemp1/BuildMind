/**
 * Emergency Paystack hold. Server-only, deliberately paused by default.
 * Do not set the literal false until the shared payment-receipt paths are qualified.
 * Does not cancel subscriptions, disable merchant-side renewal, or revoke keys.
 */
import { portablePaystackTestRequested,portablePaystackTestConfig } from "./paystackTest";
import { portablePaystackLiveRequested,portablePaystackProcessingAdmitted } from "./paystackLive";
import { portablePolarSandboxRequested } from "./polarPreview";

export function paystackPaymentsPaused(): boolean {
  if (portablePolarSandboxRequested() || process.env.POLAR_SERVER?.trim() === "sandbox") return true;
  if (portablePaystackLiveRequested()) return !portablePaystackProcessingAdmitted();
  if (portablePaystackTestRequested()&&!portablePaystackTestConfig()) return true;
  return process.env.PAYSTACK_PAYMENT_PAUSED !== "false";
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
