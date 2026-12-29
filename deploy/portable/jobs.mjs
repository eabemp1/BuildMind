// Dependency-free, single-replica UTC scheduler. Never sends credentials off-box.
import { readFileSync } from 'node:fs';
export const manifest = JSON.parse(readFileSync(new URL('../../vercel.json', import.meta.url))).crons;

export function compile(rows) {
  if (!Array.isArray(rows) || !rows.length) throw Error('No schedules');
  const slots = new Map();
  for (const {path, schedule} of rows) {
    if (!/^\/api\/(?:[a-z0-9-]+\/)*[a-z0-9-]+$/.test(path)) throw Error('Unsafe job path');
    const match = /^(\d{1,2}) (\d{1,2}) \* \* (\*|[0-6](?:,[0-6])*)$/.exec(schedule);
    if (!match || +match[1] > 59 || +match[2] > 23) throw Error('Unsupported schedule for ' + path);
    const days = match[3] === '*' ? [0,1,2,3,4,5,6] : match[3].split(',').map(Number);
    for (const day of days) {
      const key = day * 1440 + Number(match[2]) * 60 + Number(match[1]);
      const paths = slots.get(key) || [];
      if (paths.includes(path)) throw Error('Duplicate job slot for ' + path);
      slots.set(key, [...paths, path]);
    }
  }
  return slots;
}
export function due(slots, now) {
  return slots.get(now.getUTCDay() * 1440 + now.getUTCHours() * 60 + now.getUTCMinutes()) || [];
}
export function settings(env) {
  const mode = env.BM_JOBS || 'off';
  if (!['off','observe','run'].includes(mode)) throw Error('Invalid BM_JOBS');
  const allow = new Set((env.BM_JOB_PATHS || '').split(',').map(v=>v.trim()).filter(Boolean));
  for (const path of allow) {
    if (path === '/api/billing/reconcile' || !manifest.some(row=>row.path===path))
      throw Error('Unapproved job path');
  }
  if (mode === 'run' && (!allow.size || env.BM_SINGLE_SCHEDULER !== 'confirmed'
      || !/^\S{32,}$/.test(env.CRON_SECRET || ''))) throw Error('Check job allowlist, single scheduler and secret');
  return { mode, allow };
}
export function scheduler(env, send=fetch, log=console.log) {
  const {mode,allow} = settings(env);
  const slots = compile(manifest);
  let lastMinute = -1;
  const port = Number(env.PORT || 3000);
  if (!Number.isInteger(port) || port<1 || port>65535) throw Error('Invalid port');
  return async function tick(now = new Date()) {
    const minute = Math.floor(now.valueOf()/60000);
    if (mode==='off' || minute<=lastMinute) return;
    lastMinute = minute;
    for (const path of due(slots,now)) {
      const label = now.toISOString() + ' ' + path;
      if (mode==='observe' || !allow.has(path)) { log(label+' skipped'); continue; }
      try {
        const res = await send('http://127.0.0.1:'+port+path,{
          method:'GET', redirect:'error', signal:AbortSignal.timeout(150000),
          headers:{Authorization:'Bearer '+env.CRON_SECRET}
        });
        const body = await res.json().catch(()=>null);
        const ok = res.ok && body && typeof body==='object' && body.ok!==false && body.success!==false && !body.error;
        log(label + (ok?' accepted ':' check-result ') + res.status);
      } catch { log(label+' request failed, inspect before retry'); }
    }
  };
}
