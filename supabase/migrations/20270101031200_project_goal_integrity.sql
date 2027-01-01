-- Version-bound founder-reported goal updates; a stale retry cannot double count.
begin;
alter table public.project_goals enable row level security;
-- All application writes go through the owner-bound server RPC.
revoke insert,update,delete on public.project_goals from public,anon,authenticated;
grant select,insert,update on public.project_goals to service_role;
drop policy if exists bm_project_goal_parent_owner on public.project_goals;
create policy bm_project_goal_parent_owner on public.project_goals as restrictive
for all to anon,authenticated
using(auth.uid()=user_id and exists(select 1 from public.projects p where p.id=project_goals.project_id and p.user_id=auth.uid()))
with check(auth.uid()=user_id and exists(select 1 from public.projects p where p.id=project_goals.project_id and p.user_id=auth.uid()));

create or replace function public.mutate_owned_project_goal(
 p_owner uuid,p_project uuid,p_expected_revision timestamptz,p_mode text,
 p_vision text,p_label text,p_target integer,p_delta integer
) returns jsonb language plpgsql security definer set search_path='' set timezone='UTC' as $$
declare
  g public.project_goals%rowtype;
  existing boolean;
  next_current integer;
  new_revision timestamptz;
begin
  if p_owner is null or p_project is null or p_mode is null or p_mode not in ('set','delta') then
    return jsonb_build_object('status','not_found');
  end if;
  if p_mode='set' and (p_label is null or length(trim(p_label)) not between 3 and 60
    or length(coalesce(p_vision,''))>200 or p_target is null or p_target not between 1 and 9999) then
    raise exception 'Invalid goal' using errcode='22023';
  end if;
  if p_mode='delta' and (p_delta is null or p_delta not in (-1,1) or p_expected_revision is null) then
    raise exception 'Invalid goal change' using errcode='22023';
  end if;
  perform 1 from public.projects where id=p_project and user_id=p_owner for update;
  if not found then return jsonb_build_object('status','not_found'); end if;
  select * into g from public.project_goals where project_id=p_project for update;
  existing:=found;
  if existing and g.user_id is distinct from p_owner then return jsonb_build_object('status','conflict'); end if;
  if not existing then
    if p_mode='delta' then return jsonb_build_object('status','not_found'); end if;
    if p_expected_revision is not null then return jsonb_build_object('status','stale'); end if;
    insert into public.project_goals(project_id,user_id,vision,goal_label,goal_target)
      values(p_project,p_owner,nullif(trim(coalesce(p_vision,'')),''),trim(p_label),p_target) returning * into g;
    return jsonb_build_object('status','saved','data',to_jsonb(g));
  end if;
  if g.updated_at is distinct from p_expected_revision then return jsonb_build_object('status','stale'); end if;
  -- Monotonic timestamp even after waiting for another transaction's lock.
  new_revision:=greatest(clock_timestamp(),g.updated_at+interval '1 microsecond');
  if p_mode='set' then
    if g.vision is not distinct from nullif(trim(coalesce(p_vision,'')),'')
       and g.goal_label=trim(p_label) and g.goal_target=p_target then
      return jsonb_build_object('status','unchanged','data',to_jsonb(g));
    end if;
    -- Editing the same goal preserves its past reported count and time window.
    update public.project_goals set vision=nullif(trim(coalesce(p_vision,'')),''),goal_label=trim(p_label),
      goal_target=p_target,updated_at=new_revision where project_id=p_project and user_id=p_owner returning * into g;
  else
    next_current:=least(9999,greatest(0,g.goal_current+p_delta));
    if next_current=g.goal_current then return jsonb_build_object('status','unchanged','data',to_jsonb(g)); end if;
    update public.project_goals set goal_current=next_current,updated_at=new_revision
      where project_id=p_project and user_id=p_owner returning * into g;
  end if;
  if not found then raise exception 'Goal change not confirmed'; end if;
  return jsonb_build_object('status','saved','data',to_jsonb(g));
end;
$$;
revoke all on function public.mutate_owned_project_goal(uuid,uuid,timestamptz,text,text,text,integer,integer) from public,anon,authenticated;
grant execute on function public.mutate_owned_project_goal(uuid,uuid,timestamptz,text,text,text,integer,integer) to service_role;
commit;
