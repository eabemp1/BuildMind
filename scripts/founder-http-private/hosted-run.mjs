// Test-only, one-time authorized execution. This module does no I/O when imported.
import assert from 'node:assert/strict';import {randomBytes} from 'node:crypto';import {pathToFileURL} from 'node:url';
import {createClient} from '@supabase/supabase-js';import {createServerClient} from '@supabase/ssr';
import {actors,action,cache,day,STAGE,SHA,runJourney} from './journey.mjs';import {appTransport,inspectionTransport,loginFixture} from './transport.mjs';import {startApp} from './server.mjs';
const BRANCH='refs/heads/test/founder-hosted-http-qualification';const MARKER='bm-founder-http-f1dc2026-1230';
const email=who=>`founder-qa-${actors[who].user.slice(-12)}@fixture.invalid`;
const want=(ok,label)=>{if(!ok)throw Error(label);};
export function validateHosted(e){
 want(e.GITHUB_ACTIONS==='true'&&e.GITHUB_REPOSITORY==='eabemp1/BuildMind'&&e.GITHUB_REF===BRANCH&&e.GITHUB_EVENT_NAME==='push'&&e.GITHUB_RUN_ATTEMPT==='1','CONTEXT');
 want(e.BM_APPROVED_BASE===SHA&&e.BM_APPROVED_TEST_SHA===e.GITHUB_SHA&&/^[a-f0-9]{40}$/.test(e.GITHUB_SHA??''),'SHA');
 want(e.BM_FOUNDER_STAGE_APPROVED==='aivqbmgecuwrhwqstnbz'&&e.BM_FOUNDER_FIXTURE_EGRESS==='staging'&&e.NEXT_PUBLIC_SUPABASE_URL===STAGE,'STAGE');
 want(/^sb_publishable_[A-Za-z0-9_-]+$/.test(e.NEXT_PUBLIC_SUPABASE_ANON_KEY??'')&&/^sb_secret_[A-Za-z0-9_-]+$/.test(e.BM_STAGING_TEMP_SECRET??''),'KEY_FORMAT');
 const forbidden=/^(?:SUPABASE_SERVICE_ROLE_KEY|GITHUB_TOKEN|GROQ_API_KEY|OPENAI_API_KEY|CEREBRAS_API_KEY|GEMINI_API_KEY|OPENROUTER_API_KEY|MISTRAL_API_KEY|PAYSTACK_SECRET_KEY|POLAR_ACCESS_TOKEN|RESEND_API_KEY|TAVILY_API_KEY|BRAVE_API_KEY|SERPER_API_KEY|SENTRY_DSN|DATABASE_URL|CRON_SECRET|INTEGRATIONS_KEY|NEXT_PUBLIC_POSTHOG_KEY)$/;
 want(!Object.keys(e).some(k=>forbidden.test(k)&&e[k]),'INHERITED_SECRET');
 return true;
}
// API cleanup only for reviewed owner-scoped tables whose service_role DELETE
// rights and FK order were independently checked before trigger. Receipt tables
// are cascade-deleted by Auth/project foreign key; final independent SQL audit
// must verify every exact fixture category, including private reservations.
const cleanupTables=['experiment_evidence','experiment_events','reflections','action_logs','user_behavior_state','work_items','customer_experiments','reflexion_learning_log','founder_context','ai_usage_by_month','ai_usage_by_day','ai_usage_daily','ai_usage','projects'];
const checkTables=['activity_log','weekly_goals','founder_memory','project_stage_evidence','today_checkin_receipts','survey_observation_receipts','recovery_mission_receipts','recovery_skip_pilot_enrollments','recovery_skip_pilot_receipts','subscriptions','integrations'];
const absent=r=>r.error?.status===404||r.error?.code==='user_not_found';
const missingTable=r=>['42P01','PGRST205'].includes(r.error?.code??'');
const allowOptional=new Set(['ai_usage_by_month','ai_usage_by_day','ai_usage_daily','ai_usage','project_stage_evidence','activity_log','action_logs','feed_events','today_quality_events','score_history','weekly_goals','founder_memory']);
const scopedFetch=(input,init)=>{let u=new URL(input instanceof Request?input.url:input);want(u.origin===STAGE&&/^\/(auth|rest)\/v1\//.test(u.pathname),'FETCH_SCOPE');return fetch(input,{...init,redirect:'error',signal:AbortSignal.timeout(15_000)});};
export async function runHosted(env=process.env){
 validateHosted(env);const service=env.BM_STAGING_TEMP_SECRET,anon=env.NEXT_PUBLIC_SUPABASE_ANON_KEY;const db=createClient(STAGE,service,{global:{fetch:scopedFetch},auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
 let started=false,app,phase='PREFLIGHT',failure=false;const attempted=new Map(),owners=Object.values(actors).map(x=>x.user);
 const safe=r=>want(!r.error,'STAGING_API_FAILED');
 async function count(t,ids){const r=await db.from(t).select('user_id',{count:'exact',head:true}).in('user_id',ids);if(missingTable(r)&&allowOptional.has(t))return null;safe(r);want(Number.isInteger(r.count),'COUNT_UNAVAILABLE');return r.count;}
 try{
  for(const [who,a] of Object.entries(actors)){const r=await db.auth.admin.getUserById(a.user);want(absent(r),'AUTH_COLLISION');}
  for(const t of [...cleanupTables,...checkTables]){const n=await count(t,owners);want(n===0||n===null,'ROW_COLLISION');}
  // All specific table columns/constraints/trigger/ACL/ledger, exact owner email
  // collision and missing/optional tables must additionally be checked in the
  // independent read-only SQL metadata audit. No stage mutation before that.
  want(env.BM_FOUNDER_PREFLIGHT_CONFIRMED==='yes','CATALOG_GATE');started=true;phase='AUTH_CREATE';
  const cookies={},clients={};
  for(const [who,a] of Object.entries(actors)){
   const password=randomBytes(36).toString('base64url')+'!1aA';attempted.set(a.user,email(who));
   const r=await db.auth.admin.createUser({id:a.user,email:email(who),password,email_confirm:true,app_metadata:{buildmind_staging_fixture:MARKER}});
   const u=r.data?.user;if(u?.id&&u.id!==a.user&&/^[a-f0-9-]{36}$/i.test(u.id)&&u.email===email(who)&&u.app_metadata?.buildmind_staging_fixture===MARKER)attempted.set(u.id,email(who));want(!r.error&&u?.id===a.user&&u.email===email(who)&&u.app_metadata?.buildmind_staging_fixture===MARKER,'AUTH_IDENTITY');
   // No ordinary signup confirmation email. Exact actual Auth session via SSR.
   const signed=await loginFixture({stage:STAGE,anonKey:anon,email:email(who),password,expectedId:a.user,createServerClient,fetcher:scopedFetch,includeClient:true});cookies[who]=signed.cookie;clients[who]=signed.client;
  }
  console.log('PASS exact two real GoTrue fixture sign-ins');phase='SEED';
  const date=day(),now=new Date().toISOString();
  for(const [who,a] of Object.entries(actors)){
   safe(await db.from('projects').insert({id:a.project,user_id:a.user,name:`Café workflow ${who}`,title:`Café workflow ${who}`,description:'Understand the current booking process',problem:'Scheduling bookings manually',target_users:'Café operators',startup_stage:'Validation',current_mrr:0,momentum_score:40}));
   safe(await db.from('founder_context').insert({user_id:a.user,current_stage:'Validation',momentum_score:40,trial_ends_at:null,streak:0,xp:0,tasks_completed_total:0}));
   safe(await db.from('user_behavior_state').insert([{user_id:a.user,key:'active_project_id',value:a.project},{user_id:a.user,key:'today_action_cache',value:{...cache(who,date),generatedAt:now}},{user_id:a.user,key:'test_mode',value:{on:false}}]));
   safe(await db.from('reflexion_learning_log').insert({id:a.recommendation,user_id:a.user,project_id:a.project,session_id:'today_action:'+a.recommendation,action_shown:action(who),stage:'Validation',recommendation_shown_at:now,evidence_match_score:null}));
   safe(await db.from('customer_experiments').insert({id:a.experiment,user_id:a.user,project_id:a.project,stage:'validation',goal:'Understand current booking workflow',audience:'Café operators',hypothesis:'Manual booking has avoidable steps',plan:'Ask about last booking',status:'running'}));
  }
  // Confirm canonical free entitlements (no trial, no subscription); the two-save cap
  // test is invalid if a trial trigger, subscription or entitlement appears unexpectedly.
  for(const a of Object.values(actors)){const r=await db.from('founder_context').select('trial_ends_at').eq('user_id',a.user).maybeSingle();safe(r);want(r.data?.trial_ends_at===null,'TRIAL_NOT_FREE');}
  want(await count('subscriptions',owners)===0,'SUBSCRIPTION_PRESENT');want(await count('integrations',owners)===0,'INTEGRATION_PRESENT');
  // Actual PostgREST JWT/RLS proof, not merely a mock role claim.
  for(const [who,a] of Object.entries(actors)){const r=await clients[who].from('projects').select('id').in('id',Object.values(actors).map(x=>x.project));safe(r);want(r.data?.length===1&&r.data[0].id===a.project,'DIRECT_OWNER_RLS');}
  const direct=await clients.A.from('work_items').insert({id:'f1dc2026-1230-4000-9000-000000000090',user_id:actors.A.user,project_id:actors.A.project,kind:'survey',title:'Denied fixture direct write',payload:{}});want(direct.error?.code==='42501','DIRECT_WORK_ACL');
  want(await count('work_items',owners)===0,'DIRECT_WORK_WROTE');
  console.log('PASS exact owner-scoped seed, Free entitlement, real PostgREST owner RLS and direct Work ACL');phase='DEFAULT_OFF';
  app=await startApp({dbUrl:STAGE,publicKey:anon,serviceKey:service,actors,enabled:false});
  let call=appTransport({origin:app.origin,ca:app.ca,cookies});const request={who:'A',path:'/api/work/interview-starter',method:'POST',body:{projectId:actors.A.project,audience:'Café operators',learn:'Booking workflow'}};
  want((await call(request)).status===404,'DEFAULT_OFF_INTERVIEW');want((await call({who:'A',path:'/api/work/survey-evidence?projectId='+actors.A.project+'&workId='+actors.A.recommendation})).status===404,'DEFAULT_OFF_SURVEY');want(await count('work_items',owners)===0,'DEFAULT_OFF_WROTE');want(app.verifyEgress()===0,'DEFAULT_OFF_PROVIDER');await app.shutdown();app=null;
  console.log('PASS real built default-off routes without effects');phase='HTTP_JOURNEY';
  app=await startApp({dbUrl:STAGE,publicKey:anon,serviceKey:service,actors,enabled:true});call=appTransport({origin:app.origin,ca:app.ca,cookies});
  const r=await runJourney({call,inspect:inspectionTransport({stage:STAGE,serviceKey:service,fetcher:scopedFetch}),date});const blocked=app.verifyEgress();want(blocked>0,'EXPECTED_REFLECTION_FALLBACK_NOT_OBSERVED');console.log('PASS real authenticated founder HTTP assertions: '+r.checks+'; fake Groq blocked before egress: '+blocked);
 } catch {failure=true;console.error('FAIL founder hosted phase: '+phase);}
 finally{
  // App is stopped first so no late background write can race cleanup.
  let childStopped=true; if(app){try{await app.shutdown();}catch{failure=true;childStopped=false;console.error('FAIL isolated child stop; independent cleanup after runner termination required');}try{app.verifyEgress();}catch{failure=true;console.error('FAIL unexpected egress guard');}}
  if(started&&childStopped){const owned=[];
   for(const [id,expectedEmail] of attempted){try{const r=await db.auth.admin.getUserById(id);if(absent(r))continue;const u=r.data?.user;want(!r.error&&u?.id===id&&u.email===expectedEmail&&u.app_metadata?.buildmind_staging_fixture===MARKER,'CLEANUP_IDENTITY');owned.push(id);}catch{failure=true;console.error('FAIL fixture identity cleanup gate');}}
   if(owned.length){for(const t of cleanupTables)try{const r=await db.from(t).delete().in('user_id',owned);if(!(missingTable(r)&&allowOptional.has(t)))safe(r);}catch{failure=true;console.error('FAIL scoped cleanup: '+t);}
    for(const id of owned)try{safe(await db.auth.admin.deleteUser(id));want(absent(await db.auth.admin.getUserById(id)),'AUTH_STILL_EXISTS');}catch{failure=true;console.error('FAIL exact fixture Auth cleanup');}
   }
   for(const t of [...cleanupTables,...checkTables])try{const n=await count(t,owners);want(n===0||n===null,'REMAINS');}catch{failure=true;console.error('FAIL scoped post-cleanup: '+t);}
   console.log('Independent owner SQL zero audit REQUIRED, including no-read private reservation table; revoke temporary secret even on failure');
  }
 }
 return !failure;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){try{const ok=await runHosted();process.exitCode=ok?0:1;}catch{console.error('FAIL: protected founder preflight');process.exitCode=1;}}
