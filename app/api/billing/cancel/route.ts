import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getPolarClient } from "@/lib/billing/polar";
import { hasPolarLiveBilling, hasPolarSandboxPreview } from "@/lib/billing/polarPreview";
import { paystackPaymentsPaused } from "@/lib/billing/paystackPause";

const json = (body: object, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
const held = () => json({ ok: false, error:
  "We could not confirm this subscription change. Your existing recorded paid access is unchanged. Contact support to verify whether future billing has stopped or resumed; do not assume it has." }, 503);
const uuid = (v: unknown): v is string => typeof v === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const code = (v: unknown, prefix: string): v is string => typeof v === "string" &&
  v.length <= 120 && new RegExp("^" + prefix + "_[A-Za-z0-9]+$").test(v);
const obj = (v: unknown): Record<string, unknown> => v && typeof v === "object" ? v as Record<string, unknown> : {};
const email = (v: unknown) => typeof v === "string" ? v.trim().toLowerCase() : "";
const iso = (v: unknown): string | null => {
  const d = v instanceof Date ? v : typeof v === "string" ? new Date(v) : null;
  return d && Number.isFinite(d.getTime()) ? d.toISOString() : null;
};
const stopped = (status: unknown) => typeof status === "string" &&
  ["non-renewing","cancelled","canceled","complete","completed","disabled"].includes(status);

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const { data: { user }, error } = await supabase.auth.getUser();
    if (error || !user || !uuid(user.id)) return json({ ok: false, error: "Unauthorized" }, 401);
    const body = await request.json().catch(() => null);
    const mode = body?.mode;
    if (mode !== "cancel" && mode !== "resume") {
      return json({ ok: false, error: "Subscription pause is temporarily unavailable. No billing or access was changed." }, 409);
    }
    // Protected owner-scoped canonical row only. Editable auth metadata,
    // request body provider/ID/token and legacy fallbacks cannot authorize a mutation.
    const admin = createAdminClient();
    const read = async () => {
      const r = await admin.from("subscriptions")
        .select("user_id,plan,status,provider,provider_subscription_id,provider_customer_id,current_period_end,canceled_at,updated_at")
        .eq("user_id", user.id).maybeSingle();
      if (r.error) throw new Error("canonical lookup failed");
      return obj(r.data);
    };
    const row = await read();
    const provider = row.provider, sid = row.provider_subscription_id, cid = row.provider_customer_id;
    if (row.user_id !== user.id || !iso(row.updated_at)) return held();
    // Ensure no concurrent canonical owner/provider/link change while the provider
    // read is in flight. Never re-read and broadly re-write a different row.
    const assertUnchanged = async () => {
      const fresh = await read();
      for (const name of ["user_id","provider","provider_subscription_id","provider_customer_id","updated_at"])
        if (fresh[name] !== row[name]) throw new Error("canonical binding changed");
    };
    let providerConfirmed = false;
    const preview = process.env.VERCEL_ENV === "preview";
    if (provider === "paystack") {
      // A Sandbox preview must never contact the live Paystack merchant.
      if (preview) return held();
      if (mode === "resume") {
        return json({ ok: false, error: paystackPaymentsPaused()
          ? "Paystack subscription renewal is temporarily paused."
          : "Paystack reactivation requires verified reconciliation. Contact support." }, 503);
      }
      const secret = process.env.PAYSTACK_SECRET_KEY?.trim() ?? "";
      // Do not accidentally mutate a Test Mode subscription from a live account.
      if (!code(sid,"SUB") || !code(cid,"CUS") || !email(user.email) || !user.email_confirmed_at ||
          !secret.startsWith("sk_live_") || (process.env.PAYSTACK_PROVIDER_MODE && process.env.PAYSTACK_PROVIDER_MODE !== "live")) return held();
      const call = async (path: string, payload?: object) => {
        const res = await fetch("https://api.paystack.co" + path, {
          method: payload ? "POST" : "GET",
          headers: { Authorization: "Bearer " + secret, ...(payload ? { "Content-Type": "application/json" } : {}) },
          ...(payload ? { body: JSON.stringify(payload) } : {}),
          cache: "no-store", redirect: "error", signal: AbortSignal.timeout(8000),
        });
        const result = obj(await res.json().catch(() => null));
        if (!res.ok || result.status !== true) throw new Error("provider not verified");
        return obj(result.data);
      };
      const readOwned = async () => {
        const s = await call("/subscription/" + encodeURIComponent(sid));
        const customer = obj(s.customer);
        if (s.domain !== "live" || s.subscription_code !== sid || customer.customer_code !== cid ||
            email(customer.email) !== email(user.email) || (customer.domain && customer.domain !== "live"))
          throw new Error("provider owner mismatch");
        return s;
      };
      let s = await readOwned();
      if (!stopped(s.status)) {
        if (!["active","attention","pending"].includes(String(s.status)) ||
            typeof s.email_token !== "string" || !s.email_token || s.email_token.length > 512) return held();
        await assertUnchanged();
        // Exact provider-returned token. No automatic retries after any ambiguous mutation.
        await call("/subscription/disable", { code: sid, token: s.email_token });
        s = await readOwned();
      }
      providerConfirmed = stopped(s.status);
    } else if (provider === "polar") {
      if (!uuid(sid) || !uuid(cid)) return held();
      if (preview) {
        const host = process.env.VERCEL_URL?.trim() ?? "";
        if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(host) || new URL(request.url).origin !== `https://${host}` ||
            !hasPolarSandboxPreview() || user.id !== process.env.POLAR_SANDBOX_QA_USER_ID?.trim()) return held();
      } else {
        if (process.env.POLAR_SERVER && process.env.POLAR_SERVER !== "production") return held();
        // The live hold does not prevent a verified owner from stopping future charges.
        // Resuming can restart charges; never permit it until the live webhook is qualified.
        if (mode === "resume" && !hasPolarLiveBilling()) return held();
      }
      const products = [process.env.POLAR_BUILDER_PRODUCT_ID, ...(preview ? [] : [process.env.POLAR_AFRICA_PRODUCT_ID])].filter(Boolean);
      if (!products.length) return held();
      const polar = getPolarClient();
      const readOwned = async () => {
        const s = obj(await polar.subscriptions.get({ id: sid }));
        const customer = obj(s.customer), metadata = obj(s.metadata);
        if (s.id !== sid || s.customerId !== cid || customer.id !== cid || customer.externalId !== user.id ||
            !products.includes(String(s.productId)) || (metadata.user_id !== undefined && metadata.user_id !== user.id))
          throw new Error("provider owner mismatch");
        return s;
      };
      let s = await readOwned();
      // Resume only a still-active, paid, already-scheduled subscription.
      // Never start a new billing period, alter status/plan, or regrant access.
      if (mode === "resume") {
        const end = iso(row.current_period_end);
        if (!row.canceled_at || row.plan !== "builder" || row.status !== "active" ||
            !end || Date.parse(end) <= Date.now() || iso(s.currentPeriodEnd) !== end ||
            s.status !== "active" || typeof s.cancelAtPeriodEnd !== "boolean") return held();
      } else if (!["active","past_due","trialing","canceled"].includes(String(s.status)) ||
          typeof s.cancelAtPeriodEnd !== "boolean") return held();
      const desired = mode === "cancel";
      if (s.cancelAtPeriodEnd !== desired && !(desired && s.status === "canceled")) {
        await assertUnchanged();
        await polar.subscriptions.update({ id: sid, subscriptionUpdate: { cancelAtPeriodEnd: desired } });
        s = await readOwned();
      }
      providerConfirmed = desired
        ? s.cancelAtPeriodEnd === true || s.status === "canceled"
        : s.status === "active" && s.cancelAtPeriodEnd === false;
    } else return held();
    if (!providerConfirmed) return held();
    // A cancellation only sets the scheduling marker. Do not rewrite plan,
    // status, period, provider, payment metadata or customer/receipt identity.
    const canceledAt = mode === "cancel" ? row.canceled_at ?? new Date().toISOString() : null;
    if (canceledAt !== row.canceled_at) {
      const update = await admin.from("subscriptions").update({ canceled_at: canceledAt })
        .eq("user_id", user.id).eq("provider", provider).eq("provider_subscription_id", sid)
        .eq("provider_customer_id", cid).eq("updated_at", row.updated_at)
        .select("user_id").maybeSingle();
      if (update.error || update.data?.user_id !== user.id) return held();
    } else await assertUnchanged();
    const periodEnd = iso(row.current_period_end);
    return json({ ok: true, mode, accessUntil: periodEnd,
      message: mode === "cancel"
        ? "The provider confirmed recurring billing stopped. Your recorded paid period is unchanged."
        : "The provider confirmed renewal is scheduled. Your recorded paid period is unchanged." });
  } catch { return held(); }
}
