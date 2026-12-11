-- STAGING ONLY. Never run on production. Run on the isolated staging project, in the SQL editor, top to bottom.
--
-- Creates the tables PR #152 needs if (and only if) they do not exist yet, from the repo's canonical definitions
-- (supabase/schema-minimal.sql + the migrations that extend these tables, as they stand after all of them):
--     milestones, tasks (+ its completion trigger), reflections, reflexion_learning_log
-- Each table that already exists is left completely alone: no column, index, policy, trigger or row is touched.
-- Indexes, row level security, policies and triggers are only created for a table this run creates.
-- No DROP, no TRUNCATE, no DELETE, no copying of data from anywhere. Safe to re-run.
--
-- Order: 1) this file  ->  2) 152_reflection_prereqs.sql  ->  3) migrations/20261207000000_reflection_day_key.sql
-- (2 and 3 are no-ops for a reflections table this file just created; they bring an EXISTING older one up to date.)

-- 0. Hard prerequisites. This file does not create them, and stops with a plain message if one is missing.
do $$
declare missing text := '';
begin
  if to_regclass('auth.users') is null then missing := missing || ' auth.users'; end if;
  if to_regclass('public.projects') is null then missing := missing || ' public.projects'; end if;
  if to_regprocedure('public.update_updated_at_column()') is null then missing := missing || ' public.update_updated_at_column()'; end if;
  if missing <> '' then
    raise exception 'Staging is missing:%. Nothing was created. This file only adds milestones, tasks, reflections and reflexion_learning_log.', missing;
  end if;
end $$;

-- 1. milestones
do $$
begin
  if to_regclass('public.milestones') is not null then
    raise notice 'milestones: already exists, left untouched';
    return;
  end if;
  create table public.milestones (
    id           uuid primary key default gen_random_uuid(),
    project_id   uuid not null references public.projects(id) on delete cascade,
    user_id      uuid not null references auth.users(id) on delete cascade,
    title        text not null,
    description  text,
    target_date  date,
    status       text default 'pending',
    created_at   timestamp default now(),
    updated_at   timestamp default now(),
    stage        text,
    order_index  integer default 0,
    is_completed boolean default false,
    completed_at timestamptz
  );
  create index milestones_project_order_idx on public.milestones (project_id, order_index);
  alter table public.milestones enable row level security;
  create policy milestones_select     on public.milestones for select using (auth.uid() = user_id);
  create policy milestones_insert     on public.milestones for insert with check (auth.uid() = user_id);
  create policy milestones_update     on public.milestones for update using (auth.uid() = user_id);
  create policy milestones_delete_own on public.milestones for delete using (auth.uid() = user_id);
  create trigger milestones_set_updated_at before update on public.milestones
    for each row execute function public.update_updated_at_column();
  raise notice 'milestones: created';
end $$;

-- 2. tasks, with its completion trigger (a task belongs to a project through its milestone; there is no project column)
do $$
begin
  if to_regclass('public.tasks') is not null then
    raise notice 'tasks: already exists, left untouched';
    return;
  end if;
  create table public.tasks (
    id           uuid primary key default gen_random_uuid(),
    milestone_id uuid references public.milestones(id) on delete cascade,
    user_id      uuid not null references auth.users(id) on delete cascade,
    title        text not null,
    description  text,
    due_date     date,
    status       text default 'pending',
    priority     integer default 5,
    created_at   timestamp default now(),
    updated_at   timestamp default now(),
    notes        text,
    is_completed boolean default false,
    completed_at timestamptz
  );
  create index tasks_milestone_created_idx on public.tasks (milestone_id, created_at);
  alter table public.tasks enable row level security;
  create policy tasks_select     on public.tasks for select using (auth.uid() = user_id);
  create policy tasks_insert     on public.tasks for insert with check (auth.uid() = user_id);
  create policy tasks_update     on public.tasks for update using (auth.uid() = user_id);
  create policy tasks_delete_own on public.tasks for delete using (auth.uid() = user_id);
  create trigger tasks_set_updated_at before update on public.tasks
    for each row execute function public.update_updated_at_column();
  -- The completion rule: is_completed, status and completed_at always agree (from 20261024010000_task_integrity.sql).
  if to_regprocedure('public.tasks_sync_completion()') is null then
  create function public.tasks_sync_completion() returns trigger language plpgsql as $f$
    begin
      if tg_op = 'INSERT' then
        if coalesce(new.is_completed, false) then
          new.status := 'completed';
          new.completed_at := coalesce(new.completed_at, now());
        elsif new.status = 'completed' then
          new.is_completed := true;
          new.completed_at := coalesce(new.completed_at, now());
        end if;
        return new;
      end if;
      if new.is_completed is distinct from old.is_completed then
        if coalesce(new.is_completed, false) then
          new.status := 'completed';
          new.completed_at := coalesce(new.completed_at, now());
        else
          if old.status = 'completed' and new.status = 'completed' then new.status := 'pending'; end if;
          new.completed_at := null;
        end if;
      elsif new.status is distinct from old.status then
        if new.status = 'completed' then
          new.is_completed := true;
          new.completed_at := coalesce(new.completed_at, now());
        elsif old.status = 'completed' then
          new.is_completed := false;
          new.completed_at := null;
        end if;
      elsif coalesce(new.is_completed, false) and new.completed_at is null then
        new.completed_at := coalesce(old.updated_at, now());
      end if;
      return new;
    end $f$;
  end if;
  create trigger tasks_sync_completion_trg before insert or update on public.tasks
    for each row execute function public.tasks_sync_completion();
  raise notice 'tasks: created';
end $$;

-- 3. reflections (final shape, including day_key and idempotency_key from the #152 migration)
do $$
begin
  if to_regclass('public.reflections') is not null then
    raise notice 'reflections: already exists, left untouched (run 152_reflection_prereqs.sql and the day_key migration next)';
    return;
  end if;
  create table public.reflections (
    id               uuid primary key default gen_random_uuid(),
    user_id          uuid not null references auth.users(id) on delete cascade,
    project_id       uuid references public.projects(id) on delete set null,
    task_id          uuid,
    today_action     text,
    outcome          text,
    confidence       integer,
    reflection_notes text,
    note             text,
    what_tried       text,
    what_happened    text,
    what_learned     text,
    blocker          text,
    blocker_category text,
    day_key          text,
    idempotency_key  text,
    created_at       timestamp default now(),
    updated_at       timestamp default now()
  );
  create index reflections_user_created_idx on public.reflections (user_id, created_at desc);
  create index idx_reflections_blocker on public.reflections (user_id, created_at desc) where blocker is not null;
  create index idx_reflections_what_happened on public.reflections (user_id, created_at desc) where what_happened is not null;
  create index reflections_user_project_day_idx on public.reflections (user_id, project_id, day_key, created_at desc);
  create unique index reflections_user_idempotency_key_uidx on public.reflections (user_id, idempotency_key) where idempotency_key is not null;
  alter table public.reflections enable row level security;
  create policy reflections_select on public.reflections for select using (auth.uid() = user_id);
  create policy reflections_insert on public.reflections for insert with check (auth.uid() = user_id);
  create policy reflections_update on public.reflections for update using (auth.uid() = user_id);
  create trigger reflections_set_updated_at before update on public.reflections
    for each row execute function public.update_updated_at_column();
  raise notice 'reflections: created';
end $$;

-- 4. reflexion_learning_log: where "this action was done / partly done / overridden" is recorded, so a retry that
--    recorded progress twice would show up as a changed row. (project_id is text, as in the canonical migration.)
do $$
begin
  if to_regclass('public.reflexion_learning_log') is not null then
    raise notice 'reflexion_learning_log: already exists, left untouched';
    return;
  end if;
  create table public.reflexion_learning_log (
    id                        uuid primary key default gen_random_uuid(),
    user_id                   uuid not null references auth.users(id) on delete cascade,
    project_id                text,
    session_id                text not null,
    stage                     text not null default 'Idea',
    action_shown              text not null,
    action_type               text,
    action_platform           text,
    critic_persona            text,
    viability_score           integer,
    confidence                numeric(4,3),
    pivot_angle               text,
    pivot_title               text,
    outcome                   text default 'pending'
      constraint reflexion_learning_log_outcome_check check (outcome in ('completed','overridden','ignored','partial','pending')),
    outcome_note              text,
    outcome_recorded_at       timestamptz,
    created_at                timestamptz not null default now(),
    updated_at                timestamptz not null default now(),
    prediction_source         text,
    candidate_id              text,
    was_hard_fallback         boolean,
    was_hard_fallback_reasons jsonb
  );
  create index rll_user_created on public.reflexion_learning_log (user_id, created_at desc);
  create index rll_user_project on public.reflexion_learning_log (user_id, project_id, created_at desc);
  create index rll_user_outcome on public.reflexion_learning_log (user_id, outcome, action_type);
  create index reflexion_learning_log_user_source_idx on public.reflexion_learning_log (user_id, prediction_source, created_at desc);
  alter table public.reflexion_learning_log enable row level security;
  create policy rll_select_own on public.reflexion_learning_log for select using (auth.uid() = user_id);
  create policy rll_insert_own on public.reflexion_learning_log for insert with check (auth.uid() = user_id);
  create policy rll_update_own on public.reflexion_learning_log for update using (auth.uid() = user_id);
  create trigger rll_updated_at before update on public.reflexion_learning_log
    for each row execute function public.update_updated_at_column();
  raise notice 'reflexion_learning_log: created';
end $$;

-- 5. What this file does NOT create, but a retry check on streak and momentum needs. Reported, never created here.
do $$
declare t text;
begin
  foreach t in array array['founder_context', 'user_behavior_state'] loop
    if to_regclass('public.' || t) is null then
      raise notice 'MISSING public.%: a save still works, but streak, momentum and "reflected today" will not be recorded, so a retry check on them proves nothing', t;
    end if;
  end loop;
  foreach t in array array['update_streak_atomic', 'update_momentum_atomic'] loop
    if not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = t) then
      raise notice 'MISSING function public.%: streak/momentum are not recorded without it', t;
    end if;
  end loop;
end $$;
