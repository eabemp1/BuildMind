"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { usePlan } from "@/lib/usePlan";
import { Check, Loader2, ArrowRight, Zap, Shield } from "lucide-react";
import { canCheckCheckout, parseCheckoutAvailability, type CheckoutAvailability } from "@/lib/billing/checkoutAvailability";


const VALUE_MOMENTS = [
  {
    day: "Day 1",
    color: "var(--bm-accent)",
    text: "First task calibrated to your exact stage and startup context. Not generic. Not a template.",
  },
  {
    day: "Day 3",
    color: "var(--bm-teal, #4AB8B0)",
    text: "Your first behavioral pattern surfaces. The system tells you what you keep avoiding.",
  },
  {
    day: "Day 7",
    color: "#9B7FE8",
    text: "Weekly behavioral synthesis. Momentum delta, what you shipped vs planned, next week directive.",
  },
  {
    day: "Day 30",
    color: "var(--bm-amber)",
    text: "Full founder profile built. Every task now calibrated to your avoidance zones, strengths, and working style.",
  },
];

const BUILDER_FEATURES = [
  { label: "Daily Morning Briefing", note: "3-agent reflexion loop runs overnight. Waits for you in the morning." },
  { label: "Founder Memory", note: "Tracks your avoidance patterns, strengths, and execution style across sessions." },
  { label: "Full Momentum Score + decay alerts", note: "Behavioral momentum — not just task completion. Alerts before you fully stall." },
  { label: "Recovery Mode", note: "After 3+ missed days, the system adapts. Lighter tasks. Direct re-engagement." },
  { label: "Evening check-in nudges", note: "Personalised 8pm push — references your last task and what you're avoiding." },
  { label: "Weekly behavioral synthesis email", note: "Every Sunday: real numbers, honest diagnosis, next week directive." },
  { label: "Rotating Critic Personas", note: "4 adversarial AI voices rotate weekly to pressure-test your thinking." },
  { label: "Stage auto-progression", note: "Hit the execution threshold and you level up automatically." },
  { label: "High daily AI limits", note: "Up to 80 Coach messages and 150 daily-action runs a day." },
  { label: "Unlimited projects", note: "Track multiple ideas simultaneously." },
];

export default function UpgradePage() {
  const router = useRouter();
  const { plan, isLoading: planLoading, trialActive, trialDaysRemaining, billingProvider, basePlan } = usePlan();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [payInGhs, setPayInGhs] = useState(false);
  const [useMomo,setUseMomo]=useState(false);
  const [availability,setAvailability]=useState<CheckoutAvailability|null>(null);
  const [availabilityChecking,setAvailabilityChecking]=useState(true);
  const [availabilityRetry,setAvailabilityRetry]=useState(0);
  const [quote, setQuote] = useState<{ url: string; amount: number; test: boolean; currency:"GHS"|"USD"; momo?:boolean; existing?:boolean } | null>(null);
  const [polarReturn,setPolarReturn]=useState(false);
  const [callbackRef, setCallbackRef] = useState<string | null>(null);
  const [callbackChecked, setCallbackChecked] = useState(false);
  const [paymentHeld, setPaymentHeld] = useState(false);
  const callbackStarted = useRef(false);

  async function verifyExisting(reference: string) {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/billing/paystack/verify", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reference }),
      });
      const data = await res.json() as { ok?: boolean; plan?: string; test?: boolean; error?: string };
      if (res.ok && data.ok && data.plan === "builder" && !data.test) router.replace("/overview");
      else setError(data.error ?? "Payment is not yet verified. Do not start another payment; contact support.");
    } catch { setError("Payment could not be verified. Do not start another payment; contact support."); }
    finally { setLoading(false); }
  }

  async function verifyPolarReturn(){
    setLoading(true);setError(null);
    try{
      const res=await fetch("/api/billing/status",{cache:"no-store"});
      const data=await res.json();
      if(res.ok&&data.authenticated===true&&data.basePlan==="builder"&&data.billingProvider==="polar"&&data.billingStatus==="active")router.replace("/overview");
      else setError("Your Polar payment is awaiting confirmation. Do not pay again. Check payment status shortly or contact support.");
    }catch{setError("Payment could not be verified. Do not pay again; contact support.");}
    finally{setLoading(false);}
  }

  useEffect(() => {
    if (callbackStarted.current) return;
    callbackStarted.current = true;
    const params = new URLSearchParams(window.location.search);
    const reference = params.get("reference") ?? params.get("trxref");
    const alternate = params.get("trxref");
    const polarCheckout=params.get("checkout_id");
    setCallbackChecked(true);
    if(polarCheckout!==null){
      setPaymentHeld(true);
      if(reference||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(polarCheckout)){
        setError("Payment reference could not be verified. Do not pay again; contact support.");return;
      }
      setPolarReturn(true);void verifyPolarReturn();return;
    }
    if (reference) {
      setPaymentHeld(true);
      if (!/^[A-Za-z0-9._=-]{1,120}$/.test(reference) || (alternate && alternate !== reference)) {
        setError("Payment reference could not be verified. Do not pay again; contact support.");
        return;
      }
      setCallbackRef(reference);
      void verifyExisting(reference);
    }
  // Only confirm the original provider return once, not every render.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    // Builder access during the free trial is not a paid plan: those founders must still be able to pay.
    if (!planLoading && plan === "builder" && !trialActive) {
      router.replace("/overview");
    }
  }, [plan, planLoading, trialActive, router]);

  // Only check new-payment options. Provider return verification and an
  // already committed quote retain their existing independent path.
  useEffect(() => {
    if (!callbackChecked || callbackRef || polarReturn || paymentHeld || planLoading || (plan==="builder"&&!trialActive)) return;
    const controller=new AbortController();
    setAvailability(null);
    setAvailabilityChecking(true);
    void (async()=>{
      try{
        const res=await fetch("/api/billing/availability",{cache:"no-store",signal:controller.signal});
        const data=res.ok?parseCheckoutAvailability(await res.json()):null;
        if(!controller.signal.aborted){
          setAvailability(data);
          if(!canCheckCheckout(data?.paystack)){setPayInGhs(false);setUseMomo(false);}
        }
      }catch{
        if(!controller.signal.aborted){setAvailability(null);setPayInGhs(false);setUseMomo(false);}
      }finally{if(!controller.signal.aborted)setAvailabilityChecking(false);}
    })();
    return()=>controller.abort();
  },[callbackChecked,callbackRef,polarReturn,paymentHeld,planLoading,plan,trialActive,availabilityRetry]);

  const cardReady=canCheckCheckout(availability?.paystackCard??availability?.paystack);
  const momoAvailable=canCheckCheckout(availability?.paystackMomo);
  const paystackReady=cardReady||momoAvailable;
  useEffect(()=>{
    if(!availability||paymentHeld||quote)return;
    if(momoAvailable&&billingProvider==="paystack_momo"&&basePlan==="free"){setPayInGhs(true);setUseMomo(true);}
    else if(!momoAvailable)setUseMomo(false);
    else if(!cardReady)setUseMomo(true);
  },[availability,cardReady,momoAvailable,billingProvider,basePlan,paymentHeld,quote]);
  const polarReady=canCheckCheckout(availability?.polar);
  const canStart=payInGhs?(useMomo?momoAvailable:cardReady):polarReady;
  const isRecovery=Boolean(callbackRef||polarReturn);
  const upgradeDisabled=loading||!callbackChecked||(paymentHeld&&!isRecovery)||(!isRecovery&&!quote&&!canStart);
  const selectedTest=payInGhs?(useMomo?availability?.paystackMomo:availability?.paystackCard??availability?.paystack)==="test":availability?.polar==="test";

  async function handleUpgrade() {
    if (callbackRef) { await verifyExisting(callbackRef); return; }
    if(polarReturn){await verifyPolarReturn();return;}
    if (paymentHeld || !callbackChecked) return;
    if (quote) { window.location.assign(quote.url); return; }
    if (!canStart || loading) return;
    setLoading(true);
    setError(null);
    let responseSeen = false;
    try {
      const res = await fetch("/api/billing/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan: "builder", ...(payInGhs ? { country: "GH" } : {}), ...(payInGhs&&useMomo ? {payment_method:"mobile_money"} : {}) }),
      });
      const data = await res.json() as { url?: string; error?: string; hold?: boolean; amount_minor?: number; currency?: string; test?: boolean; recurring?:boolean; payment_method?:string; period?:string; existing?:boolean; reference?:string };
      responseSeen = true;
      if (res.ok && data.url) {
        const destination = new URL(data.url);
        if (destination.hostname === "checkout.paystack.com") {
          if (destination.protocol !== "https:" || destination.username || destination.password ||
              destination.port || data.currency !== "GHS" || (useMomo ? !(data.recurring===false&&data.payment_method==="mobile_money"&&data.period==="calendar_month_utc") : data.recurring!==true) || !Number.isSafeInteger(data.amount_minor) || !(data.amount_minor! > 0)) {
            setPaymentHeld(true);
            throw new Error("Checkout price could not be confirmed. Do not start another payment; contact support.");
          }
          setQuote({ url: destination.href, amount: data.amount_minor!, test: data.test === true,currency:"GHS",momo:useMomo,existing:data.existing===true });
        } else {
          const expected=data.test===true?"https://sandbox.polar.sh":"https://polar.sh";
          if(useMomo||destination.origin!==expected||destination.username||destination.password||
             !destination.pathname.startsWith("/checkout/")||data.currency!=="USD"||data.amount_minor!==3900){
            setPaymentHeld(true);throw new Error("Checkout price could not be confirmed. Do not start another payment; contact support.");
          }
          setQuote({url:destination.href,amount:data.amount_minor,test:data.test===true,currency:"USD"});
        }
      } else {
        if (res.status === 409 || data.hold) setPaymentHeld(true);
        throw new Error((data.error ?? "Failed to start checkout")+(typeof data.reference==="string"&&/^bm-momo-[0-9a-f-]{36}$/.test(data.reference)?` Reference: ${data.reference}`:""));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Checkout could not be confirmed. Do not start another payment; contact support.");
      if (!responseSeen) setPaymentHeld(true);
    } finally { setLoading(false); }
  }

  if (planLoading) {
    return (
      <div style={{ display: "flex", alignItems: "center", justifyContent: "center",
        minHeight: "100vh", background: "var(--bm-bg)" }}>
        <Loader2 size={20} color="var(--bm-text3)" className="animate-spin" />
      </div>
    );
  }

  return (
    <main style={{ minHeight: "100vh", background: "var(--bm-bg)", overflowX: "hidden",
      padding: "clamp(24px, 6vw, 48px) clamp(16px, 5vw, 24px) clamp(48px, 8vw, 80px)" }}>
      <div style={{ maxWidth: 540, margin: "0 auto" }}>

        {/* Header */}
        <div style={{ textAlign: "center", marginBottom: "clamp(28px, 5vw, 44px)" }}>
          <div style={{ display: "inline-flex", alignItems: "center", gap: 6,
            padding: "4px 12px", borderRadius: 99,
            background: "rgba(232,197,71,0.1)", border: "1px solid rgba(232,197,71,0.25)",
            marginBottom: 16 }}>
            <Zap size={11} color="var(--bm-accent)" />
            <span style={{ fontSize: 10, fontWeight: 700, color: "var(--bm-accent)",
              textTransform: "uppercase" as const, letterSpacing: "0.1em" }}>
              Builder Plan
            </span>
          </div>
          <h1 style={{ fontFamily: "'Syne', sans-serif",
            fontSize: "clamp(24px, 6vw, 36px)", fontWeight: 900,
            letterSpacing: "-0.04em", color: "var(--bm-text)", lineHeight: 1.1,
            margin: "0 0 clamp(10px, 2vw, 14px)" }}>
            The full execution system.<br />
            <span style={{ color: "var(--bm-accent)" }}>{payInGhs?"GHS catalog price confirmed before checkout":"$39/month"}.</span>
          </h1>
          <p style={{ fontSize: "clamp(13px, 2.5vw, 15px)", color: "var(--bm-text2)",
            lineHeight: 1.7, maxWidth: 420, margin: "0 auto" }}>
            Most AI tools answer questions. BuildMind builds a behavioral model of how you execute — and uses it to give you one task per day that actually moves the needle.
          </p>
        </div>

        {/* Value arc */}
        <div style={{ marginBottom: "clamp(24px, 4vw, 36px)", borderRadius: 14,
          border: "1px solid var(--bm-border)", background: "var(--bm-bg2)",
          overflow: "hidden" }}>
          <div style={{ padding: "clamp(12px, 2.5vw, 16px) clamp(14px, 3vw, 20px)",
            borderBottom: "1px solid var(--bm-border)" }}>
            <p style={{ fontFamily: "'DM Mono', monospace", fontSize: 9,
              textTransform: "uppercase" as const, letterSpacing: "0.1em",
              color: "var(--bm-text3)", margin: 0 }}>
              What you get by day
            </p>
          </div>
          {VALUE_MOMENTS.map(({ day, color, text }, i) => (
            <div key={day} style={{ display: "flex", gap: "clamp(12px, 3vw, 16px)",
              padding: "clamp(12px, 2.5vw, 16px) clamp(14px, 3vw, 20px)",
              borderBottom: i < VALUE_MOMENTS.length - 1 ? "1px solid var(--bm-border)" : "none",
              alignItems: "flex-start" }}>
              <span style={{ fontFamily: "'DM Mono', monospace", fontSize: 10, fontWeight: 700,
                color, padding: "2px 8px", borderRadius: 6,
                border: `1px solid ${color}44`, background: `${color}11`,
                flexShrink: 0, whiteSpace: "nowrap" as const, marginTop: 1 }}>
                {day}
              </span>
              <p style={{ fontSize: "clamp(11px, 2vw, 13px)", color: "var(--bm-text2)",
                lineHeight: 1.6, margin: 0 }}>
                {text}
              </p>
            </div>
          ))}
        </div>

        {/* CTA card */}
        <div style={{ borderRadius: 16,
          border: "2px solid rgba(232,197,71,0.3)",
          background: "linear-gradient(160deg, rgba(232,197,71,0.05) 0%, var(--bm-bg2) 60%)",
          padding: "clamp(20px, 4vw, 28px)",
          marginBottom: "clamp(20px, 4vw, 28px)" }}>
          <div style={{ display: "flex", alignItems: "baseline", gap: 6, marginBottom: 4 }}>
            <span style={{ fontFamily: "'Syne', sans-serif",
              fontSize: "clamp(32px, 8vw, 44px)", fontWeight: 900,
              color: "var(--bm-text)", letterSpacing: "-0.04em" }}>
              {payInGhs?(quote?.currency==="GHS"?`GH₵${(quote.amount/100).toFixed(2)}`:"GHS"):"$39"}
            </span>
            <span style={{ fontSize: 14, color: "var(--bm-text3)" }}>/month</span>
          </div>
          {payInGhs&&!quote?<p style={{fontSize:12,color:"var(--bm-text3)"}}>{useMomo?"Your exact cedi amount will be confirmed before payment. Access lasts one calendar month from the verified payment time (UTC). Renew manually after expiry; no automatic debit.":"Your exact monthly cedi card subscription amount will be verified before payment."}</p>:null}
          <p style={{ fontSize: 12, color: "var(--bm-text4)", marginBottom: "clamp(16px, 3vw, 20px)" }}>
            {payInGhs&&useMomo?"One-time payment. No automatic renewal or contract.":"Cancel anytime. No contracts."}
          </p>

          {error && (
            <div style={{ padding: "10px 14px", borderRadius: 9, marginBottom: 12,
              background: "rgba(224,85,85,0.08)", border: "1px solid rgba(224,85,85,0.2)",
              fontSize: 12, color: "var(--bm-red, #E05555)" }}>
              {error}
            </div>
          )}

          {!quote && !paymentHeld && !isRecovery && (
            <div style={{marginBottom:12}}>
              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--bm-text2)", marginBottom: 5 }}>
                <input type="checkbox" checked={payInGhs} disabled={!paystackReady||loading} aria-describedby="ghana-payment-status"
                  onChange={(e) => {if(paystackReady&&!loading){setPayInGhs(e.target.checked);setUseMomo(e.target.checked&&!cardReady&&momoAvailable);}}} />
                Use Ghana cedi checkout (Paystack)
              </label>
              <p id="ghana-payment-status" style={{fontSize:12,lineHeight:1.5,color:"var(--bm-text2)",marginBottom:8}}>
                {availabilityChecking?"Checking local payment availability…":availability?.paystack==="paused"?"Ghana cedi checkout is temporarily paused. No Ghana cedi payment will be started.":availability?.paystack==="test"?"Ghana test checkout only; no live entitlement.":paystackReady?"Local checkout price and eligibility are confirmed before redirect.":"Ghana cedi checkout is currently unavailable."}
              </p>
              <p role="status" style={{fontSize:12,lineHeight:1.5,color:"var(--bm-text2)",marginBottom:8}}>
                {availabilityChecking?"Checking international checkout…":availability?.polar==="test"?"International checkout is Sandbox only; no live entitlement.":polarReady?"International checkout: $39/month plus applicable taxes, subject to server confirmation.":"International checkout is currently unavailable."}
              </p>
              {!availabilityChecking&&(!availability||(!paystackReady&&!polarReady))&&(
                <div role="status" style={{fontSize:12,lineHeight:1.5,color:"var(--bm-text2)"}}>
                  {!availability?"Payment options could not be checked. No checkout can start until they are confirmed.":"No new checkout is available right now. Check again later."}
                  <button type="button" onClick={()=>setAvailabilityRetry(n=>n+1)} style={{display:"block",border:"none",background:"transparent",color:"var(--bm-text)",textDecoration:"underline",fontSize:12,padding:"6px 0",cursor:"pointer"}}>Check payment options again</button>
                </div>
              )}
              {!availabilityChecking&&availability&&!canStart&&paystackReady&&!payInGhs&&(
                <p style={{fontSize:12,lineHeight:1.5,color:"var(--bm-text2)"}}>Select Ghana cedi checkout to check the local option.</p>
              )}
              {selectedTest&&<p role="status" style={{fontSize:12,color:"var(--bm-text2)",lineHeight:1.5}}>Selected option is test-only and does not provide a live subscription.</p>}
            </div>
          )}
          {payInGhs && momoAvailable && !quote && !paymentHeld && !isRecovery && (
            <fieldset style={{border:"1px solid var(--bm-border)",padding:12,borderRadius:9,marginBottom:12}}>
              <legend style={{fontSize:12,color:"var(--bm-text3)"}}>Ghana payment method</legend>
              <label style={{display:"flex",gap:8,fontSize:13,marginBottom:8}}><input type="radio" name="ghana-payment" checked={!useMomo} disabled={loading||!cardReady} onChange={()=>{if(cardReady)setUseMomo(false)}}/> Card · automatic monthly renewal</label>
              <label style={{display:"flex",gap:8,fontSize:13}}><input type="radio" name="ghana-payment" checked={useMomo} disabled={loading||!momoAvailable} onChange={()=>{if(momoAvailable)setUseMomo(true)}}/> Mobile Money · pay one month manually</label>
            </fieldset>
          )}
          {quote && (
            <p role="status" style={{ fontSize: 13, color: "var(--bm-text2)", marginBottom: 12 }}>
              {quote.existing?"Your existing Mobile Money checkout:":quote.test ? "Test checkout amount (no live entitlement):" : "Verified monthly catalog price:"} {quote.currency} {(quote.amount / 100).toFixed(2)}. {quote.currency==="USD"?"Applicable taxes are shown by Polar. ":""}{quote.momo?" One calendar month from verified payment (UTC); no automatic renewal. ":" "}{quote.existing?"This is the same payment reference; do not pay again if your wallet was already debited. ":""}Continue only if this amount is correct.
            </p>
          )}
          <button
            onClick={() => void handleUpgrade()}
            disabled={upgradeDisabled}
            style={{ width: "100%", padding: "clamp(13px, 3vw, 16px) 0",
              borderRadius: 12, border: "none",
              background: upgradeDisabled ? "var(--bm-bg3)" : "var(--bm-accent)",
              color: upgradeDisabled ? "var(--bm-text2)" : "var(--bm-on-accent, #09090A)",
              fontFamily: "inherit", fontSize: "clamp(14px, 2.5vw, 16px)", fontWeight: 700,
              cursor: upgradeDisabled ? "not-allowed" : "pointer",
              display: "flex", alignItems: "center", justifyContent: "center", gap: 8,
              transition: "all 0.15s" }}>
            {loading
              ? <><Loader2 size={16} className="animate-spin" /> {callbackRef||polarReturn ? "Verifying payment..." : "Preparing checkout..."}</>
              : callbackRef ? "Verify previous payment" : polarReturn ? "Check payment status" : paymentHeld ? "Payment held for verification"
              : quote ? <>{quote.existing?"Resume same Paystack checkout":`Continue to ${quote.currency==="USD"?"Polar":"Paystack"}`} <ArrowRight size={14} /></> : !canStart ? (availabilityChecking?"Checking payment options…":"Checkout unavailable") : <><Zap size={15} /> {selectedTest?"Check test checkout":"Upgrade to Builder"} <ArrowRight size={14} /></>}
          </button>

          <div style={{ display: "flex", alignItems: "center", justifyContent: "center",
            gap: 6, marginTop: 10 }}>
            <Shield size={11} color="var(--bm-text4)" />
            <span style={{ fontSize: 11, color: "var(--bm-text4)" }}>
              Checkout availability is confirmed before redirect. If you already paid, do not start another payment; contact support.
            </span>
          </div>
          {trialActive && (
            <p style={{ fontSize: 12, color: "var(--bm-text3)", textAlign: "center", marginTop: 8 }}>
              Your free trial has {trialDaysRemaining} day{trialDaysRemaining === 1 ? "" : "s"} left. Upgrading keeps Builder after it ends.
            </p>
          )}
        </div>

        {/* Feature list */}
        <div style={{ borderRadius: 14, border: "1px solid var(--bm-border)",
          background: "var(--bm-bg2)", padding: "clamp(16px, 3vw, 22px)",
          marginBottom: "clamp(20px, 4vw, 28px)" }}>
          <p style={{ fontFamily: "'DM Mono', monospace", fontSize: 9,
            textTransform: "uppercase" as const, letterSpacing: "0.1em",
            color: "var(--bm-text3)", marginBottom: "clamp(12px, 2.5vw, 16px)" }}>
            Everything in Builder
          </p>
          <div style={{ display: "flex", flexDirection: "column", gap: "clamp(10px, 2vw, 14px)" }}>
            {BUILDER_FEATURES.map(({ label, note }) => (
              <div key={label} style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
                <Check size={13} color="var(--bm-accent)" strokeWidth={2.5}
                  style={{ flexShrink: 0, marginTop: 2 }} />
                <div>
                  <div style={{ fontSize: "clamp(12px, 2vw, 13px)", fontWeight: 600,
                    color: "var(--bm-text)", marginBottom: 2 }}>{label}</div>
                  <div style={{ fontSize: "clamp(10px, 1.8vw, 11px)", color: "var(--bm-text4)",
                    lineHeight: 1.5 }}>{note}</div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Social proof: intentionally empty until there are real, consented
            testimonials. A made-up quote on a payment page is a trust and
            consumer-protection risk. Fill from the testimonials table. */}

      </div>
    </main>
  );
}
