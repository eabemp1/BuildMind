import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { scheduler } from './jobs.mjs';

const required = ['NEXT_PUBLIC_SUPABASE_URL','NEXT_PUBLIC_SUPABASE_ANON_KEY',
  'SUPABASE_SERVICE_ROLE_KEY','GROQ_API_KEY','NEXT_PUBLIC_APP_URL','CRON_SECRET'];
const missing = required.filter(key=>!process.env[key]?.trim());
if (missing.length) throw Error('Missing configuration: '+missing.join(', '));
if (!/^\S{32,}$/.test(process.env.CRON_SECRET)) throw Error('Use a strong, random CRON_SECRET');
process.env.APP_URL ||= process.env.NEXT_PUBLIC_APP_URL;
if (process.env.APP_URL!==process.env.NEXT_PUBLIC_APP_URL) throw Error('App origins disagree');
const tick = scheduler(process.env);
const child = spawn(process.execPath,['node_modules/next/dist/bin/next','start','-H',process.env.BM_QUALIFICATION_LOOPBACK_ONLY==='1'?'127.0.0.1':'0.0.0.0','-p',process.env.PORT||'3000'],{stdio:'inherit'});
let timer;
for (const signal of ['SIGTERM','SIGINT']) process.on(signal,()=>{
  clearInterval(timer);
  child.kill(signal);
});
if (['run','observe'].includes(process.env.BM_JOBS)) {
  // No immediate replay on restart. This is a best-effort clock, not a durable queue.
  const startupMinute = Math.floor(Date.now()/60000);
  timer = setInterval(()=>{ if (Math.floor(Date.now()/60000)>startupMinute) void tick(); },10000);
}
const [code,signal] = await once(child,'exit');
clearInterval(timer);
process.exit(code ?? (signal==='SIGTERM' ? 0 : 1));
