"""Disposable native transactions, no remote service credentials."""
import subprocess, os, time, concurrent.futures
assert os.environ.get("PGHOST") == "127.0.0.1" and os.environ.get("PGDATABASE") == "buildmind_momo_fixture"
def sql(q, check=True):
    p = subprocess.run(["psql", "-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-c", q], capture_output=True, text=True)
    if check: assert p.returncode == 0, p.stderr
    return p.returncode, p.stdout.strip(), p.stderr
def uid(n): return f"20000000-0000-4000-8000-{n:012d}"
def ref(n): return f"bm-momo-{uid(n)}"
def seed(n): sql(f"INSERT INTO auth.users(id,email) VALUES('{uid(n)}','race{n}@example.invalid');")
def momo(n,r): return f"SELECT public.reserve_paystack_momo('{uid(n)}','{ref(r)}','race{n}@example.invalid','live','PLN_fixture',44500,'GHS');"
def card(n,r): return f"SELECT public.reserve_paystack_checkout('{uid(n)}','bm-{uid(r)}','race{n}@example.invalid','live','PLN_fixture',44500,'GHS');"
def polar(n,r): return f"SELECT public.reserve_polar_checkout('{uid(n)}','{uid(r)}','race{n}@example.invalid','live','{uid(999)}',3900,'USD');"
# First transaction takes same lock and holds in a test transaction. Verify
# acquisition before starting opponent via pg_locks observation.
def ordered(first, second, owner):
    a=subprocess.Popen(["psql","-X","-qAt","-v","ON_ERROR_STOP=1","-c",f"BEGIN; SET application_name='momo_first'; {first} SELECT pg_sleep(1.5); COMMIT;"],stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
    deadline=time.monotonic()+5
    while time.monotonic()<deadline:
        if sql("SELECT count(*) FROM pg_stat_activity WHERE application_name='momo_first' AND wait_event='PgSleep';")[1]=="1": break
        time.sleep(.025)
    else:
        raise AssertionError("first transaction did not enter controlled lock hold")
    b=sql(second,False)
    out,err=a.communicate(timeout=5)
    assert a.returncode==0,err
    return out.strip(), b
for n,fn,label in [(1,card,"card"),(2,polar,"Polar"),(3,card,"card"),(4,polar,"Polar")]:
    seed(n)
    first,second=(momo(n,100+n),fn(n,200+n)) if n<3 else (fn(n,200+n),momo(n,100+n))
    a,b=ordered(first,second,n)
    assert a.startswith("reserved"),(label,a)
    assert (b[0]!=0 and "MoMo checkout or paid period already exists" in b[2]) or b[1]=="existing_attempt",b
    count=sql(f"SELECT ((SELECT count(*) FROM paystack_momo_commitments WHERE user_id='{uid(n)}')+(SELECT count(*) FROM paystack_checkout_commitments WHERE user_id='{uid(n)}')+(SELECT count(*) FROM polar_checkout_commitments WHERE user_id='{uid(n)}'));")[1]
    assert count=="1",(label,count)
    print(f"PASS {label} {'MoMo first' if n<3 else 'other provider first'} preserves one reservation")
# Same reference: authoritative success/refund delivered concurrently. First
# refund tombstone or successful projection both end revoked without a second
# grant. SQL clock pinned to reserved_at (must match provider's exact paid_at).
for n in (5,6):
    seed(n);assert sql(momo(n,100+n))[1]=="reserved"
    start=f"(SELECT reserved_at FROM public.paystack_momo_commitments WHERE reference='{ref(100+n)}')"
    def event(kind):
        return f"SELECT public.apply_paystack_momo_event('live','{ref(100+n)}','{9000+n}','CUS_race{n}','race{n}@example.invalid',44500,'GHS',{start},'{uid(n)}','{kind}',"+ (f"'{9010+n}',44500,now());" if kind=="refund" else f"NULL,NULL,{start});")
    first,second=(event("charge"),event("refund")) if n==5 else (event("refund"),event("charge"))
    a,b=ordered(first,second,n)
    assert b[0]==0,(a,b)
    assert sql(f"SELECT count(*) FROM paystack_momo_receipts WHERE reference='{ref(100+n)}' AND revoked_at IS NOT NULL;")[1]=="1"
    assert sql(f"SELECT count(*) FROM subscriptions WHERE user_id='{uid(n)}' AND plan='builder';")[1]=="0"
    print(f"PASS {'charge before refund' if n==5 else 'refund before charge'} native transaction race")
