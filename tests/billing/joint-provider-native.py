"""Disposable joint native SQL proof, no external DB or provider."""
import os, subprocess, time, sys
assert os.environ.get("PGDATABASE")=="buildmind_joint_billing_fixture"
BASE=["psql","-XqAt","-v","ON_ERROR_STOP=1","-v","VERBOSITY=verbose"]
def run(q, role=False, ok=True):
    a=subprocess.run(BASE+["-c",("SET ROLE service_role; " if role else "")+q],capture_output=True,text=True)
    if ok and a.returncode: raise AssertionError(a.stderr)
    return a
def sql(q, role=False): return run(q,role).stdout.strip()
def eq(a,b,label): assert a==b,(label,a,b); print("PASS",label,flush=True)
def uid(n):return f"00000000-0000-4000-8000-{n:012d}"
def ref(n):return f"bm-{uid(n)}"
def reserve(n,mode="live"):return f"SELECT public.reserve_paystack_checkout('{uid(n)}','{ref(n)}','u{n}@example.invalid','{mode}','PLN_fixture',44500,'GHS')"
def pay(n,mode="live",expected="NULL"):return f"SELECT public.apply_paystack_paid('{mode}','{ref(n)}','{n}','CUS_{n}','u{n}@example.invalid','SUB_{n}','PLN_fixture',44500,'GHS',now(),now(),now()+interval '30 days','{uid(n)}',{expected})"
def polar(n, tag=None, sub=None):
    tag=tag or str(n);sub=sub or str(n)
    return f"SELECT public.apply_polar_entitlement('event-{tag}','order-{tag}','order.paid','subscription_create',date_trunc('day',now())-interval '1 day','{uid(n)}','polar-{sub}','customer-{sub}','product',date_trunc('day',now())-interval '1 day',date_trunc('day',now())+interval '29 days',100,'USD',false)"
def lifecycle(n,kind,tag,when):
    return f"SELECT public.apply_polar_entitlement('event-{tag}',NULL,'subscription.{kind}',NULL,{when},'{uid(n)}','polar-{n}','customer-{n}','product',NULL,NULL,NULL,NULL,false)"
def rows(table,n): return sql(f"SELECT count(*) FROM public.{table} WHERE user_id='{uid(n)}'")
def canonical(n):return sql(f"SELECT provider||':'||plan||':'||status FROM public.subscriptions WHERE user_id='{uid(n)}'")
def race(label, first, second, first_expected, second_allowed, error_allowed):
    tag=lambda n: {**os.environ,"PGAPPNAME":label+n}
    a=subprocess.Popen(BASE,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,env=tag("_a"),bufsize=1)
    b=None
    try:
        a.stdin.write("BEGIN; SET LOCAL ROLE service_role; "+first+";\n");a.stdin.flush()
        import select
        assert select.select([a.stdout],[],[],10)[0],label
        eq(a.stdout.readline().strip(),first_expected,label+" first transaction")
        b=subprocess.Popen(BASE+["-c","SET ROLE service_role; "+second+";"],stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,env=tag("_b"))
        deadline=time.monotonic()+8
        while time.monotonic()<deadline:
            if sql(f"SELECT EXISTS(SELECT FROM pg_stat_activity a,pg_stat_activity b WHERE a.application_name='{label}_a' AND b.application_name='{label}_b' AND a.pid=ANY(pg_blocking_pids(b.pid)))")=="t":break
            if b.poll() is not None:raise AssertionError("contender did not block")
            time.sleep(.05)
        else:raise AssertionError("no lock wait")
        a.stdin.write("COMMIT;\n\\q\n");a.stdin.flush();a.wait(timeout=10)
        assert a.returncode==0
        out,err=b.communicate(timeout=10)
        assert (b.returncode==0 and out.strip() in second_allowed) or (b.returncode!=0 and error_allowed and error_allowed in err),(label,out,err)
        print("PASS",label,"independent blocked contender denied/held",flush=True)
    finally:
        for p in (a,b):
            if p and p.poll() is None:p.kill();p.wait()
if sys.argv[1]=="original":
    sql("ALTER ROLE service_role BYPASSRLS; GRANT SELECT,UPDATE ON public.subscriptions TO service_role; INSERT INTO auth.users(id,email) SELECT ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'u'||n||'@example.invalid' FROM generate_series(101,109) n")
    for n in (101,102):eq(sql(reserve(n),True),"reserved","exact Paystack reservation "+str(n))
    race("polar_first",polar(101),pay(101),"applied",{"legacy_or_other_provider"},"Paystack conflicting entitlement projection")
    eq(canonical(101),"polar:builder:active","Polar winner unchanged")
    eq(rows("paystack_paid_receipts",101),"0","losing Paystack receipt rolled back")
    eq(rows("paystack_entitlement_bindings",101),"0","losing Paystack binding rolled back")
    eq(rows("paystack_payment_notice_outbox",101),"0","losing Paystack notice absent")
    race("paystack_first",pay(102),polar(102),"applied",{"ownership_mismatch"},"Protected Polar entitlement changed concurrently")
    eq(canonical(102),"paystack:builder:active","Paystack winner unchanged")
    eq(rows("polar_entitlement_receipts",102),"0","losing Polar receipt rolled back")
    eq(sql(polar(103,tag="foreign",sub="101"),True),"ownership_mismatch","foreign Polar identity cannot grant")
    eq(sql(pay(102,expected=f"'{uid(103)}'"),True),"ownership_mismatch","foreign Paystack expected user cannot claim")
    eq(sql(reserve(103,"test"),True),"reserved","test-only reservation")
    eq(sql(pay(103,"test"),True),"test_recorded","test-only receipt")
    eq(canonical(103),"","test receipt cannot grant live")
    eq(sql(lifecycle(102,"revoked","foreign-terminal","now()"),True),"ownership_mismatch","foreign Polar terminal cannot revoke Paystack")
    eq(canonical(102),"paystack:builder:active","foreign terminal preserved Paystack")
    eq(sql("SELECT has_table_privilege('service_role','public.subscriptions','UPDATE')::text"),"true","fixture role update grant proves actual trigger denial")
    denied=run(f"UPDATE public.subscriptions SET canceled_at=now() WHERE user_id='{uid(101)}'",True,ok=False)
    assert denied.returncode!=0 and "42501" in denied.stderr and "Polar entitlement must use the canonical projector" in denied.stderr,denied.stderr
    print("REPRODUCED RELEASE BLOCKER: canonical Polar direct scheduling marker denied by actual guard (42501)",flush=True)
    eq(sql(f"SELECT canceled_at IS NULL FROM public.subscriptions WHERE user_id='{uid(101)}'"),"t","blocked marker leaves row unchanged")

if sys.argv[1]=="admission":
    sql("INSERT INTO auth.users(id,email) SELECT ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'u'||n||'@example.invalid' FROM generate_series(201,216) n")
    product=uid(990)
    def reserve_polar(n,mode="live",attempt=None,price=3900,email=None):
        return f"SELECT public.reserve_polar_checkout('{uid(n)}','{uid(attempt or n)}','{email or f'u{n}@example.invalid'}','{mode}','{product}',{price},'USD')"
    def bind(n,attempt=None,mode="live",checkout=900):
        return f"SELECT public.bind_polar_checkout('{uid(n)}','{uid(attempt or n)}','{mode}','{product}','{uid(checkout)}')"
    race("polar_admission_first",reserve_polar(201),reserve(201),"reserved",{"existing_attempt"},None)
    race("paystack_admission_first",reserve(202),reserve_polar(202),"reserved",{"existing_attempt"},None)
    race("polar_double_admission",reserve_polar(203),reserve_polar(203,attempt=204),"reserved",{"existing_attempt"},None)
    eq(rows("polar_checkout_commitments",201),"1","Polar checkout race persisted once")
    eq(rows("paystack_checkout_commitments",201),"0","Polar winner prevented Paystack attempt")
    eq(rows("polar_checkout_commitments",202),"0","Paystack winner prevented Polar attempt")
    eq(rows("paystack_checkout_commitments",202),"1","Paystack checkout race persisted once")
    eq(sql(reserve_polar(203),True),"existing_attempt","retry cannot authorize a second provider call")
    eq(sql(reserve_polar(204,price=3901),True),"invalid","different fixed price denied")
    eq(sql(reserve_polar(204,email="wrong@example.invalid"),True),"invalid","wrong owner email denied")
    eq(sql(reserve_polar(204),True),"reserved","independent owner admitted")
    eq(sql(bind(204,attempt=201),True),"ownership_mismatch","foreign checkout attachment denied")
    eq(sql(bind(201,mode="test"),True),"ownership_mismatch","wrong environment attachment denied")
    eq(sql(bind(201),True),"bound","provider checkout identity attached once")
    eq(sql(bind(201),True),"duplicate","same identity attachment idempotent")
    eq(sql(bind(201,checkout=901),True),"ownership_mismatch","provider checkout cannot be replaced")
    eq(sql(bind(204),True),"ownership_mismatch","same provider checkout cannot bind another owner")
    eq(sql(bind(204,checkout=902),True),"bound","distinct checkout attachment succeeds")
    eq(sql(reserve_polar(205,"test"),True),"reserved","isolated test reservation")
    eq(sql(reserve(205,"test"),True),"existing_attempt","same-mode second provider denied")
    eq(sql(reserve(205,"live"),True),"reserved","test reservation does not block live mode")
    sql(f"INSERT INTO public.subscriptions(user_id,plan,status) VALUES ('{uid(206)}','builder','active'),('{uid(207)}','free','processing')")
    eq(sql(reserve_polar(206),True),"legacy_or_other_provider","legacy unlinked builder remains held")
    eq(sql(reserve(206),True),"legacy_or_other_provider","legacy unlinked builder held on both providers")
    eq(sql(reserve_polar(207),True),"legacy_or_other_provider","uncertain existing processing state denied")
    eq(sql(reserve(207),True),"legacy_or_other_provider","uncertain existing processing denied on both providers")
    eq(sql(reserve(208),True),"reserved","existing verified Paystack initial attempt")
    eq(sql(pay(208),True),"applied","existing Paystack receipt still projects")
    eq(sql(reserve_polar(208),True),"existing_subscription","verified Paystack subscriber held")
    eq(sql(polar(209),True),"applied","exact original Polar receipt still projects")
    eq(sql(reserve_polar(209),True),"legacy_or_other_provider","verified Polar subscriber held")
    eq(sql(reserve(209),True),"legacy_or_other_provider","verified Polar subscriber held on both providers")
    denied=run("INSERT INTO public.polar_checkout_commitments(attempt_id,user_id,mode,product_id,amount_minor,currency) VALUES ('"+uid(210)+"','"+uid(210)+"','live','"+product+"',3900,'USD')",True,ok=False)
    assert denied.returncode!=0 and "42501" in denied.stderr,denied.stderr
    eq(sql("SELECT has_function_privilege('authenticated','public.reserve_polar_checkout(uuid,uuid,text,text,uuid,integer,text)','EXECUTE')::text"),"false","authenticated role cannot reserve checkout")
    eq(sql("SELECT has_function_privilege('anon','public.bind_polar_checkout(uuid,uuid,text,uuid,uuid)','EXECUTE')::text"),"false","anonymous cannot attach checkout")
    eq(sql("SELECT count(*) FROM public.polar_checkout_commitments WHERE bound_at IS NOT NULL"),"2","only exact recorded identities bound")
    print("PASS: joint admission proof; production provider calls and original receipt compatibility are separate gates",flush=True)

if sys.argv[1]=="committed":
    product=uid(990)
    def reserve_polar(n,mode="live"):
        return f"SELECT public.reserve_polar_checkout('{uid(n)}','{uid(n)}','u{n}@example.invalid','{mode}','{product}',3900,'USD')"
    def bind(n,mode="live",checkout=950):
        return f"SELECT public.bind_polar_checkout('{uid(n)}','{uid(n)}','{mode}','{product}','{uid(checkout)}')"
    def first(n,mode="live",checkout=950,quote="true",amount=3900,tag=None,prod=None):
        tag=tag or str(n)
        checkout_arg="NULL" if checkout is None else f"'{uid(checkout)}'"
        return f"SELECT public.apply_polar_committed_first_order('committed-event-{tag}','committed-order-{tag}','order.paid','subscription_create',date_trunc('day',now())-interval '1 day','{uid(n)}','polar-{n}','customer-{n}','{prod or product}',date_trunc('day',now())-interval '1 day',date_trunc('day',now())+interval '29 days',{amount},'USD',false,'{mode}',{checkout_arg},{quote})"
    eq(sql(first(211),True),"awaiting_checkout_commitment","unreserved signed order held")
    eq(rows("polar_entitlement_receipts",211),"0","unreserved order writes no receipt")
    eq(sql(reserve_polar(211),True),"reserved","reserve exact owner")
    eq(sql(first(211),True),"awaiting_checkout_commitment","receipt before bind is retryable")
    eq(sql(bind(211),True),"bound","bind exact checkout")
    eq(sql(first(211,mode="test"),True),"awaiting_checkout_commitment","foreign mode held")
    eq(sql(first(211,checkout=951),True),"awaiting_checkout_commitment","foreign checkout held")
    eq(sql(first(211,checkout=None),True),"awaiting_checkout_commitment","missing checkout held")
    eq(sql(first(211,prod=uid(989)),True),"awaiting_checkout_commitment","different product held")
    eq(sql(first(211,quote="false"),True),"awaiting_checkout_commitment","nonstandard paid quote held")
    eq(sql(first(211,amount=3899),True),"awaiting_checkout_commitment","short payment held even if quote flag true")
    eq(rows("polar_entitlement_receipts",211),"0","all invalid attempts leave receipt absent")
    race("committed_paid_first",first(211),reserve(211),"applied",{"existing_attempt"},None)
    eq(canonical(211),"polar:builder:active","committed receipt grants Builder exactly once")
    eq(sql(first(211),True),"duplicate","exact signed retry is idempotent")
    eq(rows("polar_entitlement_receipts",211),"1","only first paid receipt persists")
    eq(sql(first(211,tag="second"),True),"stale","second order cannot start another subscription")
    eq(sql(reserve_polar(212),True),"reserved","separate owner admitted")
    eq(sql(bind(212,checkout=952),True),"bound","separate identity bound")
    eq(sql(first(212,checkout=950),True),"awaiting_checkout_commitment","other owner checkout denied")
    eq(sql(first(212,checkout=952,amount=4200),True),"applied","fixed net amount plus lawful tax accepted by route")
    eq(sql("SELECT has_function_privilege('authenticated','public.apply_polar_committed_first_order(text,text,text,text,timestamptz,uuid,text,text,text,timestamptz,timestamptz,integer,text,boolean,text,text,boolean)','EXECUTE')::text"),"false","authenticated cannot call committed projector")
    print("PASS: committed initial-order admission proof",flush=True)

if sys.argv[1]=="refunds":
    product=uid(990)
    def reserve_polar(n):
        return f"SELECT public.reserve_polar_checkout('{uid(n)}','{uid(n)}','u{n}@example.invalid','live','{product}',3900,'USD')"
    def bind(n,checkout):
        return f"SELECT public.bind_polar_checkout('{uid(n)}','{uid(n)}','live','{product}','{uid(checkout)}')"
    def paid(n,checkout,tag=None,cycle=False):
        tag=tag or str(n)
        start="date_trunc('day',now())+interval '29 days'" if cycle else "date_trunc('day',now())-interval '1 day'"
        end="date_trunc('day',now())+interval '59 days'" if cycle else "date_trunc('day',now())+interval '29 days'"
        reason="subscription_cycle" if cycle else "subscription_create"
        return f"SELECT public.apply_polar_paid_after_refund_guard('committed-event-{tag}','committed-order-{tag}','order.paid','{reason}',{start},'{uid(n)}','polar-{n}','customer-{n}','{product}',{start},{end},3900,'USD',false,'live','{uid(checkout)}',true)"
    def refund(n,event,order=None,amount=3900,full="true",owner=None):
        return f"SELECT public.apply_polar_order_refund('live','refund-{event}','committed-order-{order or n}','{uid(owner or n)}','polar-{n}','customer-{n}','{product}',{amount},0,3900,{full},now())"
    eq(sql(refund(211,"partial",amount=500,full="false"),True),"partial","partial signed refund preserves access")
    eq(canonical(211),"polar:builder:active","partial refund preserves paid plan")
    eq(sql(refund(211,"foreign",owner=213),True),"ownership_mismatch","foreign actual order refund cannot remove Builder")
    eq(sql(refund(211,"full"),True),"refunded","full signed exact current order refund")
    eq(canonical(211),"polar:free:active","exact full refund removed paid plan without rewriting lifecycle")
    eq(sql(refund(211,"full"),True),"duplicate","duplicate full refund idempotent")
    eq(sql(paid(211,950),True),"refunded","delayed original first order cannot restore refunded plan")
    eq(sql(paid(211,950,tag="211-next",cycle=True),True),"applied","future exact independently paid cycle restores access")
    eq(sql(refund(211,"late-old"),True),"refunded","late refund old order records history")
    eq(canonical(211),"polar:builder:active","old refund cannot evict later paid cycle")
    for n,c in [(213,953),(214,954)]:
        eq(sql(reserve_polar(n),True),"reserved","fresh exact reservation "+str(n))
        eq(sql(bind(n,c),True),"bound","fresh exact checkout bound "+str(n))
    race("refund_before_paid",refund(213,"first"),paid(213,953),"refunded",{"refunded"},None)
    eq(canonical(213),"","no entitlement when full refund delivered first")
    eq(rows("polar_entitlement_receipts",213),"0","full refund precludes delayed first paid receipt")
    race("paid_before_refund",paid(214,954),refund(214,"second"),"applied",{"refunded"},None)
    eq(canonical(214),"polar:free:active","paid-first then full refund removes only exact plan")
    eq(sql("SELECT has_function_privilege('authenticated','public.apply_polar_order_refund(text,text,text,uuid,text,text,text,integer,integer,integer,boolean,timestamptz)','EXECUTE')::text"),"false","refund projector restricted to service")
    eq(sql("SELECT has_table_privilege('anon','public.polar_refund_receipts','SELECT')::text"),"false","refund ledger private")
    print("PASS: independent full-refund/paid lock races and exact-order projection",flush=True)
