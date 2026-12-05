-- The tables these checks touch, as the code uses them. break_predictions and prepared_work are not created by
-- migrations in this repo (they exist in the live database), so THIS FILE IS AN ASSUMPTION of their shape, not a copy.
-- Run against an isolated database only. The new columns come from the real migrations applied afterwards.
drop table if exists break_predictions, prepared_work, projects, user_behavior_state cascade;
create table projects (id uuid primary key default gen_random_uuid(), user_id uuid not null, startup_stage text, title text);
create table user_behavior_state (user_id uuid not null, key text not null, value jsonb, updated_at timestamptz default now(), primary key (user_id, key));
create table break_predictions (id uuid primary key default gen_random_uuid(), user_id uuid not null, project_id uuid, tests jsonb not null, created_at timestamptz not null default now());
create table prepared_work (
  id uuid primary key default gen_random_uuid(), user_id uuid not null, project_id uuid, day date not null, task_hash text not null, task_text text,
  kind text, platform text, payload jsonb, chosen_variant text, final_text text, edit_ratio numeric, status text default 'prepared', outcome text, outcome_at timestamptz,
  corrections int default 0, updated_at timestamptz default now(), created_at timestamptz default now(), unique (user_id, day, task_hash));

-- Discovery (#151): columns the research save and decide routes use (see supabase/migrations/20261204000000_discovery.sql)
create table if not exists discovery_explorations (id uuid primary key default gen_random_uuid(), user_id uuid not null, input jsonb not null default '{}'::jsonb, routes jsonb not null default '[]'::jsonb, research jsonb, decision text, decided_at timestamptz, project_id uuid, chose_problem_at timestamptz, changed_next_step boolean not null default false, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
