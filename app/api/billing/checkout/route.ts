import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getClientIp,rateLimitAsync } from "@/lib/server/rateLimit";
import { paystackPaymentsPaused,PAYSTACK_CHECKOUT_PAUSED_MESSAGE } from "@/lib/billing/paystackPause";
import { effectiveTier,normalizeCountryCode,tierPriceCents } from "@/lib/billing/regionalPricing";
import { createPolarCheckout } from "@/lib/billing/polar";
import { isPolarSandboxContext,polarSandboxCheckoutOrigin,polarSandboxRequestAllowed, portablePolarSandboxRequested } from "@/lib/billing/polarPreview";
import { providerConfig,configuredQuote,initializeCommittedCheckout,PaymentHeld,uuid } from "@/lib/billing/paystackReceipts";

const json=(body:object,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"no-store"}});
const internationalHold=()=>json({error:"International checkout is temporarily unavailable."},503);
const gh=(v:unknown)=>normalizeCountryCode(v)==="GH";
function callbackOrigin():string|null {
  try {
    const u=new URL(process.env.APP_URL??process.env.NEXT_PUBLIC_APP_URL??"");
    return u.protocol==="https:" && !u.username && !u.password && u.pathname==="/" && !u.search && !u.hash?u.origin:null;
  } catch { return null; }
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
    // Only the already explicitly isolated Preview fixture can choose Polar.
    // Live international checkout stays held: no cross-provider checkout admission yet.
    if(isPolarSandboxContext()) {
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
      try {
        const checkout=await createPolarCheckout({userId:user.id,email:user.email,successUrl:`${origin}/upgrade`,amountCents:tierPriceCents("standard",false,"builder"),plan:"builder",isFoundingMember:false,priceTier:"standard"});
        return json({url:checkout.url,plan:"builder",recurring:true,currency:"USD",tier:"standard",test:true});
      } catch { return json({error:"Could not create checkout session."},502); }
    }
    const body=await req.json().catch(()=>({}));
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
    const cfg=providerConfig(),origin=callbackOrigin();
    if(!cfg||!origin||!uuid(user.id)) return json({error:PAYSTACK_CHECKOUT_PAUSED_MESSAGE},503);
    if(cfg.mode==="test"&&cfg.qaUserId!==user.id) return json({error:PAYSTACK_CHECKOUT_PAUSED_MESSAGE},503);
    const {data:sub,error:lookupError}=await createAdminClient().from("subscriptions").select("is_founding_member").eq("user_id",user.id).maybeSingle();
    if(lookupError) return json({error:PAYSTACK_CHECKOUT_PAUSED_MESSAGE},503);
    const founding=sub?.is_founding_member===true;
    const tier=effectiveTier(trustedGeo?country:"");
    const quote=configuredQuote(tier,founding);
    if(!quote) return json({error:"The exact Paystack subscription price is not verified. Checkout is temporarily unavailable."},503);
    const result=await initializeCommittedCheckout(cfg,{
      userId:user.id,email:user.email.trim().toLowerCase(),planCode:quote.planCode,amount:quote.amount,callback:origin+"/upgrade",
    });
    return json({url:result.url,reference:result.reference,plan:"builder",recurring:true,currency:"GHS",amount_minor:result.amount,tier,...(cfg.mode==="test"?{test:true}:{})});
  } catch(err) {
    if(err instanceof PaymentHeld && ["existing_attempt","existing_subscription","legacy_or_other_provider"].includes(err.reason))
      return json({hold:true,error:"An existing payment attempt or subscription needs verification. Please contact support rather than starting another payment."},409);
    if(err instanceof PaymentHeld && ["plan_price_mismatch","provider_unavailable","test_account"].includes(err.reason))
      return json({error:"The exact Paystack checkout price could not be verified. No checkout was initialized."},503);
    // Any uncertain result leaves the original reference pinned server-side.
    return json({hold:true,error:"Paystack checkout could not be confirmed. Please do not start another payment; contact support."},503);
  }
}
