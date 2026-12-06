-- Reflections carry the founder's own calendar day, and the exact key a save was sent with, so a reflection saved
-- just after local midnight belongs to the new day, a retry of a save is recognised, and a saved reflection can be
-- found again after a refresh. Safe to re-run. NOT applied by the PR; apply it yourself.
--
-- No earlier migration creates reflections.idempotency_key (production has it; a project built from the migrations
-- does not), so it is added here. Without it the app saves without a key and cannot recognise a retry.
alter table public.reflections
  add column if not exists day_key text,
  add column if not exists idempotency_key text;

-- One reflection per (account, key). If older rows already share a key (the page used to reuse one key for a whole
-- visit), the index is skipped with a notice instead of failing the migration; the app still works without it.
do $$
begin
  create unique index if not exists reflections_user_idempotency_key_uidx
    on public.reflections (user_id, idempotency_key) where idempotency_key is not null;
exception when unique_violation then
  raise notice 'reflections_user_idempotency_key_uidx skipped: existing rows share an idempotency_key';
end $$;

-- Reopen: "this founder's reflection for this project on this day".
create index if not exists reflections_user_project_day_idx
  on public.reflections (user_id, project_id, day_key, created_at desc);
