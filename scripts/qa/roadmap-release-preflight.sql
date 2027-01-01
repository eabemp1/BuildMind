-- Aggregate-only deployment preflight; no customer identifiers or row contents.
-- Run on an explicitly authorized staging/production database in a read-only transaction.
begin read only;
set local statement_timeout='15s';
select expected.table_name,
       to_regclass('public.'||expected.table_name) is not null as present,
       array(select field from unnest(expected.fields) field where not exists(
         select 1 from information_schema.columns c where c.table_schema='public'
             and c.table_name=expected.table_name and c.column_name=field)) as missing_required_columns
from (values
  ('projects',array['id','user_id','startup_stage','updated_at','title','name','description','target_users','problem']),
  ('milestones',array['id','project_id','user_id','title','stage','order_index','status','is_completed','created_at','updated_at','target_date']),
  ('tasks',array['id','milestone_id','user_id','title','status','is_completed','completed_at','updated_at']),
  ('project_goals',array['project_id','user_id','vision','goal_label','goal_target','goal_current','ends_at','created_at','updated_at']),
  ('monthly_reckonings',array['id','project_id','user_id','milestone_id','month_start','milestone_title_snapshot','days_stale_at_detection','status','resolved_at','created_at'])
) as expected(table_name,fields);
-- Only names and count of rows; no founder data is printed.
do $$
declare n bigint;
begin
  if to_regclass('public.projects') is not null and to_regclass('public.milestones') is not null then
    execute 'select count(*) from public.milestones m left join public.projects p on p.id=m.project_id where p.id is null or m.user_id is distinct from p.user_id' into n;
    raise notice 'milestone_parent_owner_conflicts=%',n;
    execute $q$select count(*) from (select project_id,lower(coalesce(nullif(trim(stage),''),trim(title))) canonical_stage from public.milestones where lower(coalesce(nullif(trim(stage),''),trim(title))) in ('idea','validation','mvp','launch','growth','revenue') group by 1,2 having count(*)>1) duplicates$q$ into n;
    raise notice 'duplicate_canonical_stage_groups=%',n;
  end if;
  if to_regclass('public.tasks') is not null and to_regclass('public.milestones') is not null then
    execute 'select count(*) from public.tasks t left join public.milestones m on m.id=t.milestone_id where t.milestone_id is not null and (m.id is null or t.user_id is distinct from m.user_id)' into n;
    raise notice 'task_parent_owner_conflicts=%',n;
  end if;
  if to_regclass('public.project_goals') is not null then
    execute 'select count(*) from public.project_goals g left join public.projects p on p.id=g.project_id where p.id is null or g.user_id is distinct from p.user_id' into n;
    raise notice 'goal_parent_owner_conflicts=%',n;
  else raise notice 'goal_table_missing_apply_original_migration_first=true'; end if;
  if to_regclass('public.monthly_reckonings') is not null then
    execute 'select count(*) from public.monthly_reckonings r left join public.projects p on p.id=r.project_id where p.id is null or r.user_id is distinct from p.user_id' into n;
    raise notice 'review_parent_owner_conflicts=%',n;
    execute 'select count(*) from (select project_id,month_start from public.monthly_reckonings group by 1,2 having count(*)>1) duplicates' into n;
    raise notice 'duplicate_review_project_month_groups=%',n;
    execute 'select count(*) from public.monthly_reckonings r left join public.milestones m on m.id=r.milestone_id where r.milestone_id is not null and (m.id is null or m.user_id is distinct from r.user_id or m.project_id is distinct from r.project_id)' into n;
    raise notice 'review_milestone_owner_conflicts=%',n;
  else raise notice 'monthly_review_table_missing_candidate_creates=true'; end if;
end $$;
rollback;
