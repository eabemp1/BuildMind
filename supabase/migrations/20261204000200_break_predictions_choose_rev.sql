-- Version number for Break My Startup test selection. A selection is written only if choose_rev is still the value it
-- read (UPDATE ... WHERE choose_rev = <read>), so two quick selections cannot overwrite each other.
-- Additive; existing rows start at 0. Does not depend on how the tests column is typed.
-- Rollback: alter table public.break_predictions drop column if exists choose_rev;
alter table if exists public.break_predictions add column if not exists choose_rev bigint not null default 0;
