-- Explicit founder-confirmed Work outcomes. Requires Evidence → Work v3.
-- Default-off pilot; approval and live anti-test scope are revalidated inside the transaction.
-- Reuse experiment_events, existing secure role boundaries, and append-only corrections.
alter table public.experiment_events add column work_item_id uuid
  references public.work_items(id) on delete set null;
create unique index experiment_events_one_work_outcome_root
  on public.experiment_events(work_item_id) where work_item_id is not null and corrects_id is null;
create index experiment_events_work_outcome_history
  on public.experiment_events(work_item_id,created_at desc) where work_item_id is not null;

create function public.record_work_outcome(
  p_user uuid, p_project uuid, p_work uuid, p_operation uuid, p_kind text, p_subject text,
  p_confirmed boolean, p_snapshot jsonb, p_corrects uuid default null
)
returns text
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  v_work public.work_items%rowtype;
  v_prior public.experiment_events%rowtype;
  v_exp uuid;
  v_key text := 'work-result:' || p_operation;
  v_who text := trim(coalesce(p_subject,''));
  v_mode jsonb;
  v_inserted uuid;
begin
  if p_user is null or p_project is null or p_work is null or p_operation is null
    or p_confirmed is distinct from true
    or coalesce(p_kind,'') not in ('replied','no_reply','conversation','declined','pilot_agreed','would_pay','paid','delivered','retracted')
    or (p_kind='retracted' and (p_corrects is null or v_who<>''))
    or (p_kind<>'retracted' and (char_length(v_who) not between 1 and 80 or v_who ~ '[[:cntrl:]]')) then
    return 'invalid';
  end if;

  -- Same Work ID lock as the approved-draft writer, same project → experiment → Work order.
  perform pg_advisory_xact_lock(hashtextextended('work_evidence:' || p_work::text, 0));
  perform 1 from public.projects where id=p_project and user_id=p_user
    and jsonb_build_array(name,description,problem)=p_snapshot for share;
  if not found then return 'inactive'; end if;
  -- A concurrent toggle either happens before this confirmed save, or waits until it commits.
  select value into v_mode from public.user_behavior_state where user_id=p_user and key='test_mode' for share;
  if v_mode->'on' is distinct from 'false'::jsonb then return 'inactive'; end if;
  select e.id into v_exp
    from public.customer_experiments e
    join public.work_items w on e.id::text=w.inputs->>'experimentId'
    where e.project_id=p_project and e.user_id=p_user
      and w.id=p_work and w.user_id=p_user and w.project_id=p_project and w.kind='evidence_test'
    for share of e;
  if not found then return 'not_found'; end if;
  select * into v_work from public.work_items
    where id=p_work and user_id=p_user and project_id=p_project and kind='evidence_test'
      and inputs->>'experimentId'=v_exp::text
      and coalesce(inputs->>'evidenceRevision','') ~ '^[0-9a-f]{64}$'
    for share;
  if not found then return 'not_found'; end if;

  select * into v_prior from public.experiment_events where user_id=p_user and client_key=v_key;
  if found then
    if v_prior.work_item_id=p_work and v_prior.experiment_id=v_exp and v_prior.kind=p_kind and v_prior.who=v_who
        and v_prior.corrects_id is not distinct from p_corrects and not v_prior.synthetic then
      return 'replayed';
    end if;
    return 'conflict';
  end if;
  if p_corrects is not null then
    perform 1 from public.experiment_events where id=p_corrects and user_id=p_user and experiment_id=v_exp
      and work_item_id=p_work and not synthetic and kind<>'retracted' for share;
    if not found then return 'not_found'; end if;
    if exists (select 1 from public.experiment_events where corrects_id=p_corrects) then return 'conflict'; end if;
  end if;

  insert into public.experiment_events (experiment_id,user_id,who,kind,detail,client_key,corrects_id,synthetic,work_item_id)
    values (v_exp,p_user,v_who,p_kind,'',v_key,p_corrects,false,p_work)
    on conflict do nothing returning id into v_inserted;
  if v_inserted is not null then return 'created'; end if;
  return 'conflict';
end;
$$;

-- One stable snapshot: scope, operation receipt, and current result are read together.
-- No note, customer label or source text is returned.
create function public.read_work_outcome_receipt(
  p_user uuid, p_project uuid, p_work uuid, p_operation uuid, p_snapshot jsonb
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = pg_catalog
as $$
declare
  v_exp uuid;
  v_prior public.experiment_events%rowtype;
  v_current public.experiment_events%rowtype;
  v_history boolean;
  v_operation text := case when p_operation is null then 'none' else 'missing' end;
begin
  if not exists (select 1 from public.projects p join public.user_behavior_state m on m.user_id=p.user_id
    where p.id=p_project and p.user_id=p_user and jsonb_build_array(p.name,p.description,p.problem)=p_snapshot
      and m.key='test_mode' and m.value->'on'='false'::jsonb) then
    return jsonb_build_object('code','inactive');
  end if;
  select e.id into v_exp from public.customer_experiments e join public.work_items w on e.id::text=w.inputs->>'experimentId'
    where e.project_id=p_project and e.user_id=p_user and w.id=p_work and w.user_id=p_user and w.project_id=p_project
      and w.kind='evidence_test' and coalesce(w.inputs->>'evidenceRevision','') ~ '^[0-9a-f]{64}$';
  if not found then return jsonb_build_object('code','not_found'); end if;
  select exists(select 1 from public.experiment_events ev where ev.user_id=p_user and ev.experiment_id=v_exp and ev.work_item_id=p_work
    and ev.client_key ~ '^work-result:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' and not ev.synthetic) into v_history;
  select ev.* into v_current from public.experiment_events ev
    where ev.user_id=p_user and ev.experiment_id=v_exp and ev.work_item_id=p_work and not ev.synthetic
      and ev.client_key ~ '^work-result:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      and ev.kind in ('replied','no_reply','conversation','declined','pilot_agreed','would_pay','paid','delivered')
      and not exists (select 1 from public.experiment_events s where s.corrects_id=ev.id
        and s.user_id=p_user and s.experiment_id=v_exp)
    order by ev.created_at desc, ev.id desc limit 1;
  if p_operation is not null then
    select * into v_prior from public.experiment_events where user_id=p_user and experiment_id=v_exp
      and work_item_id=p_work and not synthetic and client_key='work-result:' || p_operation;
    if found then
      v_operation := case when v_prior.kind='retracted' then 'withdrawn'
        when v_prior.id=v_current.id then 'active' else 'superseded' end;
    end if;
  end if;
  return jsonb_build_object('code','ok','hasHistory',v_history,'operationState',v_operation,
    'current',case when v_current.id is null then null else jsonb_build_object('id',v_current.id,'kind',v_current.kind) end);
end;
$$;

-- Narrow Today transport: display-safe category/date only, at most three. No ID or PII enters the prompt.
create function public.list_work_outcomes_for_today(p_user uuid, p_project uuid, p_snapshot jsonb)
returns table(kind text, day text)
language sql
stable
security invoker
set search_path = pg_catalog
as $$
  select ev.kind,(ev.created_at at time zone 'UTC')::date::text
  from public.experiment_events ev
  join public.work_items w on w.id=ev.work_item_id and w.project_id=p_project and w.user_id=p_user
    and w.kind='evidence_test' and w.inputs->>'experimentId'=ev.experiment_id::text
    and coalesce(w.inputs->>'evidenceRevision','') ~ '^[0-9a-f]{64}$'
  join public.projects p on p.id=w.project_id and p.user_id=p_user and jsonb_build_array(p.name,p.description,p.problem)=p_snapshot
  join public.user_behavior_state m on m.user_id=p_user and m.key='test_mode' and m.value->'on'='false'::jsonb
  join public.customer_experiments e on e.id=ev.experiment_id and e.user_id=p_user and e.project_id=p_project
  where ev.user_id=p_user and not ev.synthetic
    and ev.client_key ~ '^work-result:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    and ev.kind in ('replied','no_reply','conversation','declined','pilot_agreed','would_pay','paid','delivered')
    and ev.created_at >= (now() - interval '30 days')
    and not exists (select 1 from public.experiment_events successor
      where successor.corrects_id=ev.id and successor.user_id=p_user and successor.experiment_id=ev.experiment_id)
  order by ev.created_at desc,ev.id desc
  limit 3;
$$;

revoke all on function public.record_work_outcome(uuid,uuid,uuid,uuid,text,text,boolean,jsonb,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.record_work_outcome(uuid,uuid,uuid,uuid,text,text,boolean,jsonb,uuid) to service_role;
revoke all on function public.read_work_outcome_receipt(uuid,uuid,uuid,uuid,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.read_work_outcome_receipt(uuid,uuid,uuid,uuid,jsonb) to service_role;
revoke all on function public.list_work_outcomes_for_today(uuid,uuid,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.list_work_outcomes_for_today(uuid,uuid,jsonb) to service_role;
