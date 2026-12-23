#!/usr/bin/env bash
set -euo pipefail
# Runs against an ephemeral loopback-only PostgreSQL, not a hosted database.
repo=$(cd "$(dirname "$0")/.." && pwd)
migration="$repo/supabase/migrations/20260520000002_subscriptions_table.sql"
rpc="$repo/supabase/migrations/20261218000100_polar_entitlement_projection.sql"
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
