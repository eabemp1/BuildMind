"""Disposable proof of a cancellation-safe phased migration order. Never use hosted DB."""
import os, subprocess

assert os.environ.get("PGDATABASE") == "buildmind_joint_billing_fixture"
assert os.environ.get("PGHOST") == "127.0.0.1"
assert os.environ.get("PGUSER") == "fixture"
BASE=["psql","-XqAt","-v","ON_ERROR_STOP=1","-v","VERBOSITY=verbose"]
def run(q, role=False, ok=True):
    p=subprocess.run(BASE+["-c",("SET ROLE service_role; " if role else "")+q],capture_output=True,text=True)
    if ok and p.returncode: raise AssertionError(p.stderr)
    return p
def sql(q,role=False):
    return run(q,role).stdout.strip()
def eq(found,want,label):
    assert found==want,(label,found,want)
    print("PASS",label,flush=True)
def apply(path):
    subprocess.run(BASE+["-f",path],check=True,stdout=subprocess.DEVNULL)
def uid(n):return f"00000000-0000-4000-8000-{n:012d}"
def mark(n,provider,ts,version=None):
    # Source #225 CAS-shaped conditional legacy marker only, #224 legacy fallback
    # uses same canonical owner/provider/customer/source-updated-at guard.
    version=version or sql(f"SELECT updated_at::text FROM public.subscriptions WHERE user_id='{uid(n)}'")
    return f"""UPDATE public.subscriptions SET canceled_at='{ts}'
      WHERE user_id='{uid(n)}' AND provider='{provider}'
      AND provider_subscription_id='sub-{n}' AND provider_customer_id='customer-{n}'
      AND updated_at='{version}'::timestamptz
      AND canceled_at IS NULL RETURNING user_id"""
def snapshot():
    return sql("""SELECT jsonb_agg(to_jsonb(s) - ARRAY['is_founding_member','polar_product_id','polar_paid_at','polar_lifecycle_at'] ORDER BY user_id)::text
                  FROM public.subscriptions s WHERE user_id IN ('"""+uid(201)+"','"+uid(202)+"','"+uid(203)+"','"+uid(204)+"')")
sql("ALTER ROLE service_role BYPASSRLS; GRANT SELECT,UPDATE ON public.subscriptions TO service_role;")
# Model a preexisting canonical Polar record with previously widened constraint,
# no new projector/guard; this is SYNTHETIC, not a claim about production.
sql("""ALTER TABLE public.subscriptions DROP CONSTRAINT subscriptions_provider_check;
ALTER TABLE public.subscriptions ADD CONSTRAINT subscriptions_provider_check CHECK(provider IN('paystack','stripe','polar'));
INSERT INTO auth.users(id,email) SELECT ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'fixture'||n||'@example.invalid' FROM generate_series(201,204) n;
INSERT INTO public.subscriptions(user_id,plan,status,provider,provider_subscription_id,provider_customer_id,current_period_start,current_period_end,amount_minor,currency)
SELECT id,'builder','active',case when right(id::text,1) IN ('1','3') then 'paystack' else 'polar' end,
'sub-'||(right(id::text,3)::int),'customer-'||(right(id::text,3)::int),'2026-12-01','2027-01-31',100,
case when right(id::text,1) IN ('1','3') then 'GHS' else 'USD' end FROM auth.users""")
eq(sql("SELECT to_regclass('public.paystack_entitlement_bindings') IS NULL AND NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='guard_polar_subscription_write')"),"t","before migration: no new receipt table or Polar guard")
# Legacy cancellation known before schema. Two other rows are reserved for after.
eq(sql(mark(201,"paystack","2026-12-20"),True),uid(201),"old Paystack marker can be recorded")
eq(sql(mark(202,"polar","2026-12-20"),True),uid(202),"old Polar marker can be recorded")
before=snapshot()
apply("supabase/migrations/20261230101500_paystack_receipt_integrity.sql")
eq(snapshot(),before,"Paystack-first migration preserves all preexisting canonical customer fields")
eq(sql("SELECT count(*) FROM public.paystack_entitlement_bindings"),"0","new Paystack bindings empty; legacy rows not fabricated")
eq(sql("SELECT count(*) FROM public.paystack_paid_receipts"),"0","new receipt ledger begins empty, no invented payment")
eq(sql("SELECT NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgname='guard_polar_subscription_write')"),"t","phase A does not introduce Polar marker blocker")
eq(sql(mark(203,"paystack","2026-12-21","2000-01-01T00:00:00Z"),True),"","phase A stale CAS marker rejected")
eq(sql(mark(203,"paystack","2026-12-21"),True),uid(203),"phase A old app Paystack cancellation preserved")
eq(sql(mark(204,"polar","2026-12-21"),True),uid(204),"phase A old app Polar cancellation preserved")
# Phase B app deployment is simulated by the exact route fixture tests in the
# full CI. New Polar route only reports upstream-confirmed scheduling pending
# and makes no direct marker writes. New Paystack route now sees receipt tables.
# Reopen only synthetic markers to exercise guard behavior with future DDL.
sql(f"UPDATE public.subscriptions SET canceled_at=NULL WHERE user_id IN ('{uid(203)}','{uid(204)}')")
phase_a=snapshot()
apply("supabase/migrations/20261218000100_polar_entitlement_projection.sql")
apply("supabase/migrations/20261229011000_polar_terminal_revocation_order.sql")
eq(snapshot(),phase_a,"phase C Polar DDL preserves legacy canonical fields and recorded markers")
eq(sql("SELECT count(*) FROM public.polar_entitlement_receipts"),"0","new Polar ledger begins empty, no fake payment history")
eq(sql(mark(203,"paystack","2026-12-22"),True),uid(203),"phase C legacy Paystack marker still allowed")
denied=run(mark(204,"polar","2026-12-22"),True,False)
assert denied.returncode!=0 and "42501" in denied.stderr and "Polar entitlement must use the canonical projector" in denied.stderr,denied.stderr
print("PASS phase C old Polar marker path blocked by real trigger; never roll back to old source after this point",flush=True)
eq(sql(f"SELECT canceled_at IS NULL FROM public.subscriptions WHERE user_id='{uid(204)}'"),"t","guard denial did not change canonical marker")
eq(sql(f"SELECT plan||':'||status||':'||provider FROM public.subscriptions WHERE user_id='{uid(204)}'"),"builder:active:polar","guard denial preserves existing access and provider")
eq(sql("SELECT count(*) FROM public.paystack_paid_receipts"),"0","no paid receipts written during phased fixture")
# Same preexisting legacy users remain while the exact joint native suite adds
# new, independent owners and demonstrates both competing lock orders.
subprocess.run(["python3","tests/billing/joint-provider-native.py","original"],check=True)
print("PASS reverse migration ordering preserves phased legacy behavior and joint provider ownership",flush=True)
