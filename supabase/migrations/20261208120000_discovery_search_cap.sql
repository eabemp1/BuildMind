-- Daily cap on Discovery's live web searches (Tavily Basic), shared by every Discovery user. Additive only: one new table and one
-- new function; nothing existing is altered, so the previous app version keeps working whether or not this runs. The cap covers
-- Discovery only: other BuildMind features that use the same Tavily key are not counted here.
--
-- reserve_discovery_search(p_cap) takes ONE slot for the current UTC day in a single statement (insert ... on conflict do update ...
-- where attempts < cap). The row lock makes concurrent callers queue, so two requests can never both take the last slot.
-- It returns the slot number (1..cap) or 0 when the day is full. Attempts are counted when reserved, before the provider is called,
-- so a timeout or a provider error still uses its slot. A slot is never given back.
-- Reached only through the API with the service role (RLS on, no policies); EXECUTE is limited to service_role at the end.
--
-- Rollback (safe at any time; nothing else reads them):
--   drop function if exists public.reserve_discovery_search(integer);
--   drop table if exists public.discovery_search_usage;

create table if not exists public.discovery_search_usage (
  day date primary key,
  attempts integer not null default 0 check (attempts >= 0),
  updated_at timestamptz not null default now()
);
alter table public.discovery_search_usage enable row level security;

create or replace function public.reserve_discovery_search(p_cap integer)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  d date := (now() at time zone 'utc')::date;
  n integer;
begin
  if p_cap is null or p_cap <= 0 then return 0; end if;
  insert into public.discovery_search_usage as u (day, attempts) values (d, 1)
  on conflict (day) do update set attempts = u.attempts + 1, updated_at = now() where u.attempts < p_cap
  returning u.attempts into n;
  return coalesce(n, 0);
end;
$$;

revoke all on function public.reserve_discovery_search(integer) from public;
do $$ declare r text; begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on function public.reserve_discovery_search(integer) from %I', r);
    end if;
  end loop;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.reserve_discovery_search(integer) to service_role;
  end if;
end $$;
