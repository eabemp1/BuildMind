-- Owner-bound, atomic roadmap repair. Never delete or overwrite founder work.
-- Add the estimate columns used by the existing UI on schema-drifted deployments.
begin;
alter table public.milestones
  add column if not exists difficulty integer,
  add column if not exists estimated_days integer,
  add column if not exists estimate_is_provisional boolean default true,
  add column if not exists started_at timestamptz;
alter table public.tasks add column if not exists priority integer default 5;

create or replace function public.fill_project_roadmap(
  p_owner uuid, p_project uuid, p_expected_updated_at timestamptz,
  p_expected_stage text, p_expected_context jsonb, p_rows jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
set timezone = 'UTC'
as $$
declare
  stages constant text[] := array['Idea','Validation','MVP','Launch','Growth','Revenue'];
  project_stage text;
  project_version timestamptz;
  project_context jsonb;
  stage_index integer;
  i integer;
  item jsonb;
  task_value jsonb;
  task_title text;
  mid uuid;
  m_complete boolean;
  inserted_m integer := 0;
  inserted_t integer := 0;
  task_index integer;
begin
  if p_owner is null or p_project is null then return jsonb_build_object('status','not_found'); end if;
  -- Every invocation serializes on the project and proves ownership again
  -- inside this transaction. Do not touch children when this predicate fails.
  select p.startup_stage, p.updated_at, jsonb_build_object(
    'title',p.title,'name',p.name,'description',p.description,'target_users',p.target_users,'problem',p.problem
  ) into project_stage, project_version, project_context
    from public.projects p
    where p.id=p_project and p.user_id=p_owner for update;
  if not found then return jsonb_build_object('status','not_found'); end if;
  project_stage := lower(trim(coalesce(project_stage,'')));
  project_stage := case
    when project_stage like '%valid%' or project_stage like '%discover%' then 'Validation'
    when project_stage like '%mvp%' or project_stage like '%proto%' then 'MVP'
    when project_stage like '%launch%' then 'Launch'
    when project_stage like '%growth%' then 'Growth'
    when project_stage like '%revenue%' then 'Revenue'
    else 'Idea' end;
  -- Legacy project edits may not bump updated_at. Bind the exact facts used to
  -- compose a roadmap, not merely its timestamp or normalized stage.
  if project_version is distinct from p_expected_updated_at or project_stage is distinct from p_expected_stage
    or project_context is distinct from p_expected_context then
    return jsonb_build_object('status','stale');
  end if;
  stage_index := array_position(stages,project_stage);

  -- Validate the full bounded payload before any writes. Later or earlier
  -- stages may have empty placeholders only; never invent completed evidence.
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or octet_length(p_rows::text)>25000 then
    raise exception 'Invalid roadmap payload' using errcode='22023';
  end if;
  if jsonb_array_length(p_rows)<>array_length(stages,1) then
    raise exception 'Invalid roadmap stage count' using errcode='22023';
  end if;
  for i in 1..array_length(stages,1) loop
    item := p_rows->(i-1);
    if jsonb_typeof(item) is distinct from 'object'
      or item->>'milestone' is distinct from stages[i]
      or jsonb_typeof(item->'tasks') is distinct from 'array'
      or jsonb_typeof(item->'difficulty') is distinct from 'number'
      or jsonb_typeof(item->'estimated_days') is distinct from 'number'
      or jsonb_typeof(item->'estimate_is_provisional') is distinct from 'boolean'
      or (item->>'difficulty') !~ '^[1-5]$'
      or (item->>'estimated_days') !~ '^[1-9][0-9]{0,2}$' then
      raise exception 'Invalid roadmap stage' using errcode='22023';
    end if;
    if (item->>'estimated_days')::int>365 or jsonb_array_length(item->'tasks')>5
      or ((i<stage_index or i>stage_index+1) and jsonb_array_length(item->'tasks')<>0) then
      raise exception 'Invalid roadmap task scope' using errcode='22023';
    end if;
    for task_value in select value from jsonb_array_elements(item->'tasks') loop
      if jsonb_typeof(task_value) is distinct from 'string'
        or length(trim(task_value#>>'{}')) not between 1 and 400 then
        raise exception 'Invalid roadmap task' using errcode='22023';
      end if;
    end loop;
    if exists(select 1 from jsonb_array_elements_text(item->'tasks') as q(value)
              group by lower(trim(q.value)) having count(*)>1) then
      raise exception 'Duplicate roadmap task' using errcode='22023';
    end if;
  end loop;

  -- Reject legacy inconsistent relationships instead of touching another
  -- owner's row or trying to repair it silently. Lock existing rows also.
  perform m.id from public.milestones m where m.project_id=p_project order by m.id for update;
  if exists(select 1 from public.milestones m where m.project_id=p_project and m.user_id is distinct from p_owner)
    or exists(select 1 from public.tasks t join public.milestones m on m.id=t.milestone_id
      where m.project_id=p_project and t.user_id is distinct from p_owner) then
    return jsonb_build_object('status','conflict');
  end if;
  perform t.id from public.tasks t join public.milestones m on m.id=t.milestone_id
    where m.project_id=p_project and t.user_id=p_owner order by t.id for update of t;

  -- More than one existing canonical stage is not an unambiguous target.
  if exists(select 1 from public.milestones m
    where m.project_id=p_project and m.user_id=p_owner
      and lower(coalesce(nullif(trim(m.stage),''),trim(m.title))) in ('idea','validation','mvp','launch','growth','revenue')
    group by lower(coalesce(nullif(trim(m.stage),''),trim(m.title))) having count(*)>1) then
    return jsonb_build_object('status','conflict');
  end if;

  for i in 1..array_length(stages,1) loop
    item := p_rows->(i-1);
    mid := null;
    m_complete := false;
    select m.id,(coalesce(m.is_completed,false) or not coalesce(m.status in ('pending','in_progress'),false))
      into mid,m_complete from public.milestones m
      where m.project_id=p_project and m.user_id=p_owner
        and lower(coalesce(nullif(trim(m.stage),''),trim(m.title)))=lower(stages[i]);
    if not found then
      insert into public.milestones(project_id,user_id,title,stage,order_index,status,is_completed,
                                    difficulty,estimated_days,estimate_is_provisional,started_at)
      values(p_project,p_owner,stages[i],stages[i],i-1,'pending',false,
        (item->>'difficulty')::int,(item->>'estimated_days')::int,
        (item->>'estimate_is_provisional')::boolean,
        case when i=stage_index then now() else null end)
      returning id into mid;
      inserted_m := inserted_m+1;
      m_complete := false;
    end if;

    -- Existing founder-created, completed, blocked and edited tasks are never
    -- deleted, replaced, reprioritized or duplicated. A genuinely empty open
    -- current/next stage may be filled. Later stage rows remain placeholders.
    if not coalesce(m_complete,false) and jsonb_array_length(item->'tasks')>0
      and not exists(select 1 from public.tasks t where t.milestone_id=mid) then
      task_index := 0;
      for task_title in select value from jsonb_array_elements_text(item->'tasks') loop
        insert into public.tasks(milestone_id,user_id,title,status,is_completed,priority)
          values(mid,p_owner,trim(task_title),'pending',false,(i-stage_index)*10+task_index+1);
        task_index := task_index+1;
        inserted_t := inserted_t+1;
      end loop;
    end if;
  end loop;
  return jsonb_build_object('status',case when inserted_m+inserted_t>0 then 'filled' else 'unchanged' end,
    'milestones_added',inserted_m,'tasks_added',inserted_t);
end;
$$;
revoke all on function public.fill_project_roadmap(uuid,uuid,timestamptz,text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.fill_project_roadmap(uuid,uuid,timestamptz,text,jsonb,jsonb) to service_role;

-- The browser also creates/edits tasks directly. A row's own user_id alone
-- is not enough to authorize attaching it to another account's parent.
-- Restrictive policies compose with existing permissive ownership policies.
alter table public.milestones enable row level security;
alter table public.tasks enable row level security;
drop policy if exists bm_milestone_parent_owner on public.milestones;
create policy bm_milestone_parent_owner on public.milestones as restrictive
for all to anon,authenticated
using (auth.uid()=user_id and exists (
  select 1 from public.projects p where p.id=milestones.project_id and p.user_id=auth.uid()
))
with check (auth.uid()=user_id and exists (
  select 1 from public.projects p where p.id=milestones.project_id and p.user_id=auth.uid()
));
drop policy if exists bm_task_parent_owner on public.tasks;
create policy bm_task_parent_owner on public.tasks as restrictive
for all to anon,authenticated
using (auth.uid()=user_id and (milestone_id is null or exists (
  select 1 from public.milestones m join public.projects p on p.id=m.project_id
    where m.id=tasks.milestone_id and m.user_id=auth.uid() and p.user_id=auth.uid()
)))
with check (auth.uid()=user_id and (milestone_id is null or exists (
  select 1 from public.milestones m join public.projects p on p.id=m.project_id
    where m.id=tasks.milestone_id and m.user_id=auth.uid() and p.user_id=auth.uid()
)));
commit;
