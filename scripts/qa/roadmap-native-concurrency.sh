#!/usr/bin/env bash
# Isolated PostgreSQL concurrency check. Never accepts a DB URL or production credentials.
set -euo pipefail
umask 077
: "${PG_BIN:?Set PG_BIN to a local PostgreSQL bin directory}"
timestamp_type="${BM_ROADMAP_TIMESTAMP_TYPE:-timestamptz}"
case "$timestamp_type" in timestamp|timestamptz) ;; *) exit 2 ;; esac
goal_layout="${BM_ROADMAP_GOAL_LAYOUT:-modern}"
case "$goal_layout" in modern|legacy) ;; *) exit 2 ;; esac
echo "Timestamp fixture: $timestamp_type / goal layout: $goal_layout"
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
sql -v legacy_ts="$timestamp_type" <<'SQL'
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth; create table auth.users(id uuid primary key); create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
grant usage on schema auth to anon,authenticated; grant execute on function auth.uid() to anon,authenticated;
alter default privileges in schema public grant execute on functions to anon,authenticated,service_role;
create table projects(id uuid primary key,user_id uuid not null,startup_stage text,updated_at :legacy_ts,title text,name text,description text,target_users text,problem text);
create table milestones(id uuid primary key default gen_random_uuid(),project_id uuid references projects(id) on delete cascade,user_id uuid,title text,stage text,order_index int,status text,is_completed boolean,completed_at timestamptz,created_at :legacy_ts default now(),updated_at :legacy_ts default now(),target_date date);
create table tasks(id uuid primary key default gen_random_uuid(),milestone_id uuid references milestones(id) on delete cascade,user_id uuid,title text,status text,is_completed boolean,notes text,completed_at timestamptz,updated_at :legacy_ts default now());
insert into auth.users values('aaaaaaaa-0000-4000-8000-000000000001');
insert into projects(id,user_id,startup_stage,updated_at) values('11111111-0000-4000-8000-000000000001','aaaaaaaa-0000-4000-8000-000000000001','Launch','2027-01-01T00:00:00Z');
SQL
sql -f "$root/supabase/migrations/20270101030000_atomic_roadmap_fill.sql" >/dev/null
# Repeated callers use the identical snapshot; the transaction's lock must
# admit once and make the other calls no-ops, without duplicate stage/task rows.
cat > "$scratch/one.sql" <<'SQL'
select public.fill_project_roadmap('aaaaaaaa-0000-4000-8000-000000000001','11111111-0000-4000-8000-000000000001','2027-01-01T00:00:00Z','Launch','{"title":null,"name":null,"description":null,"target_users":null,"problem":null}'::jsonb,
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

# A legacy project edit can preserve updated_at; stale context must still stop.
sql -c "update public.projects set description='Changed context' where id='11111111-0000-4000-8000-000000000001'" >/dev/null
{ echo "set timezone='America/New_York';"; cat "$scratch/one.sql"; } > "$scratch/stale.sql"
test "$(sql -f "$scratch/stale.sql")" = '{"status": "stale"}'
test "$(sql -c "select count(*) from public.tasks")" = 3
sql -c "update public.projects set description=null where id='11111111-0000-4000-8000-000000000001'" >/dev/null
{ echo "set timezone='America/New_York';"; cat "$scratch/one.sql"; } > "$scratch/utc.sql"
sql -f "$scratch/utc.sql" | python3 -c 'import json,sys; assert json.load(sys.stdin)["status"]=="unchanged"'
echo "Legacy UTC revision and exact context validated under non-UTC session."

# Qualify monthly review creation and competing decisions against the native
# server in the same disposable database, with no provider calls.
if [[ "$goal_layout" == legacy ]]; then
  # Production already has this receipt ledger and unique key.
  sql <<'SQL_LEGACY_REVIEW'
create table public.monthly_reckonings(id uuid primary key default gen_random_uuid(),user_id uuid not null references auth.users(id) on delete cascade,project_id uuid not null references projects(id) on delete cascade,milestone_id uuid references milestones(id) on delete set null,month_start date not null,milestone_title_snapshot text not null,days_stale_at_detection integer not null,status text not null default 'pending' check(status in ('pending','revived','killed')),resolved_at timestamptz,created_at timestamptz not null default now(),unique(project_id,month_start));
SQL_LEGACY_REVIEW
fi
sql -f "$root/supabase/migrations/20270101030600_monthly_reckoning_integrity.sql" >/dev/null
sql <<'SQL'
truncate public.milestones cascade;
insert into public.milestones(id,project_id,user_id,title,stage,status,is_completed,created_at,updated_at,started_at,target_date)
values('33333333-0000-4000-8000-000000000001','11111111-0000-4000-8000-000000000001','aaaaaaaa-0000-4000-8000-000000000001','Active goal','Launch','pending',false,now()-interval '30 days',now()-interval '30 days',now()-interval '30 days',current_date-10);
SQL
cat > "$scratch/detect.sql" <<'SQL'
select public.create_owned_monthly_reckoning('aaaaaaaa-0000-4000-8000-000000000001','11111111-0000-4000-8000-000000000001','33333333-0000-4000-8000-000000000001',date_trunc('month',now() at time zone 'UTC')::date);
SQL
pids=()
for i in {1..12}; do sql -f "$scratch/detect.sql" >"$scratch/detect-$i" & pids+=("$!"); done
for pid in "${pids[@]}"; do wait "$pid"; done
python3 - "$scratch" <<'PY_NATIVE'
import glob,json,sys
rows=[json.load(open(f)) for f in glob.glob(sys.argv[1]+'/detect-*')]
assert len(rows)==12 and sum(r["status"]=="created" for r in rows)==1 and sum(r["status"]=="existing" for r in rows)==11
assert len({r["data"]["id"] for r in rows})==1
PY_NATIVE
echo "Monthly review: 12 concurrent detections, one owned row."
# Both choices race on the same ledger identity. A competing choice must not
# mutate the milestone after a winner's receipt has committed.
cat > "$scratch/decide.sql" <<'SQL'
select public.resolve_owned_monthly_reckoning('aaaaaaaa-0000-4000-8000-000000000001','11111111-0000-4000-8000-000000000001',(select id from public.monthly_reckonings),date_trunc('month',now() at time zone 'UTC')::date,:'action');
SQL
pids=()
for i in {1..12}; do
  if ((i%2==0)); then action=revive; else action=kill; fi
  sql -v "action=$action" -f "$scratch/decide.sql" >"$scratch/decision-$i" & pids+=("$!")
done
for pid in "${pids[@]}"; do wait "$pid"; done
python3 - "$scratch" <<'PY_NATIVE'
import glob,json,sys
rows=[json.load(open(f)) for f in glob.glob(sys.argv[1]+'/decision-*')]
assert len(rows)==12
assert sum(r["status"]=="resolved" for r in rows)==1
assert sum(r["status"]=="replayed" for r in rows)==5
assert sum(r["status"]=="resolved_other" for r in rows)==6
PY_NATIVE
test "$(sql -c "select count(*) from public.monthly_reckonings r join public.milestones m on m.id=r.milestone_id where (r.status='killed' and m.status='abandoned') or (r.status='revived' and m.status='in_progress')")" = 1
echo "Monthly review: 12 competing decisions, one resolution, five replays, six incompatible choices held."

# Goal reporting uses a revision receipt: concurrent clients cannot silently
# count the same viewed state twice, nor overwrite a newer observation.
if [[ "$goal_layout" == legacy ]]; then
  # Actual production legacy table has started_at, not created_at.
  sql <<'SQL_LEGACY_GOAL'
create table public.project_goals(project_id uuid primary key references public.projects(id) on delete cascade,user_id uuid not null,vision text,goal_label text not null,goal_target integer not null check(goal_target between 1 and 9999),goal_current integer not null default 0 check(goal_current between 0 and 9999),ends_at timestamptz not null default(now()+interval '90 days'),started_at timestamptz not null default now(),updated_at timestamptz not null default now());
SQL_LEGACY_GOAL
fi
sql -f "$root/supabase/migrations/20261030010000_project_goals.sql" >/dev/null
sql -f "$root/supabase/migrations/20270101031200_project_goal_integrity.sql" >/dev/null
sql -c "select public.mutate_owned_project_goal('aaaaaaaa-0000-4000-8000-000000000001','11111111-0000-4000-8000-000000000001',null,'set','Vision','Customer conversations',20,null)" >/dev/null
# Check the returned row really carries the correct stored start column.
start_column=created_at; if [[ "$goal_layout" == legacy ]]; then start_column=started_at; fi
test "$(sql -c "select count(*) from information_schema.columns where table_schema='public' and table_name='project_goals' and column_name='$start_column'")" = 1
start_and_deadline="$(sql -c "select $start_column::text||':'||ends_at::text from public.project_goals")"
revision="$(sql -c 'select updated_at::text from public.project_goals')"
cat > "$scratch/progress.sql" <<'SQL'
select public.mutate_owned_project_goal('aaaaaaaa-0000-4000-8000-000000000001','11111111-0000-4000-8000-000000000001',:'version'::timestamptz,'delta',null,null,null,1);
SQL
pids=()
for i in {1..12}; do sql -v "version=$revision" -f "$scratch/progress.sql" >"$scratch/progress-$i" & pids+=("$!"); done
for pid in "${pids[@]}"; do wait "$pid"; done
python3 - "$scratch" <<'PY_NATIVE'
import glob,json,sys
rows=[json.load(open(f)) for f in glob.glob(sys.argv[1]+'/progress-*')]
assert len(rows)==12 and sum(r["status"]=="saved" for r in rows)==1 and sum(r["status"]=="stale" for r in rows)==11
PY_NATIVE
test "$(sql -c 'select goal_current from public.project_goals')" = "1"
revision="$(sql -c 'select updated_at::text from public.project_goals')"
sql -v "version=$revision" -f "$scratch/progress.sql" >/dev/null
test "$(sql -c 'select goal_current from public.project_goals')" = "2"
test "$(sql -c "select $start_column::text||':'||ends_at::text from public.project_goals")" = "$start_and_deadline"
revision="$(sql -c 'select updated_at::text from public.project_goals')"
sql <<SQL_EDIT
select public.mutate_owned_project_goal('aaaaaaaa-0000-4000-8000-000000000001','11111111-0000-4000-8000-000000000001','$revision'::timestamptz,'set','Edited vision','Edited goal',30,null);
SQL_EDIT
test "$(sql -c "select goal_current::text||':'||$start_column::text||':'||ends_at::text from public.project_goals")" = "2:$start_and_deadline"
echo "Goal progress: 12 concurrent changes to one revision, one applies; next deliberate change applies once; stored $start_column and deadline preserved on edit."
