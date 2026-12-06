-- Discovery approval as ONE transaction (off by default behind NEXT_PUBLIC_DISCOVERY_ENABLED=1). Additive only: one new table and
-- one new function; nothing existing is altered. Requires 20261204000000_discovery.sql (discovery_explorations).
--
-- discovery_approve() commits three things together or none of them: Today's task (user_behavior_state, key today_action_cache),
-- the Discovery decision (discovery_explorations) and the approval receipt (discovery_approvals). It serialises on the
-- exploration row, so:
--   * the same approval id sent twice, or at the same time, returns the stored receipt and changes nothing ('already');
--   * a retry of an approval whose receipt exists never writes again, so it cannot touch a newer decision or task;
--   * Today's task is replaced only if its revision (updated_at) is still the one the founder confirmed ('conflict').
-- Reached only through the API with the service role (no policies, RLS on); EXECUTE is limited to service_role at the end of this file.
--
-- Rollback (safe at any time; nothing else reads them):
--   drop function if exists public.discovery_approve(uuid, uuid, uuid, uuid, text, text, timestamptz, jsonb, text);
--   drop table if exists public.discovery_approvals;

create table if not exists public.discovery_approvals (
  approval_id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  exploration_id uuid not null references public.discovery_explorations(id) on delete cascade,
  project_id uuid not null,
  day text not null,
  -- The approved check, normalised (lower-case, single spaces). A retry must carry the same one.
  approved text not null,
  -- The task this approval replaced on Today, if any.
  replaced text,
  created_at timestamptz not null default now()
);
create index if not exists discovery_approvals_exploration_idx on public.discovery_approvals (exploration_id, created_at desc);
alter table public.discovery_approvals enable row level security;

create or replace function public.discovery_approve(
  p_user uuid,
  p_exploration uuid,
  p_project uuid,
  p_approval uuid,
  p_day text,
  p_approved text,
  -- Today's cache revision (updated_at) the founder confirmed; null = there was no cache row.
  p_expected_revision timestamptz,
  -- The full new Today cache value, or null when Today already holds exactly this task for this project and day.
  p_cache jsonb,
  -- The task being replaced, for the receipt (null = none).
  p_replaced text
) returns jsonb
language plpgsql
set search_path = public
as $$
declare
  ex record;
  rc record;
  cur record;
  ts timestamptz := now();
begin
  select id, decided_at into ex from discovery_explorations where id = p_exploration and user_id = p_user for update;
  if not found then return jsonb_build_object('result', 'not_found'); end if;

  select * into rc from discovery_approvals where approval_id = p_approval;
  if found then
    if rc.user_id <> p_user or rc.exploration_id <> p_exploration or rc.project_id <> p_project or rc.day <> p_day or rc.approved <> p_approved then
      return jsonb_build_object('result', 'mismatch');
    end if;
    return jsonb_build_object('result', 'already', 'replaced', rc.replaced, 'decided_at', ex.decided_at);
  end if;

  if p_cache is not null then
    select updated_at into cur from user_behavior_state where user_id = p_user and key = 'today_action_cache' for update;
    if found then
      if p_expected_revision is null or cur.updated_at is distinct from p_expected_revision then return jsonb_build_object('result', 'conflict'); end if;
      update user_behavior_state set value = p_cache, updated_at = ts
        where user_id = p_user and key = 'today_action_cache';
    else
      if p_expected_revision is not null then return jsonb_build_object('result', 'conflict'); end if;
      begin
        insert into user_behavior_state (user_id, key, value, updated_at) values (p_user, 'today_action_cache', p_cache, ts);
      exception when unique_violation then
        return jsonb_build_object('result', 'conflict');
      end;
    end if;
  end if;

  update discovery_explorations
    set decision = 'explore', decided_at = ts, project_id = p_project, chose_problem_at = ts,
        changed_next_step = (p_cache is not null), updated_at = ts
    where id = p_exploration;
  insert into discovery_approvals (approval_id, user_id, exploration_id, project_id, day, approved, replaced)
    values (p_approval, p_user, p_exploration, p_project, p_day, p_approved, p_replaced);

  return jsonb_build_object('result', 'applied', 'replaced', p_replaced, 'decided_at', ts);
end;
$$;

-- Only the API (service role) may call it. Supabase grants EXECUTE on every new function in public to anon and authenticated by default
-- (explicit grants, separate from PUBLIC), so revoking from PUBLIC alone is not enough: revoke from all three, then grant service_role.
-- Each role is checked first so the file also runs on plain Postgres.
revoke all on function public.discovery_approve(uuid, uuid, uuid, uuid, text, text, timestamptz, jsonb, text) from public;
do $$ declare r text; begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on function public.discovery_approve(uuid, uuid, uuid, uuid, text, text, timestamptz, jsonb, text) from %I', r);
    end if;
  end loop;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.discovery_approve(uuid, uuid, uuid, uuid, text, text, timestamptz, jsonb, text) to service_role;
  end if;
end $$;
