-- Reflections carry the founder's own calendar day and the exact key a save was sent with, so a reflection saved just
-- after local midnight belongs to the new day, a retry of a save is recognised, and a saved reflection can be found
-- again after a refresh. Additive and safe to re-run. NOT applied by the PR; apply it yourself.
--
-- No earlier migration creates reflections.idempotency_key (production has it; a project built from the migrations
-- does not), so it is added here if it is missing.
alter table public.reflections
  add column if not exists day_key text,
  add column if not exists idempotency_key text;

-- One reflection per (account, key). If an equivalent unique index already exists (any name; on (user_id,
-- idempotency_key) or on idempotency_key alone; a partial one is fine if it only excludes NULL keys) it is reused and
-- nothing is created. Otherwise one is created, and if existing rows share a key the migration FAILS with a message
-- that says how many and how to look at them. It never deletes or rewrites reflections.
do $$
declare
  have text;
  dupes bigint;
begin
  select i.indexrelid::regclass::text into have
  from pg_index i
  where i.indrelid = 'public.reflections'::regclass
    and i.indisunique and i.indisvalid
    and (i.indpred is null or pg_get_expr(i.indpred, i.indrelid) ~* '^\(?\s*\(?idempotency_key\)?(::text)? is not null\)?$')
    and (
      select array_agg(a.attname::text order by a.attname::text)
      from unnest(i.indkey::int2[]) as k(attnum)
      join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.attnum
    ) in (array['idempotency_key', 'user_id'], array['idempotency_key']);
  if have is not null then
    raise notice 'reflections: reusing existing unique index % for idempotency_key', have;
    return;
  end if;

  select count(*) into dupes from (
    select 1 from public.reflections where idempotency_key is not null
    group by user_id, idempotency_key having count(*) > 1
  ) d;
  if dupes > 0 then
    raise exception 'Cannot create the unique index on reflections(user_id, idempotency_key): % (user, key) pair(s) are shared by more than one reflection. No index was created and no reflection was changed (the two nullable columns above may have been added). Inspect them with: select user_id, idempotency_key, count(*) from public.reflections where idempotency_key is not null group by 1, 2 having count(*) > 1;', dupes;
  end if;

  create unique index reflections_user_idempotency_key_uidx
    on public.reflections (user_id, idempotency_key) where idempotency_key is not null;
end $$;

-- Reopen: "this founder's reflection for this project on this day".
create index if not exists reflections_user_project_day_idx
  on public.reflections (user_id, project_id, day_key, created_at desc);
