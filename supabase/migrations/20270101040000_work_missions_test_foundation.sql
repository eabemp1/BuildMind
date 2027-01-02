-- Draft-only isolated Work mission foundation. No scheduler activation, providers,
-- notifications, Work library writes or migration application in this change.
begin;
set local lock_timeout='3s';
set local statement_timeout='25s';

create table public.work_missions (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 project_id uuid not null references public.projects(id) on delete cascade,
 operation_id uuid not null,
 goal text not null default 'first_customers' check(goal='first_customers'),
 request jsonb not null check(jsonb_typeof(request)='object' and octet_length(request::text)<=2048
   and request->'testOnly' is not distinct from 'true'::jsonb and request->'maxSpendMicros' is not distinct from '0'::jsonb),
 project_snapshot jsonb not null check(jsonb_typeof(project_snapshot)='object' and octet_length(project_snapshot::text)<=16384),
 test_only boolean not null default true check(test_only),
 max_spend_micros integer not null default 0 check(max_spend_micros=0),
 state text not null default 'queued' check(state in ('queued','running','needs_input','ready_for_review','canceled','reviewed','expired')),
 revision bigint not null default 0 check(revision>=0),
 attempts integer not null default 0 check(attempts between 0 and 3),
 due_at timestamptz not null default now(),
 expires_at timestamptz not null default now()+interval '24 hours',
 lease_token uuid,
 lease_until timestamptz,
 finished_lease_token uuid,
 artifact jsonb check(artifact is null or (jsonb_typeof(artifact)='object' and octet_length(artifact::text)<=32768
   and artifact->'testOnly' is not distinct from 'true'::jsonb and artifact->'maxSpendMicros' is not distinct from '0'::jsonb)),
 last_action text check(last_action in ('cancel','review')),
 last_operation uuid,
 reason text check(reason in ('scope_changed','interrupted','expired')),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(user_id,operation_id),
 check((state='running')=(lease_token is not null and lease_until is not null)),
 check((last_action is null)=(last_operation is null))
);
create unique index work_missions_one_open_owner on public.work_missions(user_id)
 where state in ('queued','running','needs_input','ready_for_review');
create index work_missions_due on public.work_missions(due_at,id)
 where state in ('queued','running');
create index work_missions_owner_project on public.work_missions(user_id,project_id,created_at desc);
alter table public.work_missions enable row level security;
revoke all on public.work_missions from public,anon,authenticated;
grant select(id,user_id,project_id,operation_id,goal,request,state,revision,attempts,due_at,expires_at,artifact,reason,created_at,updated_at) on public.work_missions to authenticated;
grant select,insert,update,delete on public.work_missions to service_role;
create policy work_missions_owner_read on public.work_missions for select to authenticated
 using(user_id=auth.uid() and exists(select 1 from public.projects p where p.id=work_missions.project_id and p.user_id=auth.uid()));

-- Lock exact project and explicitly known synthetic flag for transactional revalidation.
create function public.work_mission_snapshot(p_user uuid,p_project uuid) returns jsonb
language plpgsql security invoker set search_path=pg_catalog,public,pg_temp as $$
declare s jsonb; mode jsonb;
begin
 select jsonb_build_object('name',name,'description',description,'problem',problem,'targetUsers',target_users,'stage',startup_stage)
 into s from public.projects where id=p_project and user_id=p_user for share;
 if not found or octet_length(s::text)>16384 then return null; end if;
 select value into mode from public.user_behavior_state where user_id=p_user and key='test_mode' for share;
 if not found or mode->'on' is distinct from 'true'::jsonb then return null; end if;
 return s;
end $$;

create function public.start_work_mission(p_user uuid,p_project uuid,p_operation uuid,p_request jsonb) returns jsonb
language plpgsql security invoker set search_path=pg_catalog,public,pg_temp as $$
declare s jsonb; v public.work_missions%rowtype;
begin
 if p_user is null or p_project is null or p_operation is null or p_request is null or jsonb_typeof(p_request)<>'object'
  or p_request->'testOnly' is distinct from 'true'::jsonb or p_request->'maxSpendMicros' is distinct from '0'::jsonb
  or p_request->>'goal' is distinct from 'first_customers' or p_request->>'channel' not in ('email','linkedin','whatsapp','x')
  or p_request->>'channel' is null or p_request->'consent' is distinct from 'true'::jsonb
  or octet_length(p_request::text)>2048
  or exists(select 1 from jsonb_object_keys(p_request) k where k not in ('goal','channel','audience','testOnly','maxSpendMicros','consent'))
  or (p_request ? 'audience' and (jsonb_typeof(p_request->'audience')<>'string' or char_length(p_request->>'audience')>160))
 then return jsonb_build_object('result','invalid'); end if;
 perform pg_advisory_xact_lock(hashtextextended('work-mission:'||p_user::text,0));
 s:=public.work_mission_snapshot(p_user,p_project);
 if s is null then return jsonb_build_object('result','scope_unavailable'); end if;
 select * into v from public.work_missions where user_id=p_user and operation_id=p_operation;
 if found then
   if v.project_id<>p_project or v.request is distinct from p_request then return jsonb_build_object('result','conflict'); end if;
   return jsonb_build_object('result','replayed','mission',to_jsonb(v));
 end if;
 -- Expire one owner's stale open mission when the owner explicitly starts again.
 update public.work_missions set state='expired',reason='expired',revision=revision+1,lease_token=null,lease_until=null,updated_at=now()
  where user_id=p_user and state in ('queued','running','needs_input','ready_for_review') and expires_at<=now();
 if exists(select 1 from public.work_missions where user_id=p_user and state in ('queued','running','needs_input','ready_for_review'))
 then return jsonb_build_object('result','conflict'); end if;
 insert into public.work_missions(user_id,project_id,operation_id,request,project_snapshot)
 values(p_user,p_project,p_operation,p_request,s) returning * into v;
 return jsonb_build_object('result','created','mission',to_jsonb(v));
end $$;

-- Claim at most one due item across an explicitly allowlisted synthetic account set.
-- Row lock + fencing revision and lease; no unbounded scan/work or provider admission.
create function public.claim_work_mission(p_users uuid[]) returns jsonb
language plpgsql security invoker set search_path=pg_catalog,public,pg_temp as $$
declare v public.work_missions%rowtype; s jsonb;
begin
 if p_users is null or cardinality(p_users)<1 or cardinality(p_users)>10 or array_position(p_users,null) is not null
  then return null; end if;
 -- Single DB claim per tick, plus at most one live worker lease system-wide.
 perform pg_advisory_xact_lock(hashtextextended('work-mission:worker',0));
 if exists(select 1 from public.work_missions where state='running' and lease_until>now()) then return null; end if;
 select * into v from public.work_missions
 where user_id=any(p_users) and test_only and max_spend_micros=0
 and ((state='queued' and due_at<=now()) or (state='running' and lease_until<=now()))
 order by due_at,id limit 1 for update skip locked;
 if not found then return null; end if;
 s:=public.work_mission_snapshot(v.user_id,v.project_id);
 if v.expires_at<=now() or v.attempts>=3 or s is distinct from v.project_snapshot then
  update public.work_missions set state=case when v.expires_at<=now() then 'expired' else 'needs_input' end,
   reason=case when v.expires_at<=now() then 'expired' when s is distinct from v.project_snapshot then 'scope_changed' else 'interrupted' end,
   revision=revision+1,lease_token=null,lease_until=null,updated_at=now()
   where id=v.id;
  return null;
 end if;
 update public.work_missions set state='running',revision=revision+1,attempts=attempts+1,
  lease_token=gen_random_uuid(),lease_until=now()+interval '90 seconds',updated_at=now()
  where id=v.id returning * into v;
 return to_jsonb(v);
end $$;

-- Prepared packet is mission-local; no Work/item/tracker or outcome writes.
-- Atomically publish only the current fenced lease, exact owner/project and scope.
create function public.finish_work_mission(p_user uuid,p_project uuid,p_id uuid,p_revision bigint,p_lease uuid,p_state text,p_artifact jsonb) returns text
language plpgsql security invoker set search_path=pg_catalog,public,pg_temp as $$
declare v public.work_missions%rowtype; s jsonb;
begin
 if p_state is null or p_state not in ('needs_input','ready_for_review') or p_artifact is null
  or jsonb_typeof(p_artifact)<>'object' or octet_length(p_artifact::text)>32768
  or p_artifact->>'state' is distinct from p_state or p_artifact->'testOnly' is distinct from 'true'::jsonb
  or p_artifact->'maxSpendMicros' is distinct from '0'::jsonb then return 'invalid'; end if;
 select * into v from public.work_missions where id=p_id and user_id=p_user and project_id=p_project for update;
 if not found then return 'stale'; end if;
 if v.state=p_state and v.revision=p_revision+1 and v.finished_lease_token=p_lease and v.artifact is not distinct from p_artifact then return 'replayed'; end if;
 if v.state<>'running' or v.revision is distinct from p_revision or v.lease_token is distinct from p_lease
  or v.lease_until<=now() or v.expires_at<=now() or not v.test_only or v.max_spend_micros<>0 then return 'stale'; end if;
 s:=public.work_mission_snapshot(p_user,p_project);
 if s is distinct from v.project_snapshot then
  update public.work_missions set state='needs_input',reason='scope_changed',lease_token=null,lease_until=null,revision=revision+1,updated_at=now() where id=v.id;
  return 'scope_changed';
 end if;
 update public.work_missions set state=p_state,artifact=p_artifact,reason=null,
  revision=revision+1,finished_lease_token=p_lease,lease_token=null,lease_until=null,updated_at=now() where id=v.id;
 return 'saved';
end $$;

-- An explicit owner operation may cancel any open mission or acknowledge reading
-- a ready packet. Acknowledgment is NOT proof of outreach, customers, or payments.
create function public.act_work_mission(p_user uuid,p_project uuid,p_id uuid,p_revision bigint,p_operation uuid,p_action text) returns jsonb
language plpgsql security invoker set search_path=pg_catalog,public,pg_temp as $$
declare v public.work_missions%rowtype;
begin
 if p_operation is null or p_action is null or p_action not in ('cancel','review') then return jsonb_build_object('result','invalid'); end if;
 select * into v from public.work_missions where id=p_id and user_id=p_user and project_id=p_project for update;
 if not found then return jsonb_build_object('result','not_found'); end if;
 if not exists(select 1 from public.projects where id=p_project and user_id=p_user) then return jsonb_build_object('result','not_found'); end if;
 -- Cancellation is still available after test-mode opt-out, to stop an existing mission.
 if v.last_operation=p_operation then
  if v.last_action=p_action then return jsonb_build_object('result','replayed','mission',to_jsonb(v)); end if;
  return jsonb_build_object('result','conflict');
 end if;
 if v.revision is distinct from p_revision or v.state not in ('queued','running','needs_input','ready_for_review')
  or (p_action='review' and v.state<>'ready_for_review') then return jsonb_build_object('result','conflict'); end if;
 update public.work_missions set state=case when p_action='cancel' then 'canceled' else 'reviewed' end,
  revision=revision+1,lease_token=null,lease_until=null,last_operation=p_operation,last_action=p_action,updated_at=now()
 where id=v.id returning * into v;
 return jsonb_build_object('result','saved','mission',to_jsonb(v));
end $$;
revoke execute on function public.work_mission_snapshot(uuid,uuid) from public,anon,authenticated;
revoke execute on function public.start_work_mission(uuid,uuid,uuid,jsonb) from public,anon,authenticated;
revoke execute on function public.claim_work_mission(uuid[]) from public,anon,authenticated;
revoke execute on function public.finish_work_mission(uuid,uuid,uuid,bigint,uuid,text,jsonb) from public,anon,authenticated;
revoke execute on function public.act_work_mission(uuid,uuid,uuid,bigint,uuid,text) from public,anon,authenticated;
grant execute on function public.work_mission_snapshot(uuid,uuid),public.start_work_mission(uuid,uuid,uuid,jsonb),
 public.claim_work_mission(uuid[]),public.finish_work_mission(uuid,uuid,uuid,bigint,uuid,text,jsonb),
 public.act_work_mission(uuid,uuid,uuid,bigint,uuid,text) to service_role;
commit;
