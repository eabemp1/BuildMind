#!/usr/bin/env bash
# Isolated PostgreSQL concurrency check. Never accepts a DB URL or production credentials.
set -euo pipefail
umask 077
: "${PG_BIN:?Set PG_BIN to a local PostgreSQL bin directory}"
for name in initdb pg_ctl psql; do test -x "$PG_BIN/$name"; done
root="$(cd "$(dirname "$0")/../.." && pwd)"
scratch="$(mktemp -d /tmp/bm-roadmap-qa.XXXXXX)"
port="$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1]); s.close()')"
python3 -c 'import secrets; print(secrets.token_urlsafe(32))' >"$scratch/password"
cleanup(){ "$PG_BIN/pg_ctl" -D "$scratch/data" stop -m fast >/dev/null 2>&1 || true; rm -rf "$scratch"; }
trap cleanup EXIT
"$PG_BIN/initdb" -D "$scratch/data" -U roadmap_fixture -A scram-sha-256 --pwfile="$scratch/password" --no-locale >/dev/null
"$PG_BIN/pg_ctl" -D "$scratch/data" -l "$scratch/postgres.log" -o "-h 127.0.0.1 -k '' -p $port" start >/dev/null || { tail -15 "$scratch/postgres.log" >&2; exit 1; }
sql() { env -i PATH=/usr/bin:/bin HOME="$scratch" PGPASSWORD="$(cat "$scratch/password")" "$PG_BIN/psql" -X -qAt -h 127.0.0.1 -p "$port" -U roadmap_fixture -d postgres -v ON_ERROR_STOP=1 "$@"; }
sql <<'SQL'
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth; create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
grant usage on schema auth to anon,authenticated; grant execute on function auth.uid() to anon,authenticated;
alter default privileges in schema public grant execute on functions to anon,authenticated,service_role;
create table projects(id uuid primary key,user_id uuid not null,startup_stage text,updated_at timestamptz);
create table milestones(id uuid primary key default gen_random_uuid(),project_id uuid references projects(id) on delete cascade,user_id uuid,title text,stage text,order_index int,status text,is_completed boolean,completed_at timestamptz);
create table tasks(id uuid primary key default gen_random_uuid(),milestone_id uuid references milestones(id) on delete cascade,user_id uuid,title text,status text,is_completed boolean,notes text,completed_at timestamptz);
insert into projects values('11111111-0000-4000-8000-000000000001','aaaaaaaa-0000-4000-8000-000000000001','Launch','2027-01-01T00:00:00Z');
SQL
sql -f "$root/supabase/migrations/20270101030000_atomic_roadmap_fill.sql" >/dev/null
# Repeated callers use the identical snapshot; the transaction's lock must
# admit once and make the other calls no-ops, without duplicate stage/task rows.
cat > "$scratch/one.sql" <<'SQL'
select public.fill_project_roadmap('aaaaaaaa-0000-4000-8000-000000000001','11111111-0000-4000-8000-000000000001','2027-01-01T00:00:00Z','Launch',
'[{"milestone":"Idea","tasks":[],"difficulty":2,"estimated_days":5,"estimate_is_provisional":true},{"milestone":"Validation","tasks":[],"difficulty":3,"estimated_days":10,"estimate_is_provisional":true},{"milestone":"MVP","tasks":[],"difficulty":4,"estimated_days":21,"estimate_is_provisional":true},{"milestone":"Launch","tasks":["Invite one founder","Record the outcome"],"difficulty":3,"estimated_days":10,"estimate_is_provisional":true},{"milestone":"Growth","tasks":["Run one channel test"],"difficulty":4,"estimated_days":30,"estimate_is_provisional":true},{"milestone":"Revenue","tasks":[],"difficulty":4,"estimated_days":30,"estimate_is_provisional":true}]'::jsonb);
SQL
for round in 1 2 3; do
  sql -c 'truncate public.milestones cascade' >/dev/null
  pids=()
  for i in {1..12}; do sql -f "$scratch/one.sql" >"$scratch/result-$i" & pids+=("$!"); done
  for pid in "${pids[@]}"; do wait "$pid"; done
  python3 - "$scratch" <<'PY'
import glob,json,sys
rows=[json.load(open(f)) for f in glob.glob(sys.argv[1]+'/result-*')]
assert len(rows)==12
assert sum(r["status"]=="filled" for r in rows)==1
assert sum(r["status"]=="unchanged" for r in rows)==11
assert sum(r["milestones_added"] for r in rows)==6
assert sum(r["tasks_added"] for r in rows)==3
PY
  test "$(sql -c "select count(*)||':'||count(distinct stage) from public.milestones")" = "6:6"
  test "$(sql -c "select count(*)||':'||count(distinct title) from public.tasks")" = "3:3"
  echo "Round $round: 12 concurrent callers, 1 fill, 11 no-ops, 6 unique milestones, 3 tasks."
done
