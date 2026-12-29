import test from 'node:test';
import assert from 'node:assert/strict';
import { capturePublic } from '../oci/staging-guard.mjs';
import { stageMode } from './start.mjs';
const env={NEXT_PUBLIC_SUPABASE_URL:'https://qa.example.invalid',NEXT_PUBLIC_SUPABASE_ANON_KEY:'sb_publishable_ci_fixture',
  NEXT_PUBLIC_APP_URL:'https://stage.example.invalid',APP_URL:'https://stage.example.invalid',
  NEXT_PUBLIC_DISCOVERY_ENABLED:'0',SUPABASE_SERVICE_ROLE_KEY:'fixture-admin',GROQ_API_KEY:'fixture-qa'};
const recorded=capturePublic(env);
test('stage starts with off or observe and no live cron secret',()=>{
  assert.equal(stageMode(env,recorded),'off');
  assert.equal(stageMode({...env,BM_JOBS:'observe'},recorded),'observe');
});
test('staging start rejects active clock, job authorization and forbidden credentials',()=>{
  for(const patch of [{BM_JOBS:'run'},{BM_JOB_PATHS:'/api/cron/audit-today'},{BM_SINGLE_SCHEDULER:'confirmed'},{CRON_SECRET:'fixture'},
     {PAYSTACK_SECRET_KEY:'fixture'},{POLAR_ACCESS_TOKEN:'fixture'},{VAPID_PRIVATE_KEY:'fixture'},{TELEGRAM_BOT_TOKEN:'fixture'},{TAVILY_API_KEY:'fixture'},{INBOUND_EMAIL_SECRET:'fixture'},{VOICE_REFLECTION_OPENAI_KEY:'fixture'},{NEXT_PUBLIC_USER_PLAN:'builder'}])
    assert.throws(()=>stageMode({...env,...patch},recorded));
});
test('image rejects runtime origin and anon mismatch',()=>{
  assert.throws(()=>stageMode({...env,APP_URL:'https://wrong.example.invalid'},recorded));
  assert.throws(()=>stageMode({...env,NEXT_PUBLIC_SUPABASE_ANON_KEY:'sb_publishable_other'},recorded));
  assert.throws(()=>stageMode({...env,SUPABASE_SERVICE_ROLE_KEY:env.NEXT_PUBLIC_SUPABASE_ANON_KEY},recorded));
});
