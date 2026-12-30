#!/usr/bin/env bash
set -euo pipefail
root="$(mktemp -d)"
chmod 700 "$root"
trap 'pg_ctl -D "$root/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$root"' EXIT
initdb -A trust --no-locale -D "$root/data" >/dev/null
mkdir "$root/sock"
pg_ctl -D "$root/data" -l "$root/server.log" -o "-F -k $root/sock -c listen_addresses=''" start >/dev/null
export PGHOST="$root/sock" PGDATABASE=postgres
psql -v ON_ERROR_STOP=1 -q <<'SQL'
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
SQL
psql -v ON_ERROR_STOP=1 -q -f supabase/migrations/20261230140000_openai_budget_reservations.sql
psql -v ON_ERROR_STOP=1 -q <<'SQL'
DO $$
BEGIN
  IF has_function_privilege('anon','public.reserve_openai_monthly_budget(bigint,bigint)','EXECUTE')
    OR has_function_privilege('authenticated','public.reserve_openai_monthly_budget(bigint,bigint)','EXECUTE')
    OR NOT has_function_privilege('service_role','public.reserve_openai_monthly_budget(bigint,bigint)','EXECUTE')
    OR has_table_privilege('authenticated','public.openai_monthly_budget','SELECT')
    OR has_table_privilege('service_role','public.openai_monthly_budget','UPDATE') THEN
    RAISE EXCEPTION 'Invalid ledger ACL';
  END IF;
END $$;
SET ROLE service_role;
DO $$
BEGIN
 IF public.reserve_openai_monthly_budget(0,1)
 OR public.reserve_openai_monthly_budget(100,101)
 OR public.reserve_openai_monthly_budget(100,0)
 OR public.reserve_openai_monthly_budget(NULL,1) THEN RAISE EXCEPTION 'Invalid admission'; END IF;
END $$;
RESET ROLE;
SQL
# Independently connected sessions compete against the same monthly row.
for i in $(seq 1 12); do
  psql -v ON_ERROR_STOP=1 -qAtc 'SET ROLE service_role; SELECT public.reserve_openai_monthly_budget(100,10);' > "$root/res-$i" &
done
wait
test "$(grep -h '^t$' "$root"/res-* | wc -l | tr -d ' ')" = "10"
test "$(grep -h '^f$' "$root"/res-* | wc -l | tr -d ' ')" = "2"
test "$(psql -qAtc 'SET ROLE service_role; SELECT reserved_micro_usd FROM public.openai_monthly_budget')" = "100"
test "$(psql -qAtc 'SET ROLE service_role; SELECT public.reserve_openai_monthly_budget(80,1)')" = "f"
test "$(psql -qAtc 'SET ROLE service_role; SELECT public.reserve_openai_monthly_budget(101,1)')" = "t"
test "$(psql -qAtc 'SET ROLE service_role; SELECT reserved_micro_usd FROM public.openai_monthly_budget')" = "101"
printf 'Budget ACL, invalid inputs, 12 independent concurrent requests, exhaustion, and limit changes passed.\n'
