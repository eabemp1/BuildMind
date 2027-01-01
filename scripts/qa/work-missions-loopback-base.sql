-- Synthetic data only. The exact mission migration is loaded next.
create role authenticated; create role anon; create role service_role bypassrls;
create schema auth; create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create table projects(id uuid primary key,user_id uuid references auth.users,name text,description text,problem text,target_users text,startup_stage text);
create table user_behavior_state(user_id uuid,key text,value jsonb,primary key(user_id,key));
create table conversation_people(id uuid primary key,user_id uuid,project_id uuid,name text,link text,where_found text,status text,updated_at timestamptz default now());
create table lead_results(id uuid primary key,user_id uuid,project_id uuid,lead_name text,lead_url text,payload jsonb,status text,updated_at timestamptz default now());
grant usage on schema auth to authenticated,service_role;
grant select on projects to authenticated; grant all on projects,user_behavior_state to service_role;
grant select on conversation_people,lead_results to service_role;

insert into auth.users values('aaaaaaaa-0000-4000-8000-000000000000'),('bbbbbbbb-0000-4000-8000-000000000000');
insert into projects values
 ('aaaaaaaa-1111-4111-8111-111111111111','aaaaaaaa-0000-4000-8000-000000000000','Synthetic A','Fixture','Slow onboarding','Small team founders','Validation'),
 ('bbbbbbbb-1111-4111-8111-111111111111','bbbbbbbb-0000-4000-8000-000000000000','Synthetic B','Fixture','Manual bookkeeping','Shop owners','Growth'),
 ('aaaaaaaa-2222-4222-8222-222222222222','aaaaaaaa-0000-4000-8000-000000000000','Synthetic A other','Fixture','Other problem','Other audience','Idea');
insert into user_behavior_state values
 ('aaaaaaaa-0000-4000-8000-000000000000','test_mode','{"on":true}'),
 ('bbbbbbbb-0000-4000-8000-000000000000','test_mode','{"on":true}');
insert into conversation_people(id,user_id,project_id,name,link,where_found,status) values
 ('aaaaaaaa-4444-4444-8444-444444444444','aaaaaaaa-0000-4000-8000-000000000000','aaaaaaaa-1111-4111-8111-111111111111','ALPHA_ONLY_CONTACT','https://alpha.invalid/person?key=REMOVE_ALPHA_QUERY','Founder saved source','to_contact'),
 ('bbbbbbbb-4444-4444-8444-444444444444','bbbbbbbb-0000-4000-8000-000000000000','bbbbbbbb-1111-4111-8111-111111111111','BETA_ONLY_CONTACT','https://beta.invalid/person','Founder saved source','to_contact'),
 ('aaaaaaaa-5555-4555-8555-555555555555','aaaaaaaa-0000-4000-8000-000000000000','aaaaaaaa-2222-4222-8222-222222222222','UNRELATED_PROJECT_CONTACT','https://other.invalid/person','Other project','to_contact'),
 ('aaaaaaaa-6666-4666-8666-666666666666','aaaaaaaa-0000-4000-8000-000000000000',null,'UNASSIGNED_CONTACT','https://unassigned.invalid/person','Legacy','to_contact'),
 ('aaaaaaaa-7777-4777-8777-777777777777','aaaaaaaa-0000-4000-8000-000000000000','aaaaaaaa-1111-4111-8111-111111111111','ALREADY_SENT_CONTACT','https://sent.invalid/person','Already sent','sent'),
 ('bbbbbbbb-5555-4555-8555-555555555555','bbbbbbbb-0000-4000-8000-000000000000','aaaaaaaa-1111-4111-8111-111111111111','FOREIGN_ROW_CONTACT','https://foreign.invalid/person','Deliberately mismatched fixture row','to_contact');
insert into lead_results(id,user_id,project_id,lead_name,lead_url,payload,status) values
 ('aaaaaaaa-8888-4888-8888-888888888888','aaaaaaaa-0000-4000-8000-000000000000','aaaaaaaa-1111-4111-8111-111111111111','ALPHA_ONLY_BUSINESS','https://alpha-business.invalid/about','{"role":"direct","tier":"ready","source":"page","url":"https://alpha-business.invalid/about","evidence":"The previously saved page describes team onboarding practices."}','saved'),
 ('aaaaaaaa-9999-4999-8999-999999999999','aaaaaaaa-0000-4000-8000-000000000000','aaaaaaaa-1111-4111-8111-111111111111','ALPHA_SNIPPET_UNVERIFIED','https://snippet.invalid/about','{"role":"direct","tier":"ready","source":"snippet","url":"https://snippet.invalid/about","evidence":"The snippet is not an opened source and must not qualify."}','saved');
