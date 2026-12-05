-- The tables these checks touch, as the code uses them. break_predictions and prepared_work are not created by
-- migrations in this repo (they exist in the live database), so THIS FILE IS AN ASSUMPTION of their shape, not a copy.
-- Run against an isolated database only. The new columns come from the real migrations applied afterwards.
create schema if not exists auth;
create table if not exists auth.users (id uuid primary key); -- stand-in for Supabase auth, so the real Discovery migrations (which reference it) apply
drop table if exists break_predictions, prepared_work, projects, user_behavior_state cascade;
create table projects (id uuid primary key default gen_random_uuid(), user_id uuid not null, startup_stage text, title text);
create table user_behavior_state (user_id uuid not null, key text not null, value jsonb, updated_at timestamptz not null default now(), primary key (user_id, key));
-- as in supabase/migrations/20260519000002_user_behavior_state.sql: every update restamps updated_at
create or replace function set_user_behavior_state_updated_at() returns trigger as $$ begin new.updated_at = now(); return new; end; $$ language plpgsql;
create trigger user_behavior_state_updated_at before update on user_behavior_state for each row execute function set_user_behavior_state_updated_at();
create table break_predictions (id uuid primary key default gen_random_uuid(), user_id uuid not null, project_id uuid, tests jsonb not null, created_at timestamptz not null default now());
create table prepared_work (
  id uuid primary key default gen_random_uuid(), user_id uuid not null, project_id uuid, day date not null, task_hash text not null, task_text text,
  kind text, platform text, payload jsonb, chosen_variant text, final_text text, edit_ratio numeric, status text default 'prepared', outcome text, outcome_at timestamptz,
  corrections int default 0, updated_at timestamptz default now(), created_at timestamptz default now(), unique (user_id, day, task_hash));

