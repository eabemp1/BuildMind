-- Explicit privacy-minimal Work survey -> ordinary experiment evidence.
-- No raw responses, contact identifiers, funnel, signup or payment events.
begin;
create table if not exists public.survey_observation_receipts (
  sequence bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  work_id uuid not null,
  experiment_id uuid not null references public.customer_experiments(id) on delete cascade,
  revision text not null check(revision ~ '^[0-9a-f]{64}$'),
  operation_id uuid not null, corrects_operation uuid,
  observation text not null check(observation in ('problem_observed','workaround_observed','problem_not_reported','inconclusive','withdrawn')),
  evidence_id uuid references public.experiment_evidence(id) on delete set null,
  created_at timestamptz not null default now(), unique(user_id,operation_id)
);
create unique index if not exists survey_observation_root on public.survey_observation_receipts(user_id,work_id) where corrects_operation is null;
create unique index if not exists survey_observation_successor on public.survey_observation_receipts(user_id,corrects_operation) where corrects_operation is not null;
create index if not exists survey_observation_history on public.survey_observation_receipts(user_id,work_id,sequence desc);
alter table public.survey_observation_receipts enable row level security;
revoke all on public.survey_observation_receipts from public,anon,authenticated,service_role;
grant select on public.survey_observation_receipts to service_role;
create or replace function public.save_survey_observation(
  p_user uuid,p_project uuid,p_work uuid,p_experiment uuid,p_revision text,p_payload jsonb,
  p_operation uuid,p_corrects uuid,p_observation text,p_confirmed boolean,p_permission boolean,p_snapshot jsonb
) returns text language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  v_mode jsonb; v_prior public.survey_observation_receipts%rowtype; v_current public.survey_observation_receipts%rowtype;
  v_evidence uuid; v_note text;
begin
  if p_user is null or p_project is null or p_work is null or p_experiment is null or p_operation is null
    or p_confirmed is distinct from true or p_permission is distinct from true
    or coalesce(p_revision,'') !~ '^[0-9a-f]{64}$'
    or coalesce(p_observation,'') not in ('problem_observed','workaround_observed','problem_not_reported','inconclusive','withdrawn')
    or (p_observation='withdrawn' and p_corrects is null) then return 'invalid'; end if;
  perform pg_advisory_xact_lock(hashtextextended('survey_obs:'||p_work::text,0));
  perform 1 from public.projects where id=p_project and user_id=p_user
    and jsonb_build_array(name,description,problem)=p_snapshot for share;
  if not found then return 'inactive'; end if;
  select value into v_mode from public.user_behavior_state where user_id=p_user and key='test_mode' for share;
  if v_mode->'on' is distinct from 'false'::jsonb then return 'inactive'; end if;
  perform 1 from public.customer_experiments where id=p_experiment and user_id=p_user and project_id=p_project
    and (status='running' or p_observation='withdrawn') for share;
  if not found then return 'not_found'; end if;
  perform 1 from public.work_items where id=p_work and user_id=p_user and project_id=p_project and kind='survey' and payload=p_payload for share;
  if not found then return 'not_found'; end if;
  select * into v_prior from public.survey_observation_receipts where user_id=p_user and operation_id=p_operation;
  if found then
    if v_prior.project_id=p_project and v_prior.work_id=p_work and v_prior.experiment_id=p_experiment
      and v_prior.revision=p_revision and v_prior.observation=p_observation
      and v_prior.corrects_operation is not distinct from p_corrects then return 'replayed'; end if;
    return 'conflict';
  end if;
  select * into v_current from public.survey_observation_receipts where user_id=p_user and work_id=p_work order by sequence desc limit 1;
  if found then
    if v_current.project_id<>p_project or v_current.experiment_id<>p_experiment or v_current.revision<>p_revision
      or v_current.operation_id is distinct from p_corrects or v_current.evidence_id is null or v_current.observation='withdrawn' then return 'conflict'; end if;
    -- An ordinary evidence removal is terminal. Never recreate it on replay.
    perform 1 from public.experiment_evidence where id=v_current.evidence_id and user_id=p_user and experiment_id=p_experiment
      and kind='observation' and status='founder_report' and not synthetic for update;
    if not found then return 'conflict'; end if;
    delete from public.experiment_evidence where id=v_current.evidence_id and user_id=p_user and experiment_id=p_experiment;
  elsif p_corrects is not null then return 'conflict'; end if;
  if p_observation<>'withdrawn' then
    v_note := case p_observation when 'problem_observed' then 'Participant described experiencing the problem'
      when 'workaround_observed' then 'Participant described an existing workaround'
      when 'problem_not_reported' then 'Participant did not describe experiencing the problem'
      else 'Conversation was inconclusive' end;
    insert into public.experiment_evidence(experiment_id,user_id,kind,status,note,source,client_key,synthetic)
      values(p_experiment,p_user,'observation','founder_report',v_note,'Founder-confirmed private Work survey; not independently verified','survey:'||p_operation::text,false)
      returning id into v_evidence;
  end if;
  insert into public.survey_observation_receipts(user_id,project_id,work_id,experiment_id,revision,operation_id,corrects_operation,observation,evidence_id)
    values(p_user,p_project,p_work,p_experiment,p_revision,p_operation,p_corrects,p_observation,v_evidence);
  return 'created';
exception when unique_violation then return 'conflict'; -- subtransaction rolls back projection change
end; $$;
revoke all on function public.save_survey_observation(uuid,uuid,uuid,uuid,text,jsonb,uuid,uuid,text,boolean,boolean,jsonb) from public,anon,authenticated;
grant execute on function public.save_survey_observation(uuid,uuid,uuid,uuid,text,jsonb,uuid,uuid,text,boolean,boolean,jsonb) to service_role;
commit;
