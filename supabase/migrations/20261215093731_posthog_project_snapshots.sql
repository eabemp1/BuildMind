-- A user-triggered, fixed-window analytics snapshot (never provider credentials).
create table public.posthog_project_snapshots (
  user_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  snapshot jsonb not null check (jsonb_typeof(snapshot) = 'object'),
  updated_at timestamptz not null default now(),
  primary key (user_id, project_id)
);

create index posthog_project_snapshots_project_id_idx on public.posthog_project_snapshots(project_id);

alter table public.posthog_project_snapshots enable row level security;
revoke all on table public.posthog_project_snapshots from public, anon, authenticated;
grant select, insert, update, delete on table public.posthog_project_snapshots to service_role;
-- No client RLS policies. The API repeats verified ownership before every operation.
