-- STAGING ONLY. Run on the isolated staging project BEFORE 20261207000000_reflection_day_key.sql. Never on production.
--
-- Adds only what PR #152 needs to an EXISTING staging project, and keeps its data:
--   * it does not create or drop any table, does not delete or rewrite any row, and is safe to re-run;
--   * it does NOT run supabase/schema-minimal.sql (that script drops and recreates tables);
--   * it refuses to run, with a plain message, if a table or column it depends on is missing, instead of guessing.
-- It adds missing nullable columns to public.reflections only. The columns on tasks, milestones and projects must
-- already exist (the checks below say which ones do not).

-- One block: the checks run first and, if one fails, the columns below are never added (even if your SQL runner
-- continues after an error).
do $$
declare
  missing text;
  t text;
begin
  -- 1. The tables and columns #152 reads or updates, which this script will not create.
  select string_agg(need.t || '.' || need.c, ', ') into missing
  from (values
    ('projects','id'), ('projects','user_id'),
    ('milestones','id'), ('milestones','user_id'), ('milestones','project_id'),
    ('tasks','id'), ('tasks','user_id'), ('tasks','milestone_id'), ('tasks','status'), ('tasks','is_completed'), ('tasks','completed_at'),
    ('reflections','id'), ('reflections','user_id'), ('reflections','created_at')
  ) as need(t, c)
  where not exists (
    select 1 from information_schema.columns x
    where x.table_schema = 'public' and x.table_name = need.t and x.column_name = need.c
  );
  if missing is not null then
    raise exception 'Staging is missing %. This script only adds columns to public.reflections and changed nothing. Bring the base tables up to date first (do not run schema-minimal.sql on this project).', missing;
  end if;

  -- 2. The reflections columns the save and the close-out write (all nullable, so existing rows are untouched).
  alter table public.reflections
    add column if not exists project_id        uuid references public.projects(id) on delete set null,
    add column if not exists task_id           uuid,
    add column if not exists outcome           text,
    add column if not exists note              text,
    add column if not exists confidence        int2,
    add column if not exists today_action      text,
    add column if not exists what_tried        text,
    add column if not exists what_happened     text,
    add column if not exists what_learned      text,
    add column if not exists blocker           text,
    add column if not exists blocker_category  text;

  -- 3. Tables the save also uses on a best-effort basis; their absence does not stop a save, but say so.
  foreach t in array array['founder_context', 'user_behavior_state', 'reflexion_learning_log'] loop
    if to_regclass('public.' || t) is null then
      raise notice 'staging has no public.% : saves still work, but streak/learning side effects will not be recorded', t;
    end if;
  end loop;
end $$;
-- Next: apply supabase/migrations/20261207000000_reflection_day_key.sql (adds day_key and idempotency_key and the index).
