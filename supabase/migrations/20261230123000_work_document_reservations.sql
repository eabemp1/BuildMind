-- Private qualification candidate: serialize the two application document writers.
-- No production application until hosted ACLs and rollout/rollback are verified.
begin;
create table public.work_document_reservations (
 token uuid primary key,
 user_id uuid not null references auth.users(id) on delete cascade,
 project_id uuid not null references public.projects(id) on delete cascade,
 item_id uuid not null,
 kind text not null,
 month_start timestamptz not null,
 expires_at timestamptz not null,
 state text not null check (state in ('pending','saved','released')),
 saved_created_at timestamptz,
 created_at timestamptz not null default now()
);
alter table public.work_document_reservations enable row level security;
revoke all on public.work_document_reservations from public,anon,authenticated,service_role;
create index work_document_reservations_owner on public.work_document_reservations(user_id,month_start,state);
create unique index work_document_reservations_pending_item on public.work_document_reservations(item_id) where state='pending';

create function public.work_document_kinds() returns text[] language sql immutable set search_path=pg_catalog,public as $$
 select array['survey','moat_canvas','objection_sheet','one_pager','faq','pricing_page','pitch_outline','application','prd','content_calendar']::text[]
$$;

create function public.reserve_work_document(p_user uuid,p_project uuid,p_kind text,p_item uuid,p_token uuid,p_builder boolean)
returns text language plpgsql security definer set search_path=pg_catalog,public as $$
declare r public.work_document_reservations%rowtype; w public.work_items%rowtype; v_now timestamptz; v_month timestamptz; n bigint;
begin
 if p_user is null or p_project is null or p_item is null or p_token is null or p_builder is null or not coalesce(p_kind=any(public.work_document_kinds()),false) then return 'invalid'; end if;
 perform pg_advisory_xact_lock(hashtextextended('work-doc:'||p_user::text,0));
 v_now:=clock_timestamp(); v_month:=date_trunc('month',v_now at time zone 'UTC') at time zone 'UTC';
 perform 1 from public.projects where id=p_project and user_id=p_user for share;
 if not found then return 'not_found'; end if;
 update public.work_document_reservations set state='released' where user_id=p_user and state='pending' and (expires_at<=v_now or month_start<>v_month);
 select * into r from public.work_document_reservations where token=p_token;
 if found then
   if r.user_id<>p_user or r.project_id<>p_project or r.item_id<>p_item or r.kind<>p_kind then return 'conflict'; end if;
   if r.state='saved' then return 'existing'; end if;
   if r.state='pending' then return 'reserved'; end if;
   return 'expired';
 end if;
 select * into w from public.work_items where id=p_item;
 if found then
   if w.user_id=p_user and w.project_id=p_project and w.kind=p_kind then return 'existing'; end if;
   return 'conflict';
 end if;
 if exists(select 1 from public.work_document_reservations where item_id=p_item and state='pending') then return 'busy'; end if;
 if not p_builder then
   select count(*) into n from public.work_items where user_id=p_user and kind=any(public.work_document_kinds()) and created_at>=v_month;
   n:=n+(select count(*) from public.work_document_reservations where user_id=p_user and month_start=v_month and state='pending' and expires_at>v_now);
   if n>=2 then return 'limit'; end if;
 end if;
 insert into public.work_document_reservations(token,user_id,project_id,item_id,kind,month_start,expires_at,state)
 values(p_token,p_user,p_project,p_item,p_kind,v_month,v_now+interval '5 minutes','pending');
 return 'reserved';
exception when unique_violation then return 'conflict';
end; $$;

create function public.finish_work_document(p_user uuid,p_project uuid,p_kind text,p_item uuid,p_token uuid,p_title text,p_inputs jsonb,p_payload jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare r public.work_document_reservations%rowtype; w public.work_items%rowtype; v_now timestamptz;
begin
 if p_user is null or p_project is null or p_item is null or p_token is null or not coalesce(p_kind=any(public.work_document_kinds()),false) then return jsonb_build_object('status','invalid'); end if;
 perform pg_advisory_xact_lock(hashtextextended('work-doc:'||p_user::text,0));
 v_now:=clock_timestamp();
 select * into r from public.work_document_reservations where token=p_token and user_id=p_user and project_id=p_project and item_id=p_item and kind=p_kind for update;
 if not found then return jsonb_build_object('status','not_found'); end if;
 perform 1 from public.projects where id=p_project and user_id=p_user for share;
 if not found then return jsonb_build_object('status','not_found'); end if;
 if r.state='saved' then
   select * into w from public.work_items where id=p_item and user_id=p_user and project_id=p_project and kind=p_kind and created_at=r.saved_created_at;
   if found and w.title=p_title and w.inputs=p_inputs and w.payload=p_payload then return jsonb_build_object('status','replayed','item',to_jsonb(w)); end if;
   return jsonb_build_object('status','conflict');
 end if;
 if r.state<>'pending' or r.expires_at<=v_now or r.month_start<>(date_trunc('month',v_now at time zone 'UTC') at time zone 'UTC') then
   update public.work_document_reservations set state='released' where token=p_token and state='pending';
   return jsonb_build_object('status','expired');
 end if;
 if p_title is null or char_length(p_title) not between 1 and 200 or jsonb_typeof(p_inputs) is distinct from 'object' or jsonb_typeof(p_payload) is distinct from 'object' then return jsonb_build_object('status','invalid'); end if;
 insert into public.work_items(id,user_id,project_id,kind,title,inputs,payload,edits,status,note,created_at,updated_at)
 values(p_item,p_user,p_project,p_kind,p_title,p_inputs,p_payload,'{}','draft',null,v_now,v_now)
 on conflict(id) do nothing returning * into w;
 if not found then return jsonb_build_object('status','conflict'); end if;
 update public.work_document_reservations set state='saved',saved_created_at=w.created_at where token=p_token;
 return jsonb_build_object('status','saved','item',to_jsonb(w));
end; $$;

create function public.release_work_document(p_user uuid,p_token uuid) returns boolean language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 if p_user is null or p_token is null then return false; end if;
 perform pg_advisory_xact_lock(hashtextextended('work-doc:'||p_user::text,0));
 update public.work_document_reservations set state='released' where token=p_token and user_id=p_user and state='pending';
 return found;
end; $$;
revoke all on function public.work_document_kinds() from public,anon,authenticated;
revoke all on function public.reserve_work_document(uuid,uuid,text,uuid,uuid,boolean) from public,anon,authenticated;
revoke all on function public.finish_work_document(uuid,uuid,text,uuid,uuid,text,jsonb,jsonb) from public,anon,authenticated;
revoke all on function public.release_work_document(uuid,uuid) from public,anon,authenticated;
grant execute on function public.reserve_work_document(uuid,uuid,text,uuid,uuid,boolean),public.finish_work_document(uuid,uuid,text,uuid,uuid,text,jsonb,jsonb),public.release_work_document(uuid,uuid) to service_role;
commit;
