/** Read-only configuration view; no provider or subscription query. */
import type { CheckoutAvailability,CheckoutOptionState } from "./checkoutAvailability";
import { paystackPaymentsPaused } from "./paystackPause";
import { portablePolarLiveConfig,portablePolarLiveRequestAllowed } from "./polarLive";
import { isPolarSandboxContext,polarSandboxCheckoutOrigin,polarSandboxProductId,portablePolarRequestOriginAllowed,portablePolarSandboxRequested } from "./polarPreview";
import { configuredQuote,providerConfig,uuid } from "./paystackReceipts";
import { effectiveTier,normalizeCountryCode } from "./regionalPricing";
import {portablePaystackLiveRequested,portablePaystackCheckoutAdmitted,portablePaystackRequestAllowed,PORTABLE_PAYSTACK_ORIGIN} from "./paystackLive";
import {portablePaystackTestRequested,portablePaystackTestConfig,portablePaystackTestRequestAllowed} from "./paystackTest";
import {momoCheckoutAdmitted} from "./paystackMomoGate";
type Buyer={id:string;email?:string|null;email_confirmed_at?:string|null};
const unavailable:CheckoutAvailability={paystack:"unavailable",polar:"unavailable"};
function callbackOriginConfigured():boolean {
 try{const u=new URL(process.env.APP_URL??process.env.NEXT_PUBLIC_APP_URL??"");
 return u.protocol==="https:"&&!u.username&&!u.password&&u.pathname==="/"&&!u.search&&!u.hash;
 }catch{return false;}
}
function originMatchesIfSupplied(req:Request,origin:string){const supplied=req.headers.get("origin");return supplied===null||supplied===origin;}
function catalog(country:string){const t=effectiveTier(country);return Boolean(configuredQuote(t,false)||configuredQuote(t,true));}
function methods(base:CheckoutAvailability,card:boolean,momo:boolean,mode:"check"|"test"):CheckoutAvailability{
 if(!card&&!momo)return base;
 return {...base,paystack:mode,paystackCard:card?mode:base.paystack,paystackMomo:momo?mode:base.paystack};
}
export function checkoutAvailability(req:Request,buyer:Buyer):CheckoutAvailability {
 if(!uuid(buyer.id)||typeof buyer.email!=="string"||!buyer.email.trim())return unavailable;
 try{
  const paused=paystackPaymentsPaused();
  const base:CheckoutAvailability={paystack:paused?"paused":"unavailable",polar:"unavailable"};
  // The actual checkout endpoint selects the independent canonical gates first.
  if(portablePaystackLiveRequested()){
   const live=portablePolarLiveConfig();
   const result:CheckoutAvailability={...base,polar:live?.checkoutEnabled&&buyer.email_confirmed_at&&originMatchesIfSupplied(req,live.origin)&&portablePolarLiveRequestAllowed(req,false)?"check":"unavailable"};
   const cfg=providerConfig();
   if(!cfg||cfg.mode!=="live"||!buyer.email_confirmed_at||!originMatchesIfSupplied(req,PORTABLE_PAYSTACK_ORIGIN)||!portablePaystackRequestAllowed(req,false)||!catalog(""))return result;
   return methods(result,portablePaystackCheckoutAdmitted(),momoCheckoutAdmitted(),"check");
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
  if(portablePaystackTestRequested()){
   const test=portablePaystackTestConfig();
   if(!test||!buyer.email_confirmed_at||test.qaUserId!==buyer.id||!originMatchesIfSupplied(req,test.appOrigin)||!portablePaystackTestRequestAllowed(req,false)||!catalog(""))return base;
   return methods(base,true,momoCheckoutAdmitted(),"test");
  }
  const header=req.headers.get("x-vercel-ip-country");
  if(header&&normalizeCountryCode(header)!=="GH")return base;
  const trustedGeo=process.env.VERCEL==="1"||process.env.BUILDMIND_TRUSTED_VERCEL_GEO==="true";
  if(!catalog(trustedGeo?"GH":""))return base;
  // Legacy card only; new MoMo cannot be inferred from ordinary credentials.
  return {...base,paystack:cfg.mode==="test"?"test":"check"};
 }catch{return unavailable;}
}
