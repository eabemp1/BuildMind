// First-stage entrypoint. Production promotion and active scheduler require separate review.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { verifyRuntime } from '../oci/staging-guard.mjs';
import { scheduler } from './jobs.mjs';

export function stageMode(env, recorded) {
  verifyRuntime(env, recorded);
  // No optional provider integrations in the first private stage. Runtime platform
  // settings are allowed; actual application-specific integration secrets are not.
  const held = /^(?:BRAVE_SEARCH_API_KEY|CHECKIN_EMAIL_WEBHOOK_SECRET|DEV_TEST_PASSWORD|GITHUB_APP_.*|GOOGLE_CLIENT_.*|INBOUND_EMAIL_.*|INTEGRATIONS_KEY|LINEAR_CLIENT_.*|NEXTAUTH_SECRET|NOTION_CLIENT_.*|OAUTH_STATE_SECRET|SERPER_API_KEY|TAVILY_API_KEY|TELEGRAM_.*|VOICE_REFLECTION_OPENAI_KEY|NEXT_PUBLIC_(?:ADMIN_USER_ID|USER_PLAN|PAYSTACK_PUBLIC_KEY|POSTHOG_KEY|POSTHOG_HOST|SENTRY_DSN|VAPID_PUBLIC_KEY))$/;
  for (const name of Object.keys(env)) {
    if (env[name]?.trim() && held.test(name)) throw Error(name + ' is prohibited in initial staging');
  }
  const mode = env.BM_JOBS || 'off';
  if (!['off','observe'].includes(mode) || env.BM_JOB_PATHS?.trim() || env.BM_SINGLE_SCHEDULER?.trim())
    throw Error('Active schedules and job allowlists are prohibited in initial staging');
  return mode;
}

async function main() {
  const mode = stageMode(process.env, JSON.parse(readFileSync('/app/staging-build-public.json','utf8')));
  const tick = scheduler(process.env);
  const child = spawn(process.execPath,['node_modules/next/dist/bin/next','start','-H','0.0.0.0','-p',process.env.PORT||'3000'],{stdio:'inherit'});
  let timer;
  for (const signal of ['SIGTERM','SIGINT']) process.on(signal,()=>{
    clearInterval(timer);
    child.kill(signal);
  });
  if (mode==='observe') {
    const startupMinute = Math.floor(Date.now()/60000);
    timer = setInterval(()=>{ if (Math.floor(Date.now()/60000)>startupMinute) void tick(); },10000);
  }
  const [code,signal] = await once(child,'exit');
  clearInterval(timer);
  process.exit(code ?? (signal==='SIGTERM' ? 0 : 1));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(err=>{console.error('Portable staging startup failed:',err.message);process.exitCode=1;});
}
