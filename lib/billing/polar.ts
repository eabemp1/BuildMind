import { Polar } from "@polar-sh/sdk";
import { tierPriceCents } from "./regionalPricing";
import { polarSandboxRequested, polarSandboxConfig, polarSandboxAccessToken, isPolarSandboxCheckoutUrl } from "./polarPreview";

/**
 * lib/billing/polar.ts — Polar.sh client (Merchant of Record)
 *
 * Live checkout remains held. Only explicit isolated Sandbox checkout is
 * admitted. Existing verified production cancellation uses the live client;
 * Ghana/GHS stays on its separately held Paystack path.
 *
 * Env vars required (already set up per your Polar dashboard):
 *   POLAR_ACCESS_TOKEN — existing production organization token (cancel only)
 *   POLAR_SERVER — explicit sandbox or production; legacy missing = production cancel
 *   Sandbox uses dedicated POLAR_SANDBOX_* credentials and independent pins; see
 *   polarPreview.ts and docs/polar-entitlement-rollout.md.
 */

let _polar: { client: Polar; server: "sandbox"|"production"; token: string } | null = null;

export function getPolarClient(): Polar {
  const server=process.env.POLAR_SERVER?.trim();
  const sandbox=polarSandboxRequested();
  if(sandbox && !polarSandboxConfig())
    throw new Error("[polar] Polar Sandbox must be explicit and use the pinned staging origins and dedicated credentials");
  if(!sandbox && server && server!=="production")
    throw new Error("[polar] Unrecognized billing server");
  const target=sandbox?"sandbox":"production";
  const accessToken=sandbox?polarSandboxAccessToken():process.env.POLAR_ACCESS_TOKEN?.trim();
  if(!accessToken) throw new Error("[polar] Required access token is not configured");
  // Never reuse a cached live client after switching a test environment.
  if(_polar?.server===target&&_polar.token===accessToken) return _polar.client;
  const client=new Polar({accessToken,server:target});
  _polar={client,server:target,token:accessToken};
  return client;
}

export type CreatePolarCheckoutParams = {
  userId: string;
  email: string;
  successUrl: string;
  /** USD price in cents to charge THIS checkout. */
  amountCents: number;
  plan: string;
  isFoundingMember: boolean;
  /** Regional tier; "africa" prefers POLAR_AFRICA_PRODUCT_ID (see below). */
  priceTier?: "standard" | "africa";
};

/** Sandbox-only paid-first checkout. The provider's actual fixed CADENCE and
 * price must agree with BuildMind's standard quote; never send an ad-hoc
 * override or open a live checkout through this helper. */
export async function createPolarCheckout(params: CreatePolarCheckoutParams) {
  if(!polarSandboxRequested()) throw new Error("[polar] Live checkout remains held");
  const cfg=polarSandboxConfig();
  const expected=tierPriceCents("standard",false,"builder");
  if(!cfg||params.userId!==cfg.qaUserId||params.successUrl!==cfg.appOrigin+"/upgrade"||
     params.amountCents!==expected||params.plan!=="builder"||params.isFoundingMember||params.priceTier!=="standard")
    throw new Error("[polar] Sandbox checkout owner, origin, quote or product mismatch");
  const polar=getPolarClient();
  const product=await polar.products.get({id:cfg.productId});
  const record=product as unknown as Record<string,unknown>;
  const prices=Array.isArray(record.prices)?record.prices:[];
  const active=prices.filter((price:unknown)=>price&&typeof price==="object"&&(price as Record<string,unknown>).isArchived===false);
  const price=active[0] as Record<string,unknown>|undefined;
  if(record.id!==cfg.productId||record.isArchived!==false||record.isRecurring!==true||
     record.recurringInterval!=="month"||record.recurringIntervalCount!==1||
     active.length!==1||prices.some((v:unknown)=>!v||typeof v!=="object"||typeof(v as Record<string,unknown>).isArchived!=="boolean")||
     price?.amountType!=="fixed"||price.priceAmount!==expected||price.priceCurrency!=="usd")
    throw new Error("[polar] Sandbox catalog price is not verified");
  const checkout=await polar.checkouts.create({
    products:[cfg.productId],allowTrial:false,allowDiscountCodes:false,customerEmail:params.email,
    externalCustomerId:params.userId,successUrl:params.successUrl+"?checkout_id={CHECKOUT_ID}",
    metadata:{user_id:params.userId,plan:"builder",founding_member:false,price_tier:"standard"},
  });
  if(!isPolarSandboxCheckoutUrl(checkout.url)) throw new Error("[polar] Unverified Sandbox checkout URL");
  return checkout;
}
