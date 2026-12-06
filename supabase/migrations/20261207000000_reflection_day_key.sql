-- Reflections carry the founder's own calendar day, so a reflection saved just after local midnight belongs to
-- the new day and can be found again after a refresh. Safe to re-run. NOT applied by the PR; apply it yourself.
--
-- The app tolerates the column being absent (it saves without it), but reopening a saved reflection needs it.
alter table public.reflections
  add column if not exists day_key text;

-- Reopen: "this founder's reflection for this project on this day".
create index if not exists reflections_user_project_day_idx
  on public.reflections (user_id, project_id, day_key, created_at desc);
