"""Concurrent native fixture (run only against a disposable database)."""
import os, subprocess, time
assert os.environ.get("PGDATABASE") == "buildmind_paystack_fixture", "Refusing non-fixture DB"
def psql(sql, name="fixture_check"):
    env={**os.environ,"PGAPPNAME":name}
    return subprocess.check_output(["psql","-XAt","-v","ON_ERROR_STOP=1","-c",sql],env=env,text=True).strip()
def process(sql,name):
    return subprocess.Popen(["psql","-XAt","-v","ON_ERROR_STOP=1","-c",sql],env={**os.environ,"PGAPPNAME":name},stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
def uid(n): return "00000000-0000-4000-8000-"+str(n).zfill(12)
def ref(n): return "bm-"+uid(n)
def reserve(n,refn=None):
    return f"SELECT public.reserve_paystack_checkout('{uid(n)}','{ref(refn or n)}','u{n}@example.invalid','live','PLN_fixture',44500,'GHS');"
def paid(n,at):
    return f"SELECT public.apply_paystack_paid('live','{ref(n)}','{n}','CUS_{n}','u{n}@example.invalid','SUB_{n}','PLN_fixture',44500,'GHS','{at}','{at}','{at}'::timestamptz+interval '30 days','{uid(n)}',NULL);"
def wait_lock(name):
    for _ in range(100):
        if psql(f"SELECT count(*) FROM pg_stat_activity WHERE application_name='{name}' AND wait_event_type='Lock'")=="1": return
        time.sleep(.05)
    raise AssertionError("did not observe independent session lock wait")
def race(first,second,expected1,expected2,label):
    a=process("BEGIN;"+first+"SELECT pg_sleep(2);COMMIT;",label+"_a")
    for _ in range(80):
        if psql(f"SELECT count(*) FROM pg_stat_activity WHERE application_name='{label}_a' AND wait_event='PgSleep'")=="1": break
        time.sleep(.025)
    else: raise AssertionError("first session failed to enter sleep")
    b=process(second,label+"_b")
    wait_lock(label+"_b")
    ao,ae=a.communicate(timeout=10);bo,be=b.communicate(timeout=10)
    assert a.returncode==0,(ao,ae);assert b.returncode==0,(bo,be)
    assert expected1 in ao.splitlines(),ao
    assert expected2 in bo.splitlines(),bo
    print("PASS",label,"independent PostgreSQL lock observed")
print("Native DB version:",psql("SHOW server_version"))
race(reserve(9),reserve(9,109),"reserved","existing_attempt","reservation_race")
assert psql(f"SELECT count(*) FROM public.paystack_checkout_commitments WHERE user_id='{uid(9)}'")=="1"
at=psql("SELECT now()")
race(paid(9,at),paid(9,at),"applied","duplicate_active","payment_race")
assert psql(f"SELECT count(*) FROM public.paystack_paid_receipts WHERE user_id='{uid(9)}'")=="1"
assert psql(f"SELECT amount_minor FROM public.subscriptions WHERE user_id='{uid(9)}'")=="44500"
assert psql(f"SELECT count(*) FROM public.paystack_payment_notice_outbox WHERE user_id='{uid(9)}'")=="2"
assert psql(reserve(10))=="reserved"
at=psql("SELECT now()")
refund=f"SELECT public.apply_paystack_adjustment('live','refund','R10','{ref(10)}','10','GHS',44500,44500,'{at}','SUB_10','CUS_10','PLN_fixture','u10@example.invalid','{uid(10)}');"
race(refund,paid(10,at),"terminal","revoked","refund_before_success_race")
assert psql(f"SELECT plan FROM public.subscriptions WHERE user_id='{uid(10)}'")=="free"
assert psql(reserve(11))=="reserved"
at=psql("SELECT now()")
refund=f"SELECT public.apply_paystack_adjustment('live','refund','R11','{ref(11)}','11','GHS',44500,44500,'{at}');"
race(paid(11,at),refund,"applied","terminal","success_before_refund_race")
assert psql(f"SELECT plan FROM public.subscriptions WHERE user_id='{uid(11)}'")=="free"
print("PASS concurrent checkout, receipt, reversal both orderings")

# Independent foreign-provider insertion after an open commitment; concurrent
# Paystack transaction must either detect it or atomically abort its receipt.
assert psql(reserve(14))=="reserved"
at=psql("SELECT now()")
a=process(f"BEGIN;INSERT INTO public.subscriptions(user_id,plan,status,provider,provider_reference) VALUES('{uid(14)}','builder','active','polar','polar-race');SELECT pg_sleep(2);COMMIT;","foreign_race_a")
for _ in range(80):
    if psql("SELECT count(*) FROM pg_stat_activity WHERE application_name='foreign_race_a' AND wait_event='PgSleep'")=="1": break
    time.sleep(.025)
else: raise AssertionError("foreign insert not in flight")
b=process(paid(14,at),"foreign_race_b")
wait_lock("foreign_race_b")
ao,ae=a.communicate(timeout=10);bo,be=b.communicate(timeout=10)
assert a.returncode==0,(ao,ae)
assert (b.returncode==0 and "legacy_or_other_provider" in bo) or (b.returncode!=0 and "conflicting entitlement projection" in be),(bo,be)
assert psql(f"SELECT provider||':'||plan||':'||provider_reference FROM public.subscriptions WHERE user_id='{uid(14)}'")=="polar:builder:polar-race"
assert psql(f"SELECT count(*) FROM public.paystack_paid_receipts WHERE user_id='{uid(14)}'")=="0"
assert psql(f"SELECT count(*) FROM public.paystack_entitlement_bindings WHERE user_id='{uid(14)}'")=="0"
print("PASS native foreign provider insertion race; receipt rollback")

def historical(n):
    assert psql(reserve(n))=="reserved"
    psql(f"UPDATE public.paystack_checkout_commitments SET reserved_at=now()-interval '31 days' WHERE reference='{ref(n)}'")
    sql=f"SELECT public.apply_paystack_paid('live','{ref(n)}','{n}','CUS_{n}','u{n}@example.invalid','SUB_{n}','PLN_fixture',44500,'GHS',now()-interval '31 days',now()-interval '31 days',now()-interval '1 day','{uid(n)}',NULL)"
    assert psql(sql)=="historical"
def renewal(n,at):
    return f"SELECT public.apply_paystack_paid('live','{ref(n+100)}','{n+100}','CUS_{n}','u{n}@example.invalid','SUB_{n}','PLN_fixture',44500,'GHS','{at}','{at}','{at}'::timestamptz+interval '30 days',NULL,NULL);"
def reversal(n,at):
    return f"SELECT public.apply_paystack_adjustment('live','refund','R{n+100}','{ref(n+100)}','{n+100}','GHS',44500,44500,'{at}','SUB_{n}','CUS_{n}','PLN_fixture','u{n}@example.invalid',NULL);"
historical(17)
at=psql("SELECT now()")
race(reversal(17,at),renewal(17,at),"terminal","revoked","renewal_refund_before_success")
assert psql(f"SELECT plan FROM public.subscriptions WHERE user_id='{uid(17)}'")=="free"
assert psql(f"SELECT count(*) FROM public.paystack_payment_notice_outbox WHERE user_id='{uid(17)}'")=="0"
historical(18)
at=psql("SELECT now()")
race(renewal(18,at),reversal(18,at),"applied","terminal","renewal_success_before_refund")
assert psql(f"SELECT plan FROM public.subscriptions WHERE user_id='{uid(18)}'")=="free"
assert psql(f"SELECT count(*) FROM public.paystack_payment_notice_outbox WHERE user_id='{uid(18)}' AND suppressed_at IS NOT NULL")=="1"
print("PASS renewal reversal both orderings; no grant or unsuppressed notice")
