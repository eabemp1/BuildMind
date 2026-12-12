-- Evidence to Work: a founder approves one reviewed evidence revision for a private draft.
-- Requires the existing projects, experiment_evidence, customer_experiments and work_items tables.
-- No new tables, backfill, deletion, RLS change, or added table privileges.
create or replace function public.save_work_from_evidence_atomic(
  p_user uuid, p_project uuid, p_experiment uuid, p_evidence uuid, p_work uuid,
  p_approved boolean, p_revision text, p_action text, p_measure text, p_reviewed jsonb
)
returns text
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  v_source public.experiment_evidence%rowtype;
  v_prior public.work_items%rowtype;
  v_binding jsonb;
  v_title constant text := 'Test from experiment evidence';
  v_inserted uuid;
begin
  if p_user is null or p_project is null or p_experiment is null or p_evidence is null or p_work is null
     or p_approved is distinct from true or coalesce(p_revision, '') !~ '^[0-9a-f]{64}$'
     or coalesce(char_length(trim(p_action)), 0) not between 8 and 300
     or coalesce(char_length(trim(p_measure)), 0) not between 5 and 300 then
    return 'invalid';
  end if;
  v_binding := jsonb_build_object('experimentId',p_experiment,'evidenceId',p_evidence,
    'evidenceRevision',p_revision,'action',trim(p_action),'measure',trim(p_measure));

  -- Serialize retries for this Work ID. Exact scope is still checked against live rows.
  perform pg_advisory_xact_lock(hashtextextended('work_evidence:' || p_work::text, 0));
  perform 1 from public.projects where id=p_project and user_id=p_user for share;
  if not found then return 'not_found'; end if;
  perform 1 from public.customer_experiments
    where id=p_experiment and project_id=p_project and user_id=p_user for share;
  if not found then return 'not_found'; end if;

  -- A lost response can be replayed after source deletion without reviving the source or rewriting the draft.
  select * into v_prior from public.work_items where id=p_work and user_id=p_user;
  if found then
    if v_prior.kind='evidence_test' and v_prior.project_id=p_project and v_prior.inputs=v_binding then
      return 'replayed';
    end if;
    return 'conflict';
  end if;

  -- Hold the actual source until insertion commits. UPDATE/DELETE waits on this lock, or is observed first.
  select * into v_source from public.experiment_evidence
    where id=p_evidence and experiment_id=p_experiment and user_id=p_user for share;
  if not found then return 'not_found'; end if;
  if v_source.synthetic is distinct from false or v_source.kind='assumption'
     or v_source.status not in ('observed','founder_report') then
    return 'ineligible';
  end if;
  if p_reviewed is distinct from jsonb_build_object('kind',v_source.kind,'status',v_source.status,
    'note',v_source.note,'source',coalesce(v_source.source,''),'source_date',v_source.source_date) then
    return 'changed';
  end if;

  insert into public.work_items (id,user_id,project_id,kind,title,inputs,status,payload)
  values (p_work,p_user,p_project,'evidence_test',v_title,v_binding,'draft',jsonb_build_object(
    'title',v_title,'summary','A private draft. Nothing was sent or recorded as an outcome.',
    'needs','[]'::jsonb,'sections','[]'::jsonb,
    'variants',jsonb_build_array(jsonb_build_object('id','v1','label','Approved test',
       'text','Action: ' || trim(p_action) || E'\n\nWhat to record: ' || trim(p_measure),
       'why','You approved this test before saving.')),
    'evidence',jsonb_build_object('kind',v_source.kind,'status',v_source.status,'sourceDate',v_source.source_date)))
  on conflict (id) do nothing
  returning id into v_inserted;
  if v_inserted is not null then return 'created'; end if;
  -- The work ID collided with an existing record outside this endpoint; never disclose or overwrite it.
  return 'conflict';
end
$$;

revoke all on function public.save_work_from_evidence_atomic(uuid,uuid,uuid,uuid,uuid,boolean,text,text,text,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.save_work_from_evidence_atomic(uuid,uuid,uuid,uuid,uuid,boolean,text,text,text,jsonb)
  to service_role;
