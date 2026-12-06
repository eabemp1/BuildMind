-- Evidence-first Discovery (off by default behind NEXT_PUBLIC_DISCOVERY_ENABLED=1). Additive only: two new tables, nothing existing is
-- altered, so the previous app version keeps working whether or not this runs. Reached only through the API (RLS on, no policies),
-- like the other founder tables. Explorations are private to one account and are not projects.
--
-- Rollback (safe at any time; nothing else reads these tables):
--   drop table if exists public.discovery_signals;
--   drop table if exists public.discovery_explorations;
-- Backfill: none. There is nothing to migrate.

create table if not exists public.discovery_explorations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  -- Only what the founder typed. No IP, location or timezone is stored here or used to pick a market.
  input jsonb not null default '{}'::jsonb,
  -- Market routes with the assumptions as the founder last edited them.
  routes jsonb not null default '[]'::jsonb,
  -- Cached research per route (see lib/discovery/research.ts) so a repeat view does not fetch again.
  research jsonb,
  example_id text,
  -- The founder's own decision. Null until they choose.
  decision text check (decision in ('explore', 'narrow', 'hold', 'dismissed')),
  decided_at timestamptz,
  -- Set only when the founder approved a check and attached it to one of their projects.
  project_id uuid,
  chose_problem_at timestamptz,
  changed_next_step boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists discovery_explorations_user_idx on public.discovery_explorations (user_id, created_at desc);
alter table public.discovery_explorations enable row level security;

-- "I'd use an answer to this": at most one per person per missing question. A count of clicks, not demand.
create table if not exists public.discovery_signals (
  user_id uuid not null references auth.users(id) on delete cascade,
  question_key text not null check (question_key ~ '^[a-z0-9:_-]{3,80}$'),
  created_at timestamptz not null default now(),
  primary key (user_id, question_key)
);
alter table public.discovery_signals enable row level security;
