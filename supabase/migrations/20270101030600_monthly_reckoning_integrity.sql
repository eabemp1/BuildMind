-- Persist one owner-bound review per project/month and make its decision atomic.
begin;
create table if not exists public.monthly_reckonings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  milestone_id uuid references public.milestones(id) on delete set null,
  month_start date not null,
  milestone_title_snapshot text not null,
  days_stale_at_detection integer not null check(days_stale_at_detection>=0),
  status text not null default 'pending' check(status in ('pending','revived','killed')),
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);
-- If a legacy database has conflicting rows, this migration fails visibly and
-- requires review; never delete or recast another founder's historical data.
create unique index if not exists bm_monthly_reckoning_project_month on public.monthly_reckonings(project_id,month_start);
alter table public.monthly_reckonings enable row level security;
revoke insert,update,delete on public.monthly_reckonings from public,anon,authenticated;
grant select,insert,update on public.monthly_reckonings to service_role;
drop policy if exists bm_reckoning_owner_scope on public.monthly_reckonings;
create policy bm_reckoning_owner_scope on public.monthly_reckonings as restrictive
for all to anon,authenticated
using(auth.uid()=user_id and exists(select 1 from public.projects p where p.id=monthly_reckonings.project_id and p.user_id=auth.uid()))
with check(auth.uid()=user_id and exists(select 1 from public.projects p where p.id=monthly_reckonings.project_id and p.user_id=auth.uid()));

create or replace function public.resolve_owned_monthly_reckoning(
 p_owner uuid,p_project uuid,p_reckoning uuid,p_month date,p_action text
) returns jsonb language plpgsql security definer set search_path='' set timezone='UTC' as $$
declare
  r public.monthly_reckonings%rowtype;
  m public.milestones%rowtype;
  current_stage text;
  intended text;
begin
  if p_owner is null or p_project is null or p_reckoning is null or p_month is null
    or p_action is null or p_action not in ('revive','kill') then
    return jsonb_build_object('status','not_found');
  end if;
  -- Lock the same project boundary as roadmap fill before resolving a goal.
  select startup_stage into current_stage from public.projects where id=p_project and user_id=p_owner for update;
  if not found then return jsonb_build_object('status','not_found'); end if;
  if p_month is distinct from (date_trunc('month',now() at time zone 'UTC'))::date then
    return jsonb_build_object('status','stale');
  end if;
  select * into r from public.monthly_reckonings
    where id=p_reckoning and project_id=p_project and user_id=p_owner and month_start=p_month for update;
  if not found then return jsonb_build_object('status','not_found'); end if;
  intended := case when p_action='kill' then 'killed' else 'revived' end;
  if r.status=intended then return jsonb_build_object('status','replayed','data',to_jsonb(r)); end if;
  if r.status is distinct from 'pending' then return jsonb_build_object('status','resolved_other'); end if;
  select * into m from public.milestones
    where id=r.milestone_id and project_id=p_project and user_id=p_owner for update;
  if not found or coalesce(m.is_completed,false) or m.status is null or m.status not in ('pending','in_progress') then
    return jsonb_build_object('status','stale');
  end if;
  current_stage := lower(trim(coalesce(current_stage,'')));
  current_stage := case
    when current_stage like '%valid%' or current_stage like '%discover%' then 'validation'
    when current_stage like '%mvp%' or current_stage like '%proto%' then 'mvp'
    when current_stage like '%launch%' then 'launch'
    when current_stage like '%growth%' then 'growth'
    when current_stage like '%revenue%' then 'revenue'
    else 'idea' end;
  if lower(coalesce(nullif(trim(m.stage),''),trim(m.title))) is distinct from current_stage then
    return jsonb_build_object('status','stale');
  end if;
  perform id from public.tasks where milestone_id=m.id and user_id=p_owner for update;
  if r.created_at is null or m.updated_at is null or m.updated_at>r.created_at or exists(
    select 1 from public.tasks t where t.milestone_id=m.id and t.user_id=p_owner and t.is_completed=true
      and (coalesce(t.completed_at,t.updated_at) is null or coalesce(t.completed_at,t.updated_at)>r.created_at)
  ) then return jsonb_build_object('status','stale'); end if;
  if p_action='kill' then
    update public.milestones set status='abandoned',updated_at=now()
      where id=m.id and project_id=p_project and user_id=p_owner;
  else
    update public.milestones set status='in_progress',updated_at=now(),
      target_date=case when target_date is null then null else (now() at time zone 'UTC')::date+30 end
      where id=m.id and project_id=p_project and user_id=p_owner;
  end if;
  if not found then raise exception 'Milestone resolution not applied'; end if;
  update public.monthly_reckonings set status=intended,resolved_at=now()
    where id=p_reckoning and user_id=p_owner and project_id=p_project and status='pending' returning * into r;
  if not found then raise exception 'Review resolution not applied'; end if;
  return jsonb_build_object('status','resolved','data',to_jsonb(r));
end;
$$;
revoke all on function public.resolve_owned_monthly_reckoning(uuid,uuid,uuid,date,text) from public,anon,authenticated;
grant execute on function public.resolve_owned_monthly_reckoning(uuid,uuid,uuid,date,text) to service_role;

create or replace function public.create_owned_monthly_reckoning(
 p_owner uuid,p_project uuid,p_milestone uuid,p_month date
) returns jsonb language plpgsql security definer set search_path='' set timezone='UTC' as $$
declare
  r public.monthly_reckonings%rowtype;
  m public.milestones%rowtype;
  current_stage text;
  last_completed timestamptz;
  since_activity integer;
  since_created integer;
begin
  if p_owner is null or p_project is null or p_milestone is null or p_month is null then
    return jsonb_build_object('status','not_found');
  end if;
  select startup_stage into current_stage from public.projects where id=p_project and user_id=p_owner for update;
  if not found then return jsonb_build_object('status','not_found'); end if;
  if p_month is distinct from (date_trunc('month',now() at time zone 'UTC'))::date then
    return jsonb_build_object('status','stale');
  end if;
  select * into r from public.monthly_reckonings where project_id=p_project and month_start=p_month for update;
  if found then
    if r.user_id is distinct from p_owner then return jsonb_build_object('status','conflict'); end if;
    return jsonb_build_object('status','existing','data',to_jsonb(r));
  end if;
  select * into m from public.milestones where id=p_milestone and project_id=p_project and user_id=p_owner for update;
  if not found or coalesce(m.is_completed,false) or m.status is null or m.status not in ('pending','in_progress') then
    return jsonb_build_object('status','stale');
  end if;
  current_stage := lower(trim(coalesce(current_stage,'')));
  current_stage := case
    when current_stage like '%valid%' or current_stage like '%discover%' then 'validation'
    when current_stage like '%mvp%' or current_stage like '%proto%' then 'mvp'
    when current_stage like '%launch%' then 'launch'
    when current_stage like '%growth%' then 'growth'
    when current_stage like '%revenue%' then 'revenue'
    else 'idea' end;
  if lower(coalesce(nullif(trim(m.stage),''),trim(m.title))) is distinct from current_stage then
    return jsonb_build_object('status','stale');
  end if;
  perform id from public.tasks where milestone_id=m.id and user_id=p_owner for update;
  if exists(select 1 from public.tasks t where t.milestone_id=m.id and t.user_id=p_owner and t.is_completed=true and coalesce(t.completed_at,t.updated_at) is null) then
    return jsonb_build_object('status','stale');
  end if;
  select max(coalesce(t.completed_at,t.updated_at)) into last_completed from public.tasks t
    where t.milestone_id=m.id and t.user_id=p_owner and t.is_completed=true;
  if m.started_at is null and m.status<>'in_progress' and last_completed is null then
    return jsonb_build_object('status','stale');
  end if;
  since_created := floor(extract(epoch from (now()-coalesce(m.started_at,m.created_at)))/86400)::integer;
  since_activity := floor(extract(epoch from (now()-coalesce(last_completed,m.updated_at)))/86400)::integer;
  if since_created is null or since_activity is null or since_created<21 or since_activity<21 then
    return jsonb_build_object('status','stale');
  end if;
  insert into public.monthly_reckonings(user_id,project_id,milestone_id,month_start,milestone_title_snapshot,days_stale_at_detection,status)
    values(p_owner,p_project,m.id,p_month,m.title,since_activity,'pending') returning * into r;
  return jsonb_build_object('status','created','data',to_jsonb(r));
end;
$$;
revoke all on function public.create_owned_monthly_reckoning(uuid,uuid,uuid,date) from public,anon,authenticated;
grant execute on function public.create_owned_monthly_reckoning(uuid,uuid,uuid,date) to service_role;
commit;
