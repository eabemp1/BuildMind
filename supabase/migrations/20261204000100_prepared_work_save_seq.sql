-- Order guard for draft saves: a save carries an increasing sequence number and is applied only if it is newer than
-- the one stored (UPDATE ... WHERE save_seq < seq), so a slow older save cannot overwrite a newer edit.
-- Additive and safe to apply before or after the code ships: the route falls back to unguarded saves while the column is missing.
-- Backfill: none needed. Existing rows start at 0, so the first save after this always applies.
-- Rollback: alter table public.prepared_work drop column if exists save_seq;
alter table if exists public.prepared_work add column if not exists save_seq bigint not null default 0;
