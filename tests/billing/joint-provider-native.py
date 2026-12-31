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
def version(n):return sql(f"SELECT updated_at::text FROM public.subscriptions WHERE user_id='{uid(n)}'")
def marker(n,when,cancel=True,stamp=None,owner=None,customer=None):
    return f"SELECT public.apply_polar_verified_schedule_marker('{uid(owner or n)}','polar-{n}','{customer or 'customer-'+str(n)}','product','{stamp or version(n)}',date_trunc('day',now())+interval '29 days',{when},{str(cancel).lower()})"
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
else:
    f="public.apply_polar_verified_schedule_marker(uuid,text,text,text,timestamptz,timestamptz,timestamptz,boolean)"
    for role,expected in (("service_role","true"),("anon","false"),("authenticated","false")):eq(sql(f"SELECT has_function_privilege('{role}','{f}','EXECUTE')::text"),expected,"marker ACL "+role)
    eq(sql(marker(101,"now()-interval '10 minutes'",owner=103),True),"ownership_or_lifecycle_mismatch","foreign owner holds")
    eq(sql(marker(101,"now()-interval '10 minutes'",customer="foreign"),True),"ownership_or_lifecycle_mismatch","foreign customer holds")
    eq(sql(marker(101,"now()-interval '10 minutes'",stamp="2000-01-01"),True),"stale","old canonical version holds")
    eq(sql(marker(101,"now()-interval '10 minutes'"),True),"applied","verified scheduling marker only")
    eq(canonical(101),"polar:builder:active","marker preserves paid plan")
    eq(rows("polar_entitlement_receipts",101),"1","manual marker never fabricates provider receipt")
    eq(sql(marker(101,"now()-interval '15 minutes'",False),True),"stale","older resume denied")
    eq(sql(marker(101,"now()-interval '5 minutes'",False),True),"applied","newer verified resume clears marker")
    eq(sql(f"SELECT canceled_at IS NULL FROM public.subscriptions WHERE user_id='{uid(101)}'"),"t","resume clears only marker")
    for n in (104,105):eq(sql(polar(n),True),"applied","fresh native paid fixture "+str(n))
    race("marker_first",marker(104,"now()-interval '10 minutes'"),lifecycle(104,"revoked","late-terminal-104","now()-interval '20 minutes'"),"applied",{"applied"},None)
    eq(canonical(104),"polar:free:canceled","terminal wins despite earlier provider event time")
    race("terminal_first",lifecycle(105,"revoked","terminal-105","now()-interval '20 minutes'"),marker(105,"now()-interval '10 minutes'"),"applied",{"ownership_or_lifecycle_mismatch"},None)
    eq(canonical(105),"polar:free:canceled","late marker cannot resurrect terminal")
    eq(sql(f"SELECT count(*) FROM public.polar_entitlement_receipts WHERE user_id IN ('{uid(104)}','{uid(105)}') AND event_kind='subscription.revoked'"),"2","each terminal receipt preserved")
    eq(canonical(102),"paystack:builder:active","other provider unchanged after marker tests")
