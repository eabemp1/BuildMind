-- Disposable test candidate only. Do not apply to a local app database or hosted database.
begin;
do $guard$
begin
  if to_regclass('public.processed_webhooks') is null
     or to_regprocedure('public.paystack_qa_hourly_commit(uuid,text,text,text,timestamptz,timestamptz)') is null
     or not exists (
       select 1 from auth.users
        where id='00000000-0000-4000-8000-000000000011'::uuid
          and lower(email)='fixture@example.invalid'
          and email_confirmed_at is not null
     ) then raise exception 'Pre-existing isolated QA fixture/recorder is required'; end if;
end;
$guard$;
create table public.paystack_qa_hourly_init_attempt_dec21 (
  user_id uuid primary key references auth.users(id),
  reference text not null unique check (reference = 'bm-qa-paystack-00000000-0000-4000-8000-000000000012'),
  claimed_at timestamptz not null default clock_timestamp()
);
alter table public.paystack_qa_hourly_init_attempt_dec21 enable row level security;
revoke all on table public.paystack_qa_hourly_init_attempt_dec21 from public,anon,authenticated,service_role;
create function public.paystack_qa_hourly_reserve_once_dec21(p_user uuid,p_reference text)
returns boolean language plpgsql security definer set search_path='' as $body$
declare n int;
begin
  if p_user is distinct from '00000000-0000-4000-8000-000000000011'::uuid
     or p_reference is distinct from 'bm-qa-paystack-00000000-0000-4000-8000-000000000012'
     or not exists (
        select 1 from auth.users where id=p_user
          and lower(email)='fixture@example.invalid'
          and email_confirmed_at is not null
     )
     or exists (
        select 1 from public.subscriptions where user_id=p_user
          and (plan is distinct from 'free' or provider is not null or provider_reference is not null)
     )
     or exists (
        select 1 from public.processed_webhooks where provider='paystack'
          and event_key='qa-hourly-charge.success:' || p_reference
     )
  then return false; end if;
  insert into public.paystack_qa_hourly_init_attempt_dec21(user_id, reference)
  values (p_user,p_reference) on conflict do nothing;
  get diagnostics n = row_count;
  return n=1;
end;
$body$;
revoke all on function public.paystack_qa_hourly_reserve_once_dec21(uuid,text) from public,anon,authenticated;
grant execute on function public.paystack_qa_hourly_reserve_once_dec21(uuid,text) to service_role;
commit;