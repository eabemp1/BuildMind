-- Off by default at the app. Keep only usage metadata, no audio or transcript.
create table if not exists public.voice_reflection_pilot_attempts (
  user_id uuid not null references auth.users(id) on delete cascade,
  operation_id uuid not null,
  charged_day date not null,
  duration_ms integer not null check (duration_ms between 1 and 30000),
  primary key (user_id, operation_id)
);
alter table public.voice_reflection_pilot_attempts enable row level security;
revoke all on public.voice_reflection_pilot_attempts from public, anon, authenticated, service_role;
grant select, insert on public.voice_reflection_pilot_attempts to service_role;
create index if not exists voice_reflection_pilot_attempts_day_owner
  on public.voice_reflection_pilot_attempts (charged_day, user_id);

create or replace function public.reserve_voice_reflection_pilot(p_user uuid, p_operation uuid, p_duration integer)
returns boolean
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  v_day date := (statement_timestamp() at time zone 'UTC')::date;
  v_total bigint;
  v_mine bigint;
begin
  if p_user is null or p_operation is null or p_duration is null or p_duration not between 1 and 30000 then
    return false;
  end if;

  -- Serialize the app-wide daily budget among admitted attempts. A replay from
  -- another UTC day still hits the same owner/operation primary key.
  perform pg_advisory_xact_lock(hashtextextended('voice_reflection_pilot:' || v_day::text, 0));
  select count(*), count(*) filter (where user_id = p_user) into v_total, v_mine
    from public.voice_reflection_pilot_attempts where charged_day = v_day;
  if v_total >= 10 or v_mine >= 3 then return false; end if;
  insert into public.voice_reflection_pilot_attempts (user_id, operation_id, charged_day, duration_ms)
    values (p_user, p_operation, v_day, p_duration)
    on conflict (user_id, operation_id) do nothing;
  return found;
end;
$$;
revoke all on function public.reserve_voice_reflection_pilot(uuid,uuid,integer) from public, anon, authenticated, service_role;
grant execute on function public.reserve_voice_reflection_pilot(uuid,uuid,integer) to service_role;
