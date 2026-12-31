import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getClientIp,rateLimitAsync } from "@/lib/server/rateLimit";
import { paystackPaymentsPaused,PAYSTACK_CHECKOUT_PAUSED_MESSAGE } from "@/lib/billing/paystackPause";
import { effectiveTier,normalizeCountryCode,tierPriceCents } from "@/lib/billing/regionalPricing";
import { createPolarCheckout } from "@/lib/billing/polar";
import { isPolarSandboxContext,polarSandboxCheckoutOrigin,polarSandboxRequestAllowed, polarSandboxProductId, portablePolarSandboxRequested } from "@/lib/billing/polarPreview";
import { portablePolarLiveConfig,portablePolarLiveRequestAllowed } from "@/lib/billing/polarLive";
import { portablePaystackTestRequested,portablePaystackTestConfig,portablePaystackTestRequestAllowed } from "@/lib/billing/paystackTest";
import { portablePaystackLiveRequested,portablePaystackCheckoutAdmitted,portablePaystackRequestAllowed,PORTABLE_PAYSTACK_ORIGIN } from "@/lib/billing/paystackLive";
import { providerConfig,configuredQuote,initializeCommittedCheckout,initializeMomoCheckout,PaymentHeld,uuid } from "@/lib/billing/paystackReceipts";

import { momoCheckoutAdmitted } from "@/lib/billing/paystackMomoGate";

const json=(body:object,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"no-store"}});
const internationalHold=()=>json({error:"International checkout is temporarily unavailable."},503);
const gh=(v:unknown)=>normalizeCountryCode(v)==="GH";
function callbackOrigin():string|null {
  try {
    const u=new URL(process.env.APP_URL??process.env.NEXT_PUBLIC_APP_URL??"");
    return u.protocol==="https:" && !u.username && !u.password && u.pathname==="/" && !u.search && !u.hash?u.origin:null;
  } catch { return null; }
}

async function committedPolar(user:{id:string;email:string},origin:string,productId:string|undefined,mode:"test"|"live"){
      const amount=tierPriceCents("standard",false,"builder");
      if(!productId||!uuid(productId)||!uuid(user.id)||amount!==3900) return internationalHold();
      const attemptId=randomUUID(), email=user.email.trim().toLowerCase();
      const uncertain=()=>json({hold:true,error:"Checkout could not be confirmed. Please do not start another payment; contact support."},503);
      try {
        const admin=createAdminClient();
        const {data:reserved,error:reserveError}=await admin.rpc("reserve_polar_checkout",{
          p_user_id:user.id,p_attempt_id:attemptId,p_email:email,p_mode:mode,
          p_product_id:productId,p_amount_minor:amount,p_currency:"USD",
        });
        if(reserveError) return uncertain();
        if(["existing_attempt","existing_subscription","legacy_or_other_provider"].includes(String(reserved)))
          return json({hold:true,error:"An existing payment attempt or subscription needs verification. Please contact support rather than starting another payment."},409);
        if(reserved!=="reserved") return uncertain();
        const checkout=await createPolarCheckout({userId:user.id,email,successUrl:`${origin}/upgrade`,amountCents:amount,plan:"builder",isFoundingMember:false,priceTier:"standard",attemptId});
        const checkoutUrl=new URL(checkout.url);
        if(!uuid(checkout.id)||checkout.productId!==productId||checkout.externalCustomerId!==user.id||
          checkout.metadata?.buildmind_attempt_id!==attemptId||checkout.amount!==amount||
          checkout.currency.toUpperCase()!=="USD"||checkout.allowTrial!==false||checkout.allowDiscountCodes!==false||
          checkout.discountId!==null||checkout.discountAmount!==0||checkout.netAmount!==amount||
          checkout.status!=="open"||checkoutUrl.protocol!=="https:"||checkoutUrl.username||checkoutUrl.password||
          checkoutUrl.origin!==(mode==="test"?"https://sandbox.polar.sh":"https://polar.sh")||!checkoutUrl.pathname.startsWith("/checkout/")) return uncertain();
        const {data:bound,error:bindError}=await admin.rpc("bind_polar_checkout",{
          p_user_id:user.id,p_attempt_id:attemptId,p_mode:mode,p_product_id:productId,p_checkout_id:checkout.id,
        });
        if(bindError||!["bound","duplicate"].includes(String(bound))) return uncertain();
        return json({url:checkout.url,plan:"builder",recurring:true,currency:"USD",tier:"standard",amount_minor:amount,...(mode==="test"?{test:true}:{})});
      } catch { return uncertain(); }
}

async function committedPaystack(user:{id:string;email:string},origin:string|null,trustedCountry:string,momo=false){
    const cfg=providerConfig();
    if(!cfg||!origin||!uuid(user.id)) return json({error:PAYSTACK_CHECKOUT_PAUSED_MESSAGE},503);
    if(cfg.mode==="test"&&cfg.qaUserId!==user.id) return json({error:PAYSTACK_CHECKOUT_PAUSED_MESSAGE},503);
    const {data:sub,error:lookupError}=await createAdminClient().from("subscriptions").select("is_founding_member").eq("user_id",user.id).maybeSingle();
    if(lookupError) return json({error:PAYSTACK_CHECKOUT_PAUSED_MESSAGE},503);
    const founding=sub?.is_founding_member===true;
    const tier=effectiveTier(trustedCountry);
    const quote=configuredQuote(tier,founding);
    if(!quote) return json({error:"The exact Paystack subscription price is not verified. Checkout is temporarily unavailable."},503);
    if(momo){
      if(!momoCheckoutAdmitted())return json({error:"Mobile Money checkout is temporarily unavailable."},503);
      const result=await initializeMomoCheckout(cfg,{userId:user.id,email:user.email.trim().toLowerCase(),catalogPlanCode:quote.planCode,amount:quote.amount,callback:origin+"/upgrade"});
      return json({url:result.url,reference:result.reference,plan:"builder",recurring:false,payment_method:"mobile_money",period:"calendar_month_utc",...(result.existing?{existing:true}:{}),currency:"GHS",amount_minor:result.amount,tier,...(cfg.mode==="test"?{test:true}:{})});
    }
    const result=await initializeCommittedCheckout(cfg,{
      userId:user.id,email:user.email.trim().toLowerCase(),planCode:quote.planCode,amount:quote.amount,callback:origin+"/upgrade",
    });
    return json({url:result.url,reference:result.reference,plan:"builder",recurring:true,currency:"GHS",amount_minor:result.amount,tier,...(cfg.mode==="test"?{test:true}:{})});
}

export async function POST(req:Request) {
  try {
    const ipLimit=await rateLimitAsync("checkout:ip:"+getClientIp(req),30,15*60*1000,{failClosed:true});
    if(!ipLimit.ok) return json({error:"Too many checkout attempts. Try again shortly."},429);
    const supabase=await createClient();
    const {data:{user},error}=await supabase.auth.getUser();
    if(error||!user?.email||!user.id) return json({error:"Not authenticated"},401);
    const userLimit=await rateLimitAsync("checkout:user:"+user.id,10,15*60*1000,{failClosed:true});
    if(!userLimit.ok) return json({error:"Too many checkout attempts. Try again shortly."},429);
    const body=await req.json().catch(()=>({}));
    // Canonical portable production and Sandbox are mutually exclusive configurations.
    // The browser selects payment currency, never tier or amount. Each provider has an independent release gate.
    if(portablePaystackLiveRequested()){
      const live=portablePolarLiveConfig();
      if(body?.payment_method==="mobile_money"&&!gh(body?.country))return json({error:"Mobile Money requires Ghana cedi checkout."},400);
      if(gh(body?.country)){
        const momo=body?.payment_method==="mobile_money";
        if(!(momo?momoCheckoutAdmitted():portablePaystackCheckoutAdmitted())||!portablePaystackRequestAllowed(req,true)||!user.email_confirmed_at)
          return json({error:PAYSTACK_CHECKOUT_PAUSED_MESSAGE},503);
        // Portable Hostless has no qualified geo header. Standard local GHS
        // catalog only, including server-owned founding eligibility; never
        // trust body/forwarded country or a client price.
        return await committedPaystack({id:user.id,email:user.email},PORTABLE_PAYSTACK_ORIGIN,"",momo);
      }
      if(!live?.checkoutEnabled||!portablePolarLiveRequestAllowed(req,true)||!user.email_confirmed_at)
        return internationalHold();
      return committedPolar({id:user.id,email:user.email},live.origin,live.productId,"live");
    }
    if(isPolarSandboxContext()) {
      if(body?.payment_method==="mobile_money")return json({error:"Mobile Money checkout is temporarily unavailable."},503);
      const origin=polarSandboxCheckoutOrigin();
      if(!origin||!polarSandboxRequestAllowed(req,user.id)) {
        if (portablePolarSandboxRequested()) {
          // Only decision flags, no credential, user identifier or request body.
          const expected = origin ? new URL(origin).hostname : null;
          const actual = new URL(req.url);
          console.warn("[polar-sandbox] ingress rejected", {
            configured: Boolean(origin), qaMatched: user.id === process.env.POLAR_SANDBOX_QA_USER_ID?.trim(),
            renderRuntime: process.env.RENDER === "true", renderType: process.env.RENDER_SERVICE_TYPE === "web",
            renderUrlMatched: process.env.RENDER_EXTERNAL_URL === origin,
            urlOriginMatched: actual.origin === origin, privateListener: ["0.0.0.0","localhost","127.0.0.1","[::1]"].includes(actual.hostname),
            portMatched: actual.port === process.env.PORT, hostMatched: req.headers.get("host") === expected,
            forwardedHostMatched: req.headers.get("x-forwarded-host") === expected,
            forwardedHostAbsent: !req.headers.has("x-forwarded-host"),
            forwardedHttps: req.headers.get("x-forwarded-proto") === "https",
            browserOriginMatched: req.headers.get("origin") === origin,
          });
        }
        return json({error:"Sandbox checkout is not available on this preview."},503);
      }
      return committedPolar({id:user.id,email:user.email},origin,polarSandboxProductId(),"test");
    }
    // Actual Test Mode runs only on the isolated, exact staging identity.
    if(portablePaystackTestRequested()){
      const test=portablePaystackTestConfig();
      if(!test||paystackPaymentsPaused()||(body?.payment_method==="mobile_money"&&!momoCheckoutAdmitted())||!gh(body?.country)||test.qaUserId!==user.id||!user.email_confirmed_at||!portablePaystackTestRequestAllowed(req,true))
        return json({error:PAYSTACK_CHECKOUT_PAUSED_MESSAGE},503);
      return await committedPaystack({id:user.id,email:user.email},test.appOrigin,"",body?.payment_method==="mobile_money");
    }
    if(body?.payment_method==="mobile_money")return json({error:"Mobile Money checkout is temporarily unavailable."},503);
    const header=req.headers.get("x-vercel-ip-country");
    // Preserve the existing emergency behavior before any quote, provider, or
    // reservation lookup. No other provider is enabled by this patch.
    if(paystackPaymentsPaused()) {
      if(gh(header)||(!header&&gh(body?.country))) return json({error:PAYSTACK_CHECKOUT_PAUSED_MESSAGE},503);
      return internationalHold();
    }
    // Do not award a regional discount using a client-spoofable proxy header.
    // On non-Vercel hosts the explicit flag is a release gate, never assumed.
    const trustedGeo=process.env.VERCEL==="1"||process.env.BUILDMIND_TRUSTED_VERCEL_GEO==="true";
    if(!trustedGeo&&header&&normalizeCountryCode(header)!==normalizeCountryCode(body?.country)) return internationalHold();
    const country=trustedGeo&&header?normalizeCountryCode(header):normalizeCountryCode(body?.country);
    if(country!=="GH") return internationalHold();
    return await committedPaystack({id:user.id,email:user.email},callbackOrigin(),trustedGeo?country:"");
  } catch(err) {
    if(err instanceof PaymentHeld&&err.ownedReference)
      return json({hold:true,reference:err.ownedReference,error:"Your Mobile Money checkout needs verification. If your wallet was debited, do not pay again. Contact support with this reference."},409);
    if(err instanceof PaymentHeld && ["existing_attempt","existing_subscription","legacy_or_other_provider"].includes(err.reason))
      return json({hold:true,error:"An existing payment attempt or subscription needs verification. Please contact support rather than starting another payment."},409);
    if(err instanceof PaymentHeld && ["plan_price_mismatch","provider_unavailable","test_account"].includes(err.reason))
      return json({error:"The exact Paystack checkout price could not be verified. No checkout was initialized."},503);
    // Any uncertain result leaves the original reference pinned server-side.
    return json({hold:true,error:"Paystack checkout could not be confirmed. Please do not start another payment; contact support."},503);
  }
}
