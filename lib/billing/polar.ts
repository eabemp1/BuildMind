import { Polar } from "@polar-sh/sdk";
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

/**
 * createPolarCheckout — creates a checkout session for the Builder plan.
 *
 * FOUNDING DISCOUNT: uses Polar's ad-hoc price override at checkout time
 * (the `prices` param) instead of needing a second, separately-created
 * "founding" Product like Paystack required. This sets the price for THIS
 * checkout only.
 *
 * ⚠️ UNVERIFIED FOR RENEWALS: Polar's docs describe ad-hoc prices as
 * "temporary and specific to the checkout session," which is clear for the
 * FIRST charge, but I could not confirm from current docs whether a
 * recurring subscription's later renewals continue billing at that ad-hoc
 * amount or revert to the product's catalog price. This is the exact same
 * risk flagged for Paystack's plan codes. Recommend testing a founding
 * checkout in Polar's sandbox and watching what a simulated renewal charges
 * before your first real founding member converts through this path — if
 * renewals revert to full price, create a second, permanently-discounted
 * Product in the Polar dashboard instead (mirroring the Paystack approach)
 * and swap POLAR_BUILDER_PRODUCT_ID logic below to select between them.
 */
export async function createPolarCheckout(params: CreatePolarCheckoutParams) {
  const sandbox=polarSandboxRequested();
  // The shared one-outstanding-payable-checkout rule is not yet qualified.
  // Live cancellation can use getPolarClient, but no live checkout may call it.
  if(!sandbox) throw new Error("[polar] Live checkout remains held");
  const cfg=sandbox?polarSandboxConfig():null;
  if(sandbox && (!cfg||params.userId!==cfg.qaUserId||params.successUrl!==cfg.appOrigin+"/upgrade" ||
     params.plan!=="builder"||params.isFoundingMember||params.priceTier==="africa"))
    throw new Error("[polar] Sandbox checkout owner, origin or product mismatch");
  const polar = getPolarClient();
  // Regional tier: a dedicated Polar product keeps renewals at the regional
  // price (the safe, "big company" way). If it isn't configured we fall back
  // to a per-checkout price override on the main product (renewal behaviour
  // unverified, see note above) rather than failing the sale.
  const africaProductId = !sandbox && params.priceTier === "africa" ? process.env.POLAR_AFRICA_PRODUCT_ID?.trim() : undefined;
  const productId = sandbox ? cfg?.productId : africaProductId || process.env.POLAR_BUILDER_PRODUCT_ID?.trim();
  const needsOverride = !sandbox && (params.isFoundingMember || (params.priceTier === "africa" && !africaProductId));
  if (!productId) {
    throw new Error("[polar] POLAR_BUILDER_PRODUCT_ID is not set");
  }

  const checkout = await polar.checkouts.create({
    products: [productId],
    ...(needsOverride
      ? {
          prices: {
            [productId]: [
              {
                amountType: "fixed" as const,
                priceAmount: params.amountCents,
                priceCurrency: "usd",
              },
            ],
          },
        }
      : {}),
    ...(sandbox ? { allowTrial: false } : {}),
    customerEmail: params.email,
    externalCustomerId: params.userId,
    successUrl: `${params.successUrl}?checkout_id={CHECKOUT_ID}`,
    metadata: {
      user_id: params.userId,
      plan: params.plan,
      founding_member: params.isFoundingMember,
      price_tier: params.priceTier ?? "standard",
    },
  });

  if(sandbox && !isPolarSandboxCheckoutUrl(checkout.url)) throw new Error("[polar] Unverified Sandbox checkout URL");
  return checkout;
}
