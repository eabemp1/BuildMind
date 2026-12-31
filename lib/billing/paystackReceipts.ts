import crypto from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { ghsPlanCodes, type PriceTier } from "@/lib/billing/regionalPricing";
import { polarSandboxRequested } from "@/lib/billing/polarPreview";

export type Mode = "test" | "live";
export type ProviderConfig = { mode: Mode; key: string; qaUserId?: string };
type Obj = Record<string, unknown>;
export const obj = (v: unknown): Obj => v && typeof v === "object" && !Array.isArray(v) ? v as Obj : {};
const text = (v: unknown): string | null => typeof v === "string" && v.length > 0 ? v : null;
export const uuid = (v: unknown): string | null => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v) ? v.toLowerCase() : null;
export const ref = (v: unknown): string | null => typeof v === "string" && /^[A-Za-z0-9._=-]{1,120}$/.test(v) ? v : null;
export const id = (v: unknown): string | null => {
  // Paystack transaction IDs may be uint64. Never round unsafe JSON numbers.
  const s = typeof v === "number" && Number.isSafeInteger(v) ? String(v) : typeof v === "string" ? v : "";
  return /^[1-9][0-9]{0,19}$/.test(s) && (s.length<20 || s<="18446744073709551615") ? s : null;
};
const code = (v: unknown,prefix: string): string | null => typeof v === "string" && v.length <= 120 && new RegExp("^"+prefix+"_[A-Za-z0-9]+$").test(v) ? v : null;
const cents = (v: unknown): number | null => typeof v === "number" && Number.isSafeInteger(v) && v>0 && v<=2147483647 ? v : null;
const email = (v: unknown): string | null => typeof v === "string" && v.length<=320 && v.includes("@") ? v.trim().toLowerCase() : null;
const date = (v: unknown): string | null => typeof v === "string" && /^\d{4}-\d{2}-\d{2}T/.test(v) && /(?:Z|[+-]\d{2}:\d{2})$/.test(v) && Number.isFinite(Date.parse(v)) ? new Date(v).toISOString() : null;
const same = <T>(a:T|null,b:T|null) => a && b && a!==b ? null : a??b;
const metadata = (v:unknown):Obj => {
  if (typeof v==="string") { try { return obj(JSON.parse(v)); } catch { return {}; } }
  return obj(v);
};
export class PaymentHeld extends Error {
  constructor(public readonly reason: string) { super("Paystack payment requires verification"); }
}
const hold = (reason:string):never => { throw new PaymentHeld(reason); };

// Test-mode receipts are synthetic but still write to a database. Require a
// separately pinned managed Supabase project for the exact staging environment.
// Deny BuildMind's currently verified production project even if both test
// environment variables are accidentally pointed at it. The declared production
// origin also protects a different/current production project after a migration.
const KNOWN_PRODUCTION_SUPABASE_ORIGIN = "https://dkzucweuzvutxmilpxbd.supabase.co";
function canonicalSupabaseProjectOrigin(value: string | undefined): string | null {
  const raw=value?.trim()??"";
  // Existing BuildMind staging uses a managed Supabase project, not a custom
  // proxy. Accept its exact HTTPS project origin with at most a trailing slash.
  if(!/^https:\/\/[a-z0-9]{20}\.supabase\.co\/?$/.test(raw)) return null;
  return raw.replace(/\/$/,"");
}
function hasPinnedPaystackTestDatabase(): boolean {
  const actual=canonicalSupabaseProjectOrigin(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const expected=canonicalSupabaseProjectOrigin(process.env.PAYSTACK_TEST_SUPABASE_ORIGIN);
  const production=canonicalSupabaseProjectOrigin(process.env.PAYSTACK_PRODUCTION_SUPABASE_ORIGIN);
  return !!actual && !!expected && !!production && actual===expected &&
    actual!==production && actual!==KNOWN_PRODUCTION_SUPABASE_ORIGIN;
}

export function providerConfig(options: { cancelOnly?: boolean } = {}): ProviderConfig | null {
  // A Polar Sandbox, even one misconfigured, cannot access Paystack.
  if(polarSandboxRequested()) return null;
  const key=process.env.PAYSTACK_SECRET_KEY?.trim()??"";
  // Existing, explicitly requested live cancellation may continue even when
  // payments are paused; never infer mode for a path capable of granting access.
  const mode=process.env.PAYSTACK_PROVIDER_MODE ?? (options.cancelOnly && key.startsWith("sk_live_") ? "live" : "");
  if ((mode!=="live"&&mode!=="test") || !key.startsWith("sk_"+mode+"_") || key.length<12) return null;
  if(mode==="test") {
    const qaUserId=uuid(process.env.PAYSTACK_TEST_QA_USER_ID);
    try {
      const url=new URL(process.env.APP_URL??process.env.NEXT_PUBLIC_APP_URL??"");
      if(!qaUserId || !hasPinnedPaystackTestDatabase() || url.protocol!=="https:" ||
        url.username || url.password || url.pathname!=="/" || url.search || url.hash ||
        url.hostname==="buildmind.live" || url.hostname.endsWith(".buildmind.live") && !url.hostname.startsWith("staging.")) return null;
      return {mode,key,qaUserId};
    } catch { return null; }
  }
  return {mode,key};
}

async function provider(ctx:ProviderConfig,path:string,body?:Obj):Promise<Obj> {
  // No redirects or arbitrary provider URLs; caller can pass only validated IDs.
  const res=await fetch("https://api.paystack.co"+path,{
    method:body?"POST":"GET",headers:{Authorization:"Bearer "+ctx.key,...(body?{"Content-Type":"application/json"}:{})},
    ...(body?{body:JSON.stringify(body)}:{}),cache:"no-store",redirect:"error",signal:AbortSignal.timeout(8000),
  });
  const payload=obj(await res.json().catch(()=>null));
  if(!res.ok || payload.status!==true) hold("provider_unavailable");
  return payload;
}
async function get(ctx:ProviderConfig,path:string):Promise<Obj> { return obj((await provider(ctx,path)).data); }
async function rpc(name:string,values:Obj):Promise<string> {
  const {data,error}=await createAdminClient().rpc(name,values);
  if(error || typeof data!=="string") hold("receipt_store_unavailable");
  return data as string;
}
async function one(table:string,ctx:ProviderConfig,field:string,value:string):Promise<Obj> {
  const {data,error}=await createAdminClient().from(table).select("*").eq("mode",ctx.mode).eq(field,value).maybeSingle();
  if(error) hold("receipt_store_unavailable");
  return obj(data);
}
function allowOwner(ctx:ProviderConfig,user:string):void {
  if(ctx.mode==="test" && ctx.qaUserId!==user) hold("test_account");
}
export function configuredQuote(tier:PriceTier,founding:boolean):{planCode:string;amount:number}|null {
  const plans=ghsPlanCodes();
  const planCode=tier==="africa"?(founding?plans.africaFounding:plans.africa):(founding?plans.standardFounding:plans.standard);
  const raw=process.env[tier==="africa"?(founding?"PAYSTACK_AMOUNT_AFRICA_FOUNDING":"PAYSTACK_AMOUNT_AFRICA"):(founding?"PAYSTACK_AMOUNT_FOUNDING":"PAYSTACK_AMOUNT_BUILDER")];
  const amount=raw && /^[1-9][0-9]{0,9}$/.test(raw)?cents(Number(raw)):null;
  if(!code(planCode,"PLN") || !amount) return null;
  return {planCode:planCode!,amount};
}
export async function initializeCommittedCheckout(ctx:ProviderConfig,args:{userId:string;email:string;planCode:string;amount:number;callback:string}):Promise<{url:string;reference:string;amount:number}> {
  allowOwner(ctx,args.userId);
  const plan=await get(ctx,"/plan/"+encodeURIComponent(args.planCode));
  if(plan.domain!==ctx.mode || plan.plan_code!==args.planCode || plan.interval!=="monthly" || plan.currency!=="GHS" || plan.amount!==args.amount)
    hold("plan_price_mismatch");
  const reference="bm-"+crypto.randomUUID();
  const result=await rpc("reserve_paystack_checkout",{
    p_user_id:args.userId,p_reference:reference,p_email:args.email,p_mode:ctx.mode,p_plan_code:args.planCode,p_amount_minor:args.amount,p_currency:"GHS",
  });
  if(result!=="reserved") hold(result);
  // One initialize attempt only. No automatic release on ambiguous result or retry.
  let data:Obj;
  try {
    data=obj((await provider(ctx,"/transaction/initialize",{
      email:args.email,amount:args.amount,currency:"GHS",plan:args.planCode,reference,callback_url:args.callback,
      metadata:{user_id:args.userId,plan:"builder",buildmind_commitment_reference:reference},
    })).data);
  } catch { return hold("initialize_ambiguous"); }
  let url:URL;
  try { url=new URL(String(data.authorization_url??"")); } catch { return hold("initialize_ambiguous"); }
  if(data.reference!==reference || url.protocol!=="https:" || url.hostname!=="checkout.paystack.com" || url.username || url.password || url.port)
    hold("initialize_ambiguous");
  return {url:url.href,reference,amount:args.amount};
}

type Transaction = {reference:string;tx:string;amount:number;customerCode:string;customerEmail:string;planCode:string|null;subscriptionCode:string|null;paidAt:string;meta:Obj;status:string};
function normalizeTransaction(data:Obj,ctx:ProviderConfig,expectedRef?:string,allowReversed=false):Transaction {
  const reference=ref(data.reference),tx=id(data.id),amount=cents(data.amount),cust=obj(data.customer);
  const customerCode=code(cust.customer_code,"CUS"),customerEmail=email(cust.email);
  const paidAt=same(date(data.paid_at),date(data.paidAt)),status=text(data.status);
  const planA=code(obj(data.plan_object).plan_code,"PLN"),planB=code(obj(data.plan).plan_code,"PLN")??code(data.plan,"PLN");
  const planCode=same(planA,planB);
  const subA=code(data.subscription_code,"SUB"),subB=code(obj(data.subscription).subscription_code,"SUB");
  const subscriptionCode=same(subA,subB);
  if(!reference || (expectedRef&&reference!==expectedRef) || !tx || !amount || !customerCode || !customerEmail || !paidAt
    || data.domain!==ctx.mode || data.currency!=="GHS" || (status!=="success" && !(allowReversed&&status==="reversed"))
    || (subA&&subB&&!subscriptionCode) || (planA&&planB&&!planCode)) return hold("transaction_unverified");
  return {reference,tx,amount,customerCode,customerEmail,planCode,subscriptionCode,paidAt,meta:metadata(data.metadata),status};
}
export type VerifiedSubscription={code:string;customerCode:string;customerEmail:string;planCode:string;amount:number;status:string;nextPayment:string|null;updated:string|null;emailToken:string|null;invoices:unknown[]};
export async function fetchSubscription(ctx:ProviderConfig,subCode:string):Promise<VerifiedSubscription> {
  if(!code(subCode,"SUB")) return hold("subscription_unverified");
  const s=await get(ctx,"/subscription/"+encodeURIComponent(subCode));
  const cust=obj(s.customer),plan=obj(s.plan),customerCode=code(cust.customer_code,"CUS"),customerEmail=email(cust.email),planCode=code(plan.plan_code,"PLN"),amount=cents(s.amount),status=text(s.status);
  if(s.domain!==ctx.mode || s.subscription_code!==subCode || !customerCode || !customerEmail || !planCode || !amount || !status ||
    plan.domain!==ctx.mode || plan.currency!=="GHS" || plan.interval!=="monthly" || plan.amount!==amount ||
    (cust.domain!==undefined && cust.domain!==ctx.mode)) return hold("subscription_unverified");
  return {code:subCode,customerCode,customerEmail,planCode,amount,status,nextPayment:date(s.next_payment_date),updated:same(date(s.updated_at),date(s.updatedAt)),emailToken:text(s.email_token),invoices:Array.isArray(s.invoices)?s.invoices.slice(0,24):[]};
}
type InvoiceProof={code:string;reference:string;subscriptionCode:string;customerCode:string;amount:number;start:string;end:string;paidAt:string};
function invoiceProof(raw:unknown,ctx:ProviderConfig):InvoiceProof|null {
  const i=obj(raw),transaction=obj(i.transaction),s=obj(i.subscription),cust=obj(i.customer);
  const invoice=code(i.invoice_code,"INV"),reference=ref(transaction.reference),subscriptionCode=code(s.subscription_code,"SUB"),customerCode=code(cust.customer_code,"CUS"),amount=cents(i.amount),
    start=date(i.period_start),end=date(i.period_end),paidAt=date(i.paid_at);
  if(i.domain!==ctx.mode || i.status!=="success" || i.paid!==true || transaction.status!=="success" || !invoice || !reference || !subscriptionCode || !customerCode
     || !amount || transaction.amount!==amount || transaction.currency!=="GHS" || !start || !end || !paidAt || Date.parse(start)>Date.parse(paidAt) || Date.parse(end)<=Date.parse(paidAt)) return null;
  return {code:invoice,reference,subscriptionCode,customerCode,amount,start,end,paidAt};
}
export type SignedEvidence={subscriptionCode?:string; invoice?:unknown; transaction?:unknown; subscription?:VerifiedSubscription; expectedBindingUser?:string};
export async function settleReference(ctx:ProviderConfig,reference:string,expectedUser?:string,evidence:SignedEvidence={}):Promise<string> {
  if(!ref(reference)) return hold("invalid_reference");
  const commitment=await one("paystack_checkout_commitments",ctx,"reference",reference);
  const receipt=await one("paystack_paid_receipts",ctx,"reference",reference);
  const owner=uuid(commitment.user_id)??uuid(receipt.user_id);
  // A browser callback may only ask about its own pinned reference or exact receipt.
  if(expectedUser && owner!==expectedUser) return hold("ownership_mismatch");
  if(owner) allowOwner(ctx,owner);
  const txn=normalizeTransaction(await get(ctx,"/transaction/verify/"+encodeURIComponent(reference)),ctx,reference);
  if(evidence.transaction) {
    const e=obj(evidence.transaction), ec=obj(e.customer);
    if(e.reference!==reference || e.domain!==ctx.mode || e.status!=="success" || id(e.id)!==txn.tx || e.amount!==txn.amount || e.currency!=="GHS"
      || code(ec.customer_code,"CUS")!==txn.customerCode || email(ec.email)!==txn.customerEmail) return hold("signed_charge_mismatch");
  }
  let invoice=evidence.invoice?invoiceProof(evidence.invoice,ctx):null;
  if(evidence.invoice&&!invoice) return hold("invoice_unverified");
  if(invoice&&(invoice.reference!==reference||invoice.customerCode!==txn.customerCode||invoice.amount!==txn.amount||invoice.paidAt!==txn.paidAt)) return hold("invoice_mismatch");
  const metaUser=uuid(txn.meta.user_id);
  if(txn.meta.user_id!==undefined && !metaUser) return hold("metadata_owner_invalid");
  if(receipt.reference) {
    // Existing receipt already proved exact plan/subscription/period. A replay
    // must not derive a fresh interval from a now-advanced subscription.
    if(receipt.transaction_id!==txn.tx || receipt.customer_code!==txn.customerCode || receipt.amount_minor!==txn.amount || receipt.currency!=="GHS"
       || date(receipt.paid_at)!==txn.paidAt || (txn.planCode&&txn.planCode!==receipt.plan_code)
       || (txn.subscriptionCode&&txn.subscriptionCode!==receipt.subscription_code)
       || (evidence.subscriptionCode&&evidence.subscriptionCode!==receipt.subscription_code)
       || (invoice&&(invoice.subscriptionCode!==receipt.subscription_code || invoice.start!==date(receipt.period_start)||invoice.end!==date(receipt.period_end)))) return hold("receipt_mismatch");
    return rpc("apply_paystack_paid",{
      p_mode:ctx.mode,p_reference:reference,p_transaction_id:txn.tx,p_customer_code:txn.customerCode,p_customer_email:txn.customerEmail,
      p_subscription_code:receipt.subscription_code,p_plan_code:receipt.plan_code,p_amount_minor:txn.amount,p_currency:"GHS",
      p_paid_at:txn.paidAt,p_period_start:date(receipt.period_start),p_period_end:date(receipt.period_end),
      p_metadata_user_id:metaUser,p_expected_user_id:expectedUser??evidence.expectedBindingUser??null,
    });
  }
  let subCode=txn.subscriptionCode;
  for(const candidate of [evidence.subscriptionCode,invoice?.subscriptionCode]) {
    if(candidate){if(subCode&&subCode!==candidate) return hold("subscription_mismatch"); subCode=candidate;}
  }
  if(!subCode) return hold("missing_subscription_link");
  const sub=evidence.subscription?.code===subCode?evidence.subscription:await fetchSubscription(ctx,subCode);
  if(sub.customerCode!==txn.customerCode || sub.customerEmail!==txn.customerEmail || sub.amount!==txn.amount
     || (txn.planCode&&txn.planCode!==sub.planCode)) return hold("subscription_mismatch");
  let start:string,end:string;
  if(commitment.reference) {
    if(!owner || metaUser!==owner || txn.meta.buildmind_commitment_reference!==reference || txn.meta.plan!=="builder"
       || commitment.email!==txn.customerEmail || commitment.plan_code!==sub.planCode || commitment.amount_minor!==txn.amount
       || (!txn.planCode && !invoice && !txn.subscriptionCode && !evidence.subscriptionCode)) return hold("commitment_mismatch");
    // Authoritative monthly subscription date, not "now + 30 days".
    start=invoice?.start??txn.paidAt;
    if(!invoice?.end&&!sub.nextPayment) return hold("missing_paid_period");
    end=(invoice?.end??sub.nextPayment)!;
  } else {
    // Renewal must contain exact verified invoice evidence, never active status.
    const binding=await one("paystack_entitlement_bindings",ctx,"subscription_code",subCode);
    const boundOwner=uuid(binding.user_id);
    if(!boundOwner || (evidence.expectedBindingUser&&evidence.expectedBindingUser!==boundOwner) || binding.customer_code!==txn.customerCode || binding.plan_code!==sub.planCode || binding.amount_minor!==txn.amount
      || (metaUser&&metaUser!==boundOwner)) return hold("unverified_renewal");
    allowOwner(ctx,boundOwner);
    if(!invoice) {
      const matches=sub.invoices.map(i=>invoiceProof(i,ctx)).filter((i):i is InvoiceProof=>!!i&&i.reference===reference);
      if(matches.length!==1) return hold("missing_paid_invoice");
      invoice=matches[0];
    }
    if(invoice.subscriptionCode!==subCode || invoice.customerCode!==txn.customerCode || invoice.amount!==txn.amount || invoice.paidAt!==txn.paidAt) return hold("invoice_mismatch");
    start=invoice.start; end=invoice.end;
  }
  const period=Date.parse(end)-Date.parse(start);
  if(Date.parse(start)>Date.parse(txn.paidAt)||Date.parse(end)<=Date.parse(txn.paidAt)||period<25*86400000||period>35*86400000) return hold("invalid_paid_period");
  return rpc("apply_paystack_paid",{
    p_mode:ctx.mode,p_reference:reference,p_transaction_id:txn.tx,p_customer_code:txn.customerCode,p_customer_email:txn.customerEmail,p_subscription_code:subCode,
    p_plan_code:sub.planCode,p_amount_minor:txn.amount,p_currency:"GHS",p_paid_at:txn.paidAt,p_period_start:start,p_period_end:end,
    p_metadata_user_id:metaUser,p_expected_user_id:expectedUser??evidence.expectedBindingUser??null,
  });
}

export async function processLifecycle(ctx:ProviderConfig,event:string,raw:Obj):Promise<string> {
  const failure=event==="invoice.payment_failed";
  const codeValue=code(failure?obj(raw.subscription).subscription_code:raw.subscription_code,"SUB");
  if(!codeValue || raw.domain!==ctx.mode) return hold("lifecycle_unverified");
  // Don't contact provider or grant anything for a first failed charge or legacy account.
  const binding=await one("paystack_entitlement_bindings",ctx,"subscription_code",codeValue);
  const owner=uuid(binding.user_id);
  if(!owner) return hold("unverified_lifecycle");
  allowOwner(ctx,owner);
  const sub=await fetchSubscription(ctx,codeValue);
  if(binding.customer_code!==sub.customerCode || binding.plan_code!==sub.planCode || binding.amount_minor!==sub.amount) return hold("lifecycle_identity_mismatch");
  const eventCustomer=code(obj(raw.customer).customer_code,"CUS");
  if(!eventCustomer || eventCustomer!==sub.customerCode) return hold("lifecycle_customer_mismatch");
  if(failure) {
    const invoice=code(raw.invoice_code,"INV"),due=date(raw.period_start),occurred=date(raw.updated_at)??date(raw.created_at);
    // The failed invoice must also occur in the provider's authenticated
    // subscription invoice history. Missing provider examples are held.
    const matches=sub.invoices.map(obj).filter(i=>i.invoice_code===invoice && i.domain===ctx.mode && i.status==="failed" && i.paid===false &&
      date(i.period_start)===due && code(obj(i.subscription).subscription_code,"SUB")===sub.code && code(obj(i.customer).customer_code,"CUS")===sub.customerCode);
    if(!invoice || !due || !occurred || raw.status!=="failed" || raw.paid!==false || sub.status!=="attention" || matches.length!==1) return hold("failed_invoice_unverified");
    return rpc("apply_paystack_lifecycle",{
      p_mode:ctx.mode,p_subscription_code:sub.code,p_customer_code:sub.customerCode,p_plan_code:sub.planCode,p_kind:"failure",
      p_event_id:"failure:"+invoice,p_occurred_at:occurred,p_due_at:due,
    });
  }
  const kind=event==="subscription.not_renew"?"nonrenew":"disable";
  if(!sub.updated || !(kind==="nonrenew"?["non-renewing","cancelled","canceled","complete","completed","disabled"]:["cancelled","canceled","complete","completed","disabled"]).includes(sub.status))
    return hold("cancellation_unverified");
  return rpc("apply_paystack_lifecycle",{
    p_mode:ctx.mode,p_subscription_code:sub.code,p_customer_code:sub.customerCode,p_plan_code:sub.planCode,
    p_kind:kind,p_event_id:kind+":"+sub.code+":"+sub.updated,p_occurred_at:sub.updated,p_due_at:null,
  });
}

export async function processAdjustment(ctx:ProviderConfig,kind:"refund"|"dispute",event:Obj):Promise<string> {
  const eventId=id(event.id);
  if(!eventId || event.domain!==ctx.mode) return hold("adjustment_unverified");
  const a=await get(ctx,"/"+kind+"/"+encodeURIComponent(eventId));
  const transactionId=id(a.transaction)??id(obj(a.transaction).id);
  const amount=cents(kind==="refund"?a.amount:a.refund_amount);
  const occurred=kind==="refund"?date(a.updatedAt)??date(a.updated_at)??date(a.refunded_at):date(a.resolvedAt)??date(a.resolved_at);
  if(id(a.id)!==eventId || a.domain!==ctx.mode || !transactionId) return hold("adjustment_unverified");
  if(kind==="dispute" && a.status==="resolved" && a.resolution==="declined") return "nonterminal";
  if(a.currency!=="GHS" || !amount || !occurred ||
     (kind==="refund"?a.status!=="processed":a.status!=="resolved"||a.resolution!=="merchant-accepted"))
    return hold("adjustment_unverified");
  const txn=normalizeTransaction(await get(ctx,"/transaction/"+encodeURIComponent(transactionId)),ctx,undefined,true);
  if(txn.tx!==transactionId || amount>txn.amount) return hold("adjustment_transaction_mismatch");
  if(Date.parse(occurred)<Date.parse(txn.paidAt)) return hold("adjustment_time_mismatch");
  const receipt=await one("paystack_paid_receipts",ctx,"reference",txn.reference);
  const commitment=await one("paystack_checkout_commitments",ctx,"reference",txn.reference);
  let owner=uuid(receipt.user_id)??uuid(commitment.user_id);
  let linkedSubscription=txn.subscriptionCode,linkedPlan=txn.planCode;
  const metaUser=uuid(txn.meta.user_id);
  if(txn.meta.user_id!==undefined && !metaUser) return hold("adjustment_owner_invalid");
  if(receipt.reference) {
    if(receipt.transaction_id!==txn.tx || receipt.customer_code!==txn.customerCode || receipt.amount_minor!==txn.amount
      || (linkedSubscription&&linkedSubscription!==receipt.subscription_code) || (linkedPlan&&linkedPlan!==receipt.plan_code))
      return hold("adjustment_identity_mismatch");
    linkedSubscription=code(receipt.subscription_code,"SUB");linkedPlan=code(receipt.plan_code,"PLN");
  } else if(commitment.reference) {
    if(!owner||commitment.email!==txn.customerEmail || commitment.amount_minor!==txn.amount || metaUser!==owner || txn.meta.buildmind_commitment_reference!==txn.reference)
      return hold("adjustment_commitment_mismatch");
  } else {
    // Renewal reversal can arrive before its success receipt. Candidate lookup
    // by UNIQUE bound customer is not identity proof; require the provider's
    // explicit subscription link or its exact paid invoice matching this ref.
    const binding=await one("paystack_entitlement_bindings",ctx,"customer_code",txn.customerCode);
    owner=uuid(binding.user_id);const subCode=code(binding.subscription_code,"SUB");
    if(!owner||!subCode||binding.amount_minor!==txn.amount||(metaUser&&metaUser!==owner)
      ||(linkedSubscription&&linkedSubscription!==subCode)) return hold("unverified_adjustment");
    const sub=await fetchSubscription(ctx,subCode);
    if(sub.customerCode!==txn.customerCode||sub.customerEmail!==txn.customerEmail||sub.amount!==txn.amount
      ||sub.planCode!==binding.plan_code||(linkedPlan&&linkedPlan!==sub.planCode)) return hold("adjustment_binding_mismatch");
    const source=await one("paystack_checkout_commitments",ctx,"reference",String(binding.commitment_reference??""));
    if(source.user_id!==owner||source.email!==txn.customerEmail||source.amount_minor!==txn.amount) return hold("adjustment_binding_mismatch");
    if(!linkedSubscription) {
      const matches=sub.invoices.map(i=>invoiceProof(i,ctx)).filter(i=>i&&i.reference===txn.reference&&i.subscriptionCode===sub.code
        &&i.customerCode===txn.customerCode&&i.amount===txn.amount&&i.paidAt===txn.paidAt);
      if(matches.length!==1) return hold("missing_adjustment_subscription_link");
    }
    linkedSubscription=subCode;linkedPlan=sub.planCode;
  }
  if(!owner||(metaUser&&metaUser!==owner)) return hold("adjustment_identity_mismatch");
  allowOwner(ctx,owner);
  return rpc("apply_paystack_adjustment",{
    p_mode:ctx.mode,p_kind:kind,p_event_id:eventId,p_reference:txn.reference,p_transaction_id:txn.tx,p_currency:"GHS",
    p_amount_minor:amount,p_original_amount_minor:txn.amount,p_occurred_at:occurred,
    p_subscription_code:linkedSubscription,p_customer_code:txn.customerCode,p_plan_code:linkedPlan,p_customer_email:txn.customerEmail,p_metadata_user_id:metaUser,
  });
}

/** Bounded authoritative recovery. No user-editable metadata or active-status grants. */
export async function reconcilePending(ctx:ProviderConfig):Promise<{processed:number;held:number}> {
  const admin=createAdminClient(),deadline=Date.now()+35_000;
  // A short, atomic rotation claim marks scan order only, never payment handled.
  // Held/abandoned references remain pinned and eventually rotate; no starvation.
  const {data,error}=await admin.rpc("claim_paystack_reconcile_batch",{p_mode:ctx.mode,p_test_user_id:ctx.qaUserId??null});
  const claimed=obj(data);
  if(error||!Array.isArray(claimed.commitments)||!Array.isArray(claimed.bindings)||claimed.commitments.length>8||claimed.bindings.length>5)
    return hold("receipt_store_unavailable");
  let processed=0,held=0;
  const accepted=["applied","duplicate_active","duplicate","historical","test_recorded","revoked"];
  for(const raw of claimed.commitments) {
    const row=obj(raw),owner=uuid(row.user_id),reference=ref(row.reference);
    if(Date.now()>deadline||!owner||!reference||(ctx.mode==="test"&&ctx.qaUserId!==owner)){held++;continue;}
    try {
      const result=await settleReference(ctx,reference,owner);
      if(accepted.includes(result)) processed++; else held++;
    } catch { held++; }
  }
  for(const raw of claimed.bindings) {
    const b=obj(raw);
    const owner=uuid(b.user_id),subCode=code(b.subscription_code,"SUB"),paidEnd=date(b.period_end);
    if(Date.now()>deadline||!owner||!subCode||!paidEnd||(ctx.mode==="test"&&ctx.qaUserId!==owner)){held++;continue;}
    try {
      const sub=await fetchSubscription(ctx,subCode);
      if(b.customer_code!==sub.customerCode||b.plan_code!==sub.planCode||b.amount_minor!==sub.amount){held++;continue;}
      // Fetch only explicit paid invoices after the canonical window; never use
      // "active" status/next_payment_date as renewal evidence.
      const later=sub.invoices.map(raw=>({raw,proof:invoiceProof(raw,ctx)})).filter(x=>x.proof&&Date.parse(x.proof.end)>Date.parse(paidEnd))
        .sort((a,z)=>Date.parse(a.proof!.start)-Date.parse(z.proof!.start)).slice(0,2);
      for(const {raw,proof} of later) {
        if(Date.now()>deadline){held++;break;}
        const result=await settleReference(ctx,proof!.reference,undefined,{invoice:raw,subscription:sub,expectedBindingUser:owner});
        if(accepted.includes(result)) processed++; else held++;
      }
      if(!b.canceled_at&&sub.updated&&["non-renewing","cancelled","canceled","complete","completed","disabled"].includes(sub.status)) {
        const kind=sub.status==="non-renewing"?"nonrenew":"disable";
        const result=await rpc("apply_paystack_lifecycle",{
          p_mode:ctx.mode,p_subscription_code:sub.code,p_customer_code:sub.customerCode,p_plan_code:sub.planCode,p_kind:kind,
          p_event_id:kind+":"+sub.code+":"+sub.updated,p_occurred_at:sub.updated,p_due_at:null,
        });
        if(["applied","duplicate"].includes(result)) processed++; else held++;
      }
      // An unlinked or unresolved reversal needs exact signed delivery and
      // provider refund/dispute read (never infer from active/reversed status).
    } catch { held++; }
  }
  return {processed,held};
}
/** Customer-initiated cancellation remains available during an app-level pause.
 * No auth metadata token, no new grant, and no "cancelled" claim before provider confirmation.
 */
export async function cancelPaystackAccount(args:{userId:string;email:string;subscriptionCode:string;customerCode:string|null;periodEnd:string|null;existingCanceledAt?:string|null;canonicalUpdatedAt:string;assertUnchanged:()=>Promise<void>}) {
  const ctx=providerConfig({cancelOnly:true});
  if(!ctx||ctx.mode!=="live"||!code(args.subscriptionCode,"SUB")||!code(args.customerCode,"CUS")) return hold("cancellation_identity_unverified");
  const read=async()=>{
    const s=await get(ctx,"/subscription/"+encodeURIComponent(args.subscriptionCode));
    const cust=obj(s.customer),customer=code(cust.customer_code,"CUS"),plan=code(obj(s.plan).plan_code,"PLN");
    if(s.domain!=="live"||s.subscription_code!==args.subscriptionCode||!customer||email(cust.email)!==args.email||(cust.domain&&cust.domain!=="live")
      || (args.customerCode&&args.customerCode!==customer)||!plan) return hold("cancellation_identity_unverified");
    return {customer,plan,status:text(s.status),token:text(s.email_token),updated:same(date(s.updatedAt),date(s.updated_at))};
  };
  const binding=await one("paystack_entitlement_bindings",ctx,"user_id",args.userId);
  let s=await read();
  if(binding.user_id && (binding.subscription_code!==args.subscriptionCode||binding.customer_code!==s.customer||binding.plan_code!==s.plan))
    return hold("cancellation_binding_mismatch");
  const stopped=(status:string|null)=>!!status&&["non-renewing","cancelled","canceled","complete","completed","disabled"].includes(status);
  if(!stopped(s.status)) {
    if(!s.token||s.token.length>512||!["active","attention","pending"].includes(s.status??"")) return hold("cancellation_identity_unverified");
    await args.assertUnchanged();
    // One explicitly user-requested change; on ambiguity, do not retry in this handler.
    await provider(ctx,"/subscription/disable",{code:args.subscriptionCode,token:s.token});
    s=await read();
    if(!stopped(s.status)) return hold("cancellation_not_confirmed");
  }
  await args.assertUnchanged();
  if(binding.user_id) {
    if(!s.updated) return hold("cancellation_not_confirmed");
    const kind=s.status==="non-renewing"?"nonrenew":"disable";
    const result=await rpc("apply_paystack_lifecycle",{
      p_mode:"live",p_subscription_code:args.subscriptionCode,p_customer_code:s.customer,p_plan_code:s.plan,p_kind:kind,
      p_event_id:kind+":"+args.subscriptionCode+":"+s.updated,p_occurred_at:s.updated,p_due_at:null,p_expected_updated_at:args.canonicalUpdatedAt,
    });
    if(!["applied","duplicate"].includes(result)) return hold("cancellation_local_reconciliation");
  } else if(!args.existingCanceledAt) {
    // Legacy access is preserved, including a previously unknown paid end.
    // Only a matching canonical Paystack record is marked non-renewing.
    let update=createAdminClient().from("subscriptions").update({canceled_at:s.updated??new Date().toISOString()})
      .eq("user_id",args.userId).eq("provider","paystack").eq("provider_subscription_id",args.subscriptionCode).eq("updated_at",args.canonicalUpdatedAt).is("canceled_at",null);
    if(args.customerCode) update=update.eq("provider_customer_id",args.customerCode);
    const result=await update.select("user_id").maybeSingle();
    if(result.error||!result.data) return hold("cancellation_local_reconciliation");
  }
  const end=args.periodEnd && Number.isFinite(Date.parse(args.periodEnd))?args.periodEnd:null;
  return {accessUntil:end,periodKnown:!!end};
}
