#!/usr/bin/env bash
set -euo pipefail
# Runs against an ephemeral loopback-only PostgreSQL, not a hosted database.
repo=$(cd "$(dirname "$0")/.." && pwd)
migration="$repo/supabase/migrations/20260520000002_subscriptions_table.sql"
rpc="$repo/supabase/migrations/20261218000100_polar_entitlement_projection.sql"
terminal="$repo/supabase/migrations/20261229011000_polar_terminal_revocation_order.sql"
cases="$repo/tests/billing/polar-projector.sql"
port=${POLAR_PG_TEST_PORT:-55442}
[[ "$port" =~ ^[0-9]{4,5}$ ]] || exit 64
for cmd in initdb pg_ctl psql; do
  command -v "$cmd" >/dev/null || { printf 'Missing required local binary: %s\n' "$cmd" >&2; exit 78; }
done
work=$(mktemp -d /tmp/bm-polar-pg-proof.XXXXXXXX)
cleanup() {
  pg_ctl -D "$work/data" -m immediate stop >/dev/null 2>&1 || :
  rm -rf -- "$work"
}
trap cleanup EXIT
umask 077
python3 -c 'import secrets; print(secrets.token_urlsafe(30))' >"$work/pass"
export PGPASSWORD
PGPASSWORD=$(cat "$work/pass")
initdb -D "$work/data" -U scratch_owner -A scram-sha-256 --pwfile="$work/pass" --no-sync >"$work/init.log"
pg_ctl -D "$work/data" -l "$work/postgres.log" \
  -o "-p $port -c listen_addresses=127.0.0.1 -c unix_socket_directories='' -c dynamic_shared_memory_type=mmap" -w start
DB=(psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -p "$port" -U scratch_owner -d postgres)
"${DB[@]}" <<'SQL'
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULL::uuid $$;
SQL
"${DB[@]}" -f "$migration"
"${DB[@]}" -f "$rpc"
"${DB[@]}" -f "$terminal"
"${DB[@]}" -f "$cases"

# Deliberately overlap two real transactions for the same signed order
# but different webhook IDs. Require that the contender waited for a lock.
"${DB[@]}" -qAt >"$work/first.out" <<'SQL' &
BEGIN;
SET LOCAL ROLE service_role;
SELECT public.apply_polar_entitlement('race-event-1','race-order','order.paid','subscription_create','2030-01-31T00:00:00Z','00000000-0000-4000-8000-000000000003','sub-3','cust-3','sku-builder','2030-01-31T00:00:00Z','2030-02-28T00:00:00Z',100,'USD',false);
SELECT pg_sleep(4);
COMMIT;
SQL
first_pid=$!
for _ in {1..70}; do grep -qx applied "$work/first.out" && break; sleep 0.05; done
grep -qx applied "$work/first.out" || { echo 'FAIL: primary transaction never reached apply'; exit 1; }
"${DB[@]}" -qAt >"$work/second.out" <<'SQL' &
SET application_name='polar_proof_contender';
SET ROLE service_role;
SELECT public.apply_polar_entitlement('race-event-2','race-order','order.paid','subscription_create','2030-01-31T00:00:00Z','00000000-0000-4000-8000-000000000003','sub-3','cust-3','sku-builder','2030-01-31T00:00:00Z','2030-02-28T00:00:00Z',100,'USD',false);
SQL
second_pid=$!
blocked=0
for _ in {1..50}; do
  if [[ $("${DB[@]}" -qAt -c "SELECT EXISTS (SELECT FROM pg_stat_activity WHERE application_name='polar_proof_contender' AND wait_event_type='Lock')") == t ]]; then blocked=1; break; fi
  sleep 0.05
done
wait "$first_pid" "$second_pid"
[[ $blocked == 1 ]] || { echo 'FAIL: contenders did not overlap'; exit 1; }
grep -qx duplicate "$work/second.out" || { echo 'FAIL: contender did not return duplicate'; exit 1; }
"${DB[@]}" <<'SQL'
SELECT public.scratch_assert((SELECT count(*) FROM public.polar_entitlement_receipts WHERE order_id='race-order')=1,'concurrent contenders leave one receipt');
SELECT public.scratch_assert((SELECT count(*) FROM public.subscriptions WHERE user_id='00000000-0000-4000-8000-000000000003' AND provider_reference='race-order' AND current_period_end='2030-02-28T00:00:00Z')=1,'concurrent contenders leave one exact entitlement');
SQL

# With the same subscription lock, renew-before-revoke and revoke-before-renew
# both converge on a terminal entitlement, even if the revocation's event
# timestamp predates the renewal's paid period. Independent sessions prove the
# contender waited for the lock rather than merely executing sequentially.
"${DB[@]}" <<'SQL'
INSERT INTO auth.users(id) VALUES
 ('00000000-0000-4000-8000-000000000009'),
 ('00000000-0000-4000-8000-000000000010');
SET ROLE service_role;
SELECT public.scratch_assert(public.apply_polar_entitlement('race-terminal-first-9','race-terminal-order-9','order.paid','subscription_create','2030-01-01','00000000-0000-4000-8000-000000000009','sub-9','cust-9','sku-builder','2030-01-01','2030-02-01',100,'USD',false)='applied','race fixture first paid 9');
SELECT public.scratch_assert(public.apply_polar_entitlement('race-terminal-first-10','race-terminal-order-10','order.paid','subscription_create','2030-01-01','00000000-0000-4000-8000-000000000010','sub-10','cust-10','sku-builder','2030-01-01','2030-02-01',100,'USD',false)='applied','race fixture first paid 10');
SQL

terminal_race() {
  local label=$1 first_sql=$2 second_sql=$3 expect=$4
  "${DB[@]}" -qAt >"$work/$label-first.out" <<SQL &
BEGIN;
SET LOCAL application_name='polar_terminal_$label';
SET LOCAL ROLE service_role;
$first_sql;
SELECT pg_sleep(4);
COMMIT;
SQL
  local a=$!
  for _ in {1..70}; do grep -qx applied "$work/$label-first.out" && break; sleep .05; done
  grep -qx applied "$work/$label-first.out" || { echo "FAIL: $label first event"; exit 1; }
  "${DB[@]}" -qAt >"$work/$label-second.out" <<SQL &
SET application_name='polar_terminal_contender_$label';
SET ROLE service_role;
$second_sql;
SQL
  local b=$! waited=0
  for _ in {1..50}; do
    if [[ $("${DB[@]}" -qAt -c "SELECT EXISTS(SELECT FROM pg_stat_activity a, pg_stat_activity b WHERE a.application_name='polar_terminal_$label' AND b.application_name='polar_terminal_contender_$label' AND a.pid=ANY(pg_blocking_pids(b.pid)))") == t ]]; then waited=1; break; fi
    sleep .05
  done
  wait "$a" "$b"
  [[ $waited == 1 ]] || { echo "FAIL: $label contender did not wait for holder"; exit 1; }
  grep -qx "$expect" "$work/$label-second.out" || { echo "FAIL: $label unexpected contender result"; exit 1; }
  echo "PASS: $label independent blocked transaction returns $expect"
}

terminal_race renewal_first \
 "SELECT public.apply_polar_entitlement('race-renew-9','race-renew-order-9','order.paid','subscription_cycle','2030-02-01','00000000-0000-4000-8000-000000000009','sub-9','cust-9','sku-builder','2030-02-01','2030-03-01',100,'USD',false)" \
 "SELECT public.apply_polar_entitlement('race-revoke-9',NULL,'subscription.revoked',NULL,'2030-01-25','00000000-0000-4000-8000-000000000009','sub-9','cust-9','sku-builder',NULL,NULL,NULL,NULL,false)" applied
terminal_race revocation_first \
 "SELECT public.apply_polar_entitlement('race-revoke-10',NULL,'subscription.revoked',NULL,'2030-01-25','00000000-0000-4000-8000-000000000010','sub-10','cust-10','sku-builder',NULL,NULL,NULL,NULL,false)" \
 "SELECT public.apply_polar_entitlement('race-renew-10','race-renew-order-10','order.paid','subscription_cycle','2030-02-01','00000000-0000-4000-8000-000000000010','sub-10','cust-10','sku-builder','2030-02-01','2030-03-01',100,'USD',false)" ownership_mismatch

"${DB[@]}" <<'SQL'
SELECT public.scratch_assert((SELECT count(*)=2 FROM public.subscriptions WHERE provider_subscription_id IN ('sub-9','sub-10') AND plan='free' AND status='canceled'),'both native lock orders end terminal');
SELECT public.scratch_assert((SELECT count(*)=2 FROM public.polar_entitlement_receipts WHERE event_id IN ('race-revoke-9','race-revoke-10')),'each terminal race records exactly one tombstone');
SELECT public.scratch_assert((SELECT count(*)=1 FROM public.polar_entitlement_receipts WHERE order_id IN ('race-renew-order-9','race-renew-order-10')),'renewal only before terminal commit creates receipt');
SQL
