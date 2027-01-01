/** Read-only view of the existing checkout deployment gates. Never calls a
 * payment provider, reserves quota/checkout, reads subscriptions, or returns
 * provider tokens/product IDs, prices, owner IDs or deployment details.
 * A "check" option is not a quote or promise of checkout admission. */
import type { CheckoutAvailability } from "./checkoutAvailability";
import { paystackPaymentsPaused } from "./paystackPause";
import { portablePolarLiveConfig,portablePolarLiveRequested,portablePolarLiveRequestAllowed } from "./polarLive";
import { isPolarSandboxContext,polarSandboxCheckoutOrigin,polarSandboxProductId,portablePolarRequestOriginAllowed,portablePolarSandboxRequested } from "./polarPreview";
import { configuredQuote,providerConfig,uuid } from "./paystackReceipts";
import { effectiveTier,normalizeCountryCode } from "./regionalPricing";

type Buyer={id:string;email?:string|null;email_confirmed_at?:string|null};
const unavailable:CheckoutAvailability={paystack:"unavailable",polar:"unavailable"};
function callbackOriginConfigured():boolean {
 try{const u=new URL(process.env.APP_URL??process.env.NEXT_PUBLIC_APP_URL??"");
 return u.protocol==="https:"&&!u.username&&!u.password&&u.pathname==="/"&&!u.search&&!u.hash;
 }catch{return false;}
}
/** GET has no browser Origin on most same-origin requests. Use the same
 * existing runtime/host verification without requiring a POST-only Origin;
 * if an Origin is present it must match. Checkout still rechecks the real POST. */
function originMatchesIfSupplied(req:Request,origin:string){const supplied=req.headers.get("origin");return supplied===null||supplied===origin;}
export function checkoutAvailability(req:Request,buyer:Buyer):CheckoutAvailability {
 if(!uuid(buyer.id)||typeof buyer.email!=="string"||!buyer.email.trim())return unavailable;
 try{
  const paused=paystackPaymentsPaused();
  const base:CheckoutAvailability={paystack:paused?"paused":"unavailable",polar:"unavailable"};
  // Match checkout route precedence, including typo/mixed-mode fail-closed.
  if(portablePolarLiveRequested()){
   const live=portablePolarLiveConfig();
   if(live?.checkoutEnabled&&paused&&buyer.email_confirmed_at&&originMatchesIfSupplied(req,live.origin)&&portablePolarLiveRequestAllowed(req,false))return {...base,polar:"check"};
   return base;
  }
  if(isPolarSandboxContext()){
   const origin=polarSandboxCheckoutOrigin(),product=polarSandboxProductId();
   if(!origin||!uuid(product)||buyer.id!==process.env.POLAR_SANDBOX_QA_USER_ID?.trim()||!originMatchesIfSupplied(req,origin))return base;
   const ingress=portablePolarSandboxRequested()?portablePolarRequestOriginAllowed(req,origin,false):new URL(req.url).origin===origin;
   return ingress?{...base,polar:"test"}:base;
  }
  if(paused)return base;
  const cfg=providerConfig();
  if(!cfg||!callbackOriginConfigured()||(cfg.mode==="test"&&cfg.qaUserId!==buyer.id))return base;
  // The only selectable local option explicitly requests GH. A non-GH
  // existing geo header would reject that request in the current checkout route.
  const header=req.headers.get("x-vercel-ip-country");
  if(header&&normalizeCountryCode(header)!=="GH")return base;
  const trustedGeo=process.env.VERCEL==="1"||process.env.BUILDMIND_TRUSTED_VERCEL_GEO==="true";
  const tier=effectiveTier(trustedGeo?"GH":"");
  // Do not read owner subscription/founding state here. At least one server
  // catalog quote must be configured; exact per-buyer quote remains a checkout check.
  if(!configuredQuote(tier,false)&&!configuredQuote(tier,true))return base;
  return {...base,paystack:cfg.mode==="test"?"test":"check"};
 }catch{return unavailable;}
}
