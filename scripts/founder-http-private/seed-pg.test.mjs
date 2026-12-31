// In-memory PostgreSQL (locked PGlite) qualification using the relevant
// staging catalog fields/checks and exact seed requests. Not hosted Auth/REST.
import test from 'node:test';import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {actors} from './journey.mjs';import {runSeed} from './seed.mjs';
const ddl=`
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE ROLE service_role BYPASSRLS; CREATE ROLE authenticated;
GRANT USAGE ON SCHEMA auth,public TO service_role,authenticated;
CREATE TABLE projects(id uuid PRIMARY KEY,user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,name text NOT NULL,title text,description text,problem text,target_users text,startup_stage text DEFAULT 'Idea',current_mrr integer DEFAULT 0 CHECK(current_mrr>=0),momentum_score integer DEFAULT 50,status text DEFAULT 'active' CHECK(status IN ('active','paused','completed','archived')),is_public boolean NOT NULL DEFAULT false,completion_rate numeric NOT NULL DEFAULT 0,avg_score_window smallint NOT NULL DEFAULT 0,tasks_completed_total integer NOT NULL DEFAULT 0);
CREATE TABLE founder_context(user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,current_stage text,momentum_score smallint NOT NULL DEFAULT 50 CHECK(momentum_score BETWEEN 0 AND 100),trial_ends_at timestamptz,streak integer NOT NULL DEFAULT 0,xp integer NOT NULL DEFAULT 0,tasks_completed_total integer NOT NULL DEFAULT 0,quiet_days date[] NOT NULL DEFAULT '{}',override_reasons text[] NOT NULL DEFAULT '{}',days_inactive smallint NOT NULL DEFAULT 0,momentum_updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE user_behavior_state(user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,key text,value jsonb NOT NULL DEFAULT 'null',PRIMARY KEY(user_id,key),created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE reflexion_learning_log(id uuid PRIMARY KEY,user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,project_id text,session_id text NOT NULL,action_shown text NOT NULL,stage text NOT NULL DEFAULT 'Idea',recommendation_shown_at timestamptz,evidence_match_score numeric,evidence_references jsonb NOT NULL DEFAULT '[]',outcome text DEFAULT 'pending' CHECK(outcome IN ('completed','overridden','ignored','partial','pending')),created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE customer_experiments(id uuid PRIMARY KEY,user_id uuid NOT NULL,project_id uuid,stage text CHECK(stage IN ('idea','validation','build','first_revenue','after_revenue')),goal text NOT NULL,audience text NOT NULL DEFAULT '',hypothesis text NOT NULL DEFAULT '',plan text NOT NULL DEFAULT '',status text NOT NULL DEFAULT 'running' CHECK(status IN('running','decided','archived')),decision_note text NOT NULL DEFAULT '',created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE subscriptions(user_id uuid NOT NULL);
CREATE TABLE integrations(user_id uuid NOT NULL);
CREATE TABLE work_items(id uuid PRIMARY KEY,user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,project_id uuid REFERENCES projects(id) ON DELETE SET NULL,kind text NOT NULL CHECK(char_length(kind) BETWEEN 1 AND 80),title text NOT NULL CHECK(char_length(title) BETWEEN 1 AND 200),payload jsonb NOT NULL DEFAULT '{}',inputs jsonb NOT NULL DEFAULT '{}',edits jsonb NOT NULL DEFAULT '{}',status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','used','sent')));
ALTER TABLE projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE work_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY projects_owner_access ON projects FOR ALL TO authenticated USING(auth.uid()=user_id) WITH CHECK(auth.uid()=user_id);
CREATE POLICY work_items_owner_read ON work_items FOR SELECT TO authenticated USING(user_id=auth.uid());
GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO service_role;
GRANT SELECT,INSERT,UPDATE,DELETE ON projects TO authenticated;
GRANT SELECT ON work_items TO authenticated;
`;
const allow=new Set(['projects','founder_context','user_behavior_state','reflexion_learning_log','customer_experiments','subscriptions','integrations','work_items']);
const ident=s=>{assert.match(s,/^[a-z_]+$/);return '"'+s+'"';};
test('exact seed runs through local real PostgreSQL engine with staged field/constraint subset and owner/direct Work ACL checks',async()=>{
 const pg=new PGlite();await pg.waitReady;
 try{
  await pg.exec(ddl);for(const a of Object.values(actors))await pg.query('INSERT INTO auth.users(id) VALUES ($1)',[a.user]);
  const query=async(role,uid,sql,params)=>{
   await pg.exec('SET ROLE '+role);await pg.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[uid??'']);
   try{const r=await pg.query(sql,params);return {error:null,status:200,data:r.rows};}catch(e){return {error:{code:e.code},status:e.code==='42501'?403:400};}finally{await pg.exec('RESET ROLE');}
  };
  function client(role,uid){return {from(t){assert.ok(allow.has(t));return {
   async insert(rows){for(const row of Array.isArray(rows)?rows:[rows]){const keys=Object.keys(row),params=keys.map(k=>['value','payload','inputs','edits'].includes(k)?JSON.stringify(row[k]):row[k]);
     const r=await query(role,uid,'INSERT INTO '+ident(t)+'('+keys.map(ident).join(',')+') VALUES('+keys.map((_,i)=>'$'+(i+1)).join(',')+')',params);if(r.error)return r;}return {error:null,status:201,data:null};},
   select(k){return {eq(a,v){return {async maybeSingle(){const r=await query(role,uid,'SELECT '+ident(k)+' FROM '+ident(t)+' WHERE '+ident(a)+'=$1',[v]);return {...r,data:r.data?.[0]??null};}};},async in(a,vs){return query(role,uid,'SELECT '+ident(k)+' FROM '+ident(t)+' WHERE '+ident(a)+' IN ('+vs.map((_,i)=>'$'+(i+1)).join(',')+')',vs);}};}
  };}};}
  const db=client('service_role'),clients={A:client('authenticated',actors.A.user),B:client('authenticated',actors.B.user)};
  const count=async(t,owners)=>{assert.ok(allow.has(t));let r=await query('service_role',null,'SELECT count(*)::int AS c FROM '+ident(t)+' WHERE user_id IN ($1,$2)',owners);assert.equal(r.error,null);return r.data[0].c;};
  const checkpoints=[];await runSeed({db,clients,date:'2026-12-31',now:'2026-12-31T00:00:00.000Z',count,checkpoint:l=>checkpoints.push(l)});
  assert.equal(checkpoints.length,19);assert.equal(checkpoints.at(-1),'SEED_COMPLETE');
  for(const a of Object.values(actors)){const r=await query('service_role',null,'SELECT trial_ends_at FROM founder_context WHERE user_id=$1',[a.user]);assert.equal(r.data[0].trial_ends_at,null);}
  assert.equal(await count('work_items',Object.values(actors).map(a=>a.user)),0);
  // Service writes intended fixture; own read sees it, peer does not; an owner
  // cannot directly mutate even its own saved row.
  await query('service_role',null,'INSERT INTO work_items(id,user_id,project_id,kind,title) VALUES($1,$2,$3,$4,$5)',[actors.A.recommendation,actors.A.user,actors.A.project,'survey','local synthetic']);
  assert.equal((await query('authenticated',actors.A.user,'SELECT id FROM work_items',[])).data.length,1);
  assert.equal((await query('authenticated',actors.B.user,'SELECT id FROM work_items',[])).data.length,0);
  assert.equal((await query('authenticated',actors.A.user,'UPDATE work_items SET title=$1 WHERE id=$2',['denied',actors.A.recommendation])).error.code,'42501');
  assert.equal((await query('authenticated',actors.B.user,'DELETE FROM work_items WHERE id=$1',[actors.A.recommendation])).error.code,'42501');
 }finally{await pg.close();}
});
